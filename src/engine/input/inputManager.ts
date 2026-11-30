export type GamepadButtonBinding = {
  /** Gamepad 按钮索引（标准映射：0=A/×、1=B/○、2=X/□、9=Start） */
  button: number
  /** 触发阈值，默认 0.5 */
  threshold?: number
}

export type GamepadAxisBinding = {
  /** 摇杆轴索引（0 = 左摇杆 X，1 = 左摇杆 Y） */
  axis: number
  /** 轴方向：1 为正向，-1 为负向 */
  direction: 1 | -1
  /** 触发阈值，默认 0.5 */
  threshold?: number
}

/**
 * 绑定源：
 * - 键盘按键码（如 `KeyW`）
 * - 组合键（如 `ShiftLeft+KeyR`，全部按下才触发）
 * - 手柄按钮 / 摇杆轴
 */
export type BindingSource = string | GamepadButtonBinding | GamepadAxisBinding

export type InputBindings = Record<string, readonly BindingSource[]>

/** 命名输入上下文；null 表示允许全部动作 */
export type InputContexts = Record<string, readonly string[] | null>

export interface InputManagerOptions {
  /** 手柄摇杆死区（0-1），默认 0.15 */
  deadzone?: number
  /** 命名输入上下文，默认 { game: null, ui: ['pause'] } */
  contexts?: InputContexts
  /** 初始上下文，默认 'game' */
  context?: string
}

export interface PointerState {
  /** 视口坐标（像素） */
  x: number
  y: number
  /** 本帧累计位移（像素），指针锁定后依然有效 */
  deltaX: number
  deltaY: number
  /** 当前按下的鼠标键位掩码 */
  buttons: number
  locked: boolean
}

export interface InputManager {
  isDown(action: string): boolean
  wasPressed(action: string): boolean
  wasReleased(action: string): boolean
  /** 动作的模拟量（0-1），手柄摇杆与触屏摇杆可产生中间值 */
  getValue(action: string): number
  /** 由两个动作组成 -1 / 1 的轴值，例如 axis('left', 'right') */
  axis(negativeAction: string, positiveAction: string): number
  isKeyDown(code: string): boolean
  isMouseDown(button?: number): boolean
  readonly pointer: PointerState
  /** 本帧滚轮增量 */
  readonly wheel: number
  /** 是否有已连接的手柄 */
  readonly gamepadConnected: boolean

  /** 当前输入上下文 */
  readonly context: string
  setContext(name: string): void
  defineContexts(contexts: InputContexts): void

  getBindings(): InputBindings
  setBindings(bindings: InputBindings): void
  /** 重绑定单个动作；传空数组表示解绑 */
  rebind(action: string, sources: readonly BindingSource[]): void

  /** 触屏摇杆/虚拟按钮写入模拟量（0-1） */
  setVirtualAction(action: string, value: number): void

  /** 每帧调用一次：轮询手柄并计算边沿 */
  poll(): void
  requestPointerLock(element: HTMLElement): void
  exitPointerLock(): void
  reset(): void
  endFrame(): void
  attach(target: Window): () => void
}

type ParsedBinding =
  | { kind: 'key'; code: string }
  | { kind: 'chord'; codes: readonly string[] }
  | { kind: 'button'; index: number; threshold: number }
  | { kind: 'axis'; index: number; direction: 1 | -1; threshold: number }

interface ParsedBindings {
  byAction: Map<string, ParsedBinding[]>
  actionsByCode: Map<string, string[]>
  chordsByCode: Map<string, Array<{ action: string; codes: readonly string[] }>>
}

function parseBindings(bindings: InputBindings): ParsedBindings {
  const byAction = new Map<string, ParsedBinding[]>()
  const actionsByCode = new Map<string, string[]>()
  const chordsByCode = new Map<string, Array<{ action: string; codes: readonly string[] }>>()

  for (const [action, sources] of Object.entries(bindings)) {
    const parsed: ParsedBinding[] = []
    for (const source of sources) {
      if (typeof source === 'string') {
        if (source.includes('+')) {
          const codes = source
            .split('+')
            .map((code) => code.trim())
            .filter(Boolean)
          if (codes.length === 0) continue
          parsed.push({ kind: 'chord', codes })
          for (const code of codes) {
            const chords = chordsByCode.get(code)
            const entry = { action, codes }
            if (chords) chords.push(entry)
            else chordsByCode.set(code, [entry])
          }
        } else {
          parsed.push({ kind: 'key', code: source })
          const actions = actionsByCode.get(source)
          if (actions) actions.push(action)
          else actionsByCode.set(source, [action])
        }
      } else if ('button' in source) {
        parsed.push({
          kind: 'button',
          index: source.button,
          threshold: source.threshold ?? 0.5,
        })
      } else {
        parsed.push({
          kind: 'axis',
          index: source.axis,
          direction: source.direction,
          threshold: source.threshold ?? 0.5,
        })
      }
    }
    byAction.set(action, parsed)
  }

  return { byAction, actionsByCode, chordsByCode }
}

/**
 * 输入采集层：把键盘、手柄、触屏虚拟输入映射为语义动作。
 * - 逻辑层只查询动作，不直接依赖 KeyboardEvent.code 或 Gamepad API
 * - 支持输入上下文（UI / 游戏切换）、死区、组合键与运行时重绑定
 */
export function createInputManager(
  initialBindings: InputBindings = {},
  options: InputManagerOptions = {},
): InputManager {
  const deadzone = Math.min(1, Math.max(0, options.deadzone ?? 0.15))
  let contexts: InputContexts = options.contexts ?? { game: null, ui: ['pause'] }
  let activeContext = options.context ?? 'game'
  let bindings: InputBindings = initialBindings
  let parsed = parseBindings(bindings)

  const keysDown = new Set<string>()
  const keysPressed = new Set<string>()
  const keysReleased = new Set<string>()
  /** 键盘/组合键按下的动作 */
  const keyboardDown = new Set<string>()
  const actionsPressed = new Set<string>()
  const actionsReleased = new Set<string>()
  const gamepadValues = new Map<string, number>()
  const previousGamepadValues = new Map<string, number>()
  const virtualValues = new Map<string, number>()
  const previousVirtualValues = new Map<string, number>()

  const pointer: PointerState = { x: 0, y: 0, deltaX: 0, deltaY: 0, buttons: 0, locked: false }
  let wheel = 0
  let detach: (() => void) | null = null
  let lockTarget: HTMLElement | null = null
  let gamepadConnected = false

  const actionEnabled = (action: string): boolean => {
    const allowed = contexts[activeContext]
    if (allowed === undefined || allowed === null) return true
    return allowed.includes(action)
  }

  const getValue = (action: string): number => {
    if (!actionEnabled(action)) return 0
    let value = keyboardDown.has(action) ? 1 : 0
    const gamepadValue = gamepadValues.get(action) ?? 0
    if (gamepadValue > value) value = gamepadValue
    const virtualValue = virtualValues.get(action) ?? 0
    if (virtualValue > value) value = virtualValue
    return value
  }

  const pressKeyboardAction = (action: string) => {
    if (!actionEnabled(action)) return
    if (!keyboardDown.has(action)) actionsPressed.add(action)
    keyboardDown.add(action)
    actionsReleased.delete(action)
  }

  const releaseKeyboardAction = (action: string) => {
    if (!keyboardDown.has(action)) return
    keyboardDown.delete(action)
    actionsReleased.add(action)
  }

  const emitEdges = (
    current: Map<string, number>,
    previous: Map<string, number>,
  ) => {
    const actions = new Set([...previous.keys(), ...current.keys()])
    for (const action of actions) {
      const now = current.get(action) ?? 0
      const before = previous.get(action) ?? 0
      if (now >= 0.5 && before < 0.5) {
        actionsPressed.add(action)
        actionsReleased.delete(action)
      } else if (now < 0.5 && before >= 0.5) {
        actionsReleased.add(action)
      }
    }
  }

  const pollGamepads = () => {
    gamepadValues.clear()

    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') {
      gamepadConnected = false
      emitEdges(gamepadValues, previousGamepadValues)
      copyGamepadValues()
      return
    }

    let gamepad: Gamepad | null = null
    for (const candidate of navigator.getGamepads()) {
      if (candidate) {
        gamepad = candidate
        break
      }
    }
    gamepadConnected = gamepad !== null

    if (gamepad) {
      for (const [action, actionBindings] of parsed.byAction) {
        if (!actionEnabled(action)) continue
        let value = 0
        for (const binding of actionBindings) {
          if (binding.kind === 'button') {
            const button = gamepad.buttons[binding.index]
            if (!button) continue
            const pressedValue = button.value > 0 ? button.value : button.pressed ? 1 : 0
            if (pressedValue >= binding.threshold && pressedValue > value) value = pressedValue
          } else if (binding.kind === 'axis') {
            const raw = gamepad.axes[binding.index] ?? 0
            const magnitude = Math.abs(raw)
            if (magnitude <= deadzone) continue
            if ((raw > 0 ? 1 : -1) !== binding.direction) continue
            const scaled = Math.min(1, (magnitude - deadzone) / (1 - deadzone))
            if (scaled >= binding.threshold && scaled > value) value = scaled
          }
        }
        if (value > 0) gamepadValues.set(action, value)
      }
    }

    emitEdges(gamepadValues, previousGamepadValues)
    copyGamepadValues()
  }

  const copyGamepadValues = () => {
    previousGamepadValues.clear()
    for (const [action, value] of gamepadValues) previousGamepadValues.set(action, value)
  }

  const pollVirtual = () => {
    emitEdges(virtualValues, previousVirtualValues)
    previousVirtualValues.clear()
    for (const [action, value] of virtualValues) previousVirtualValues.set(action, value)
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.repeat) return
    keysDown.add(event.code)
    keysPressed.add(event.code)
    keysReleased.delete(event.code)

    for (const action of parsed.actionsByCode.get(event.code) ?? []) {
      pressKeyboardAction(action)
    }
    for (const chord of parsed.chordsByCode.get(event.code) ?? []) {
      if (chord.codes.every((code) => keysDown.has(code))) pressKeyboardAction(chord.action)
    }
  }

  const onKeyUp = (event: KeyboardEvent) => {
    keysDown.delete(event.code)
    keysReleased.add(event.code)

    for (const action of parsed.actionsByCode.get(event.code) ?? []) {
      releaseKeyboardAction(action)
    }
    for (const chord of parsed.chordsByCode.get(event.code) ?? []) {
      releaseKeyboardAction(chord.action)
    }
  }

  const onPointerMove = (event: PointerEvent) => {
    pointer.x = event.clientX
    pointer.y = event.clientY
    pointer.deltaX += event.movementX
    pointer.deltaY += event.movementY
  }

  const onPointerDown = (event: PointerEvent) => {
    pointer.buttons = event.buttons
  }

  const onPointerUp = (event: PointerEvent) => {
    pointer.buttons = event.buttons
  }

  const onWheel = (event: WheelEvent) => {
    wheel += event.deltaY
  }

  const onPointerLockChange = () => {
    pointer.locked = lockTarget !== null && document.pointerLockElement === lockTarget
    if (!pointer.locked) lockTarget = null
  }

  const onGamepadConnected = () => {
    gamepadConnected = true
  }

  const onGamepadDisconnected = () => {
    gamepadConnected = false
  }

  const manager: InputManager = {
    isDown: (action) => actionEnabled(action) && getValue(action) >= 0.5,
    wasPressed: (action) => actionEnabled(action) && actionsPressed.has(action),
    wasReleased: (action) => actionEnabled(action) && actionsReleased.has(action),
    getValue,
    axis: (negativeAction, positiveAction) => {
      const value = getValue(positiveAction) - getValue(negativeAction)
      return Math.max(-1, Math.min(1, value))
    },
    isKeyDown: (code) => keysDown.has(code),
    isMouseDown: (button = 0) => (pointer.buttons & (1 << button)) !== 0,
    pointer,
    get wheel() {
      return wheel
    },
    get gamepadConnected() {
      return gamepadConnected
    },

    get context() {
      return activeContext
    },
    setContext(name) {
      activeContext = name
    },
    defineContexts(next) {
      contexts = next
      if (!(activeContext in contexts)) {
        activeContext = 'game' in contexts ? 'game' : (Object.keys(contexts)[0] ?? 'game')
      }
    },

    getBindings() {
      return bindings
    },
    setBindings(next) {
      bindings = next
      parsed = parseBindings(next)
      keyboardDown.clear()
      gamepadValues.clear()
      previousGamepadValues.clear()
    },
    rebind(action, sources) {
      manager.setBindings({ ...bindings, [action]: sources })
    },

    setVirtualAction(action, value) {
      const clamped = Math.max(0, Math.min(1, value))
      if (clamped === 0) virtualValues.delete(action)
      else virtualValues.set(action, clamped)
    },

    poll() {
      pollGamepads()
      pollVirtual()
    },

    requestPointerLock(element) {
      lockTarget = element
      void element.requestPointerLock()
    },
    exitPointerLock() {
      if (document.pointerLockElement) document.exitPointerLock()
    },
    reset() {
      keysDown.clear()
      keysPressed.clear()
      keysReleased.clear()
      keyboardDown.clear()
      actionsPressed.clear()
      actionsReleased.clear()
      gamepadValues.clear()
      previousGamepadValues.clear()
      virtualValues.clear()
      previousVirtualValues.clear()
      pointer.buttons = 0
      pointer.deltaX = 0
      pointer.deltaY = 0
      wheel = 0
    },
    endFrame() {
      keysPressed.clear()
      keysReleased.clear()
      actionsPressed.clear()
      actionsReleased.clear()
      pointer.deltaX = 0
      pointer.deltaY = 0
      wheel = 0
    },
    attach(target) {
      if (detach) return detach

      target.addEventListener('keydown', onKeyDown)
      target.addEventListener('keyup', onKeyUp)
      target.addEventListener('pointermove', onPointerMove)
      target.addEventListener('pointerdown', onPointerDown)
      target.addEventListener('pointerup', onPointerUp)
      target.addEventListener('wheel', onWheel, { passive: true })
      target.addEventListener('blur', manager.reset)
      target.addEventListener('gamepadconnected', onGamepadConnected)
      target.addEventListener('gamepaddisconnected', onGamepadDisconnected)
      document.addEventListener('pointerlockchange', onPointerLockChange)

      detach = () => {
        target.removeEventListener('keydown', onKeyDown)
        target.removeEventListener('keyup', onKeyUp)
        target.removeEventListener('pointermove', onPointerMove)
        target.removeEventListener('pointerdown', onPointerDown)
        target.removeEventListener('pointerup', onPointerUp)
        target.removeEventListener('wheel', onWheel)
        target.removeEventListener('blur', manager.reset)
        target.removeEventListener('gamepadconnected', onGamepadConnected)
        target.removeEventListener('gamepaddisconnected', onGamepadDisconnected)
        document.removeEventListener('pointerlockchange', onPointerLockChange)
        manager.reset()
        detach = null
      }
      return detach
    },
  }

  return manager
}
