import type { RootState } from '@react-three/fiber'
import { createStore, type Store } from './core/store'
import {
  createSystemRegistry,
  type System,
  type SystemContext,
  type SystemRegistry,
} from './core/systems'
import {
  createInputManager,
  type InputBindings,
  type InputContexts,
  type InputManager,
} from './input/inputManager'
import { createAudioService, type AudioService } from './audio/audio'
import { createSceneRegistry, type SceneRegistry } from './scene/scenes'
import { createSceneLoadGate, type SceneLoadGate } from './scene/sceneLoadGate'
import { createTweenManager, type TweenManager } from './tween/tween'
import { createEntityPool, type EntityPool } from './pool/entityPool'

/** 鼠标视角设置（G-04），由相机系统消费 */
export interface LookSettings {
  /** 灵敏度（弧度/像素） */
  sensitivity: number
  /** 水平方向反向 */
  invertX: boolean
  /** 垂直方向反向 */
  invertY: boolean
  /** 平滑时间（秒），0 表示不平滑 */
  smoothing: number
}

export const DEFAULT_LOOK_SETTINGS: LookSettings = {
  sensitivity: 0.0025,
  invertX: false,
  invertY: false,
  smoothing: 0.04,
}

export interface EngineState {
  paused: boolean
  timeScale: number
  sceneId: string | null
  look: LookSettings
}

export interface EngineTime {
  /** 已模拟的累计时间（秒，受 timeScale 与暂停影响） */
  elapsed: number
  /** 最近一帧原始时间（秒） */
  delta: number
  /** 最近一帧用于模拟的时间（秒，已乘 timeScale） */
  scaledDelta: number
  /** 已执行帧数 */
  frame: number
  /** 固定步长（秒） */
  fixedStep: number
}

export interface EngineMetrics {
  /** 最近一帧原始间隔（毫秒） */
  frameMs: number
  /** 由最近一帧间隔换算的 FPS，间隔为 0 时记 0 */
  fps: number
  /** 上一帧各系统 update 耗时（毫秒），键为 system.name */
  systemMs: Record<string, number>
  /** 绘制调用数，由渲染层每帧写入 */
  drawCalls: number
  /** 物理刚体数，由物理层采样写入 */
  bodyCount: number
}

export interface EngineOptions {
  /** 物理/确定性逻辑的固定步长，默认 1/60 */
  fixedStep?: number
  /** 单帧最多追赶的固定步数，默认 5 */
  maxSubSteps?: number
  timeScale?: number
  paused?: boolean
  /** 启动场景 id */
  sceneId?: string | null
  /** 动作 → 输入绑定（键盘码、组合键、手柄按钮/轴） */
  bindings?: InputBindings
  /** 手柄摇杆死区（0-1），默认 0.15 */
  gamepadDeadzone?: number
  /** 命名输入上下文，默认 { game: null, ui: ['pause'] } */
  inputContexts?: InputContexts
  /** 初始输入上下文，默认 'game' */
  inputContext?: string
  /** 鼠标视角设置 */
  look?: Partial<LookSettings>
}

const MAX_FRAME_DELTA = 0.25

export class Engine {
  readonly store: Store<EngineState>
  readonly systems: SystemRegistry = createSystemRegistry()
  readonly input: InputManager
  readonly audio: AudioService = createAudioService()
  readonly scenes: SceneRegistry = createSceneRegistry()
  /** 场景加载门（#13）：把画布内 PrefabInstance 的阶段桥接给加载流水线 */
  readonly sceneLoad: SceneLoadGate = createSceneLoadGate()
  readonly tweens: TweenManager = createTweenManager()
  /** 动态实体对象池（G-21）；切换场景时自动清空 */
  readonly pool: EntityPool = createEntityPool()
  readonly time: EngineTime
  /** 调试指标（#12）：供调试面板读取，面板按低频快照，不逐帧进 React 树 */
  readonly metrics: EngineMetrics = {
    frameMs: 0,
    fps: 0,
    systemMs: {},
    drawCalls: 0,
    bodyCount: 0,
  }
  private readonly fixedStep: number
  private readonly maxSubSteps: number
  private accumulator = 0
  private cleanups: Array<() => void> = []

  constructor(options: EngineOptions = {}) {
    this.fixedStep = options.fixedStep ?? 1 / 60
    this.maxSubSteps = options.maxSubSteps ?? 5
    this.time = {
      elapsed: 0,
      delta: 0,
      scaledDelta: 0,
      frame: 0,
      fixedStep: this.fixedStep,
    }
    this.store = createStore<EngineState>({
      paused: options.paused ?? false,
      timeScale: options.timeScale ?? 1,
      sceneId: options.sceneId ?? null,
      look: { ...DEFAULT_LOOK_SETTINGS, ...options.look },
    })
    this.input = createInputManager(options.bindings, {
      deadzone: options.gamepadDeadzone,
      contexts: options.inputContexts,
      context: options.inputContext,
    })

    // 任何 sceneId 变化（含直接改 store）都清空池，避免跨场景残留
    let lastSceneId = this.state.sceneId
    this.store.subscribe(() => {
      const sceneId = this.store.getState().sceneId
      if (sceneId === lastSceneId) return
      lastSceneId = sceneId
      this.pool.clear()
    })
  }

  get state(): EngineState {
    return this.store.getState()
  }

  get isPaused(): boolean {
    return this.state.paused
  }

  addSystem(system: System): () => void {
    return this.systems.add(system)
  }

  setPaused(paused: boolean): void {
    this.store.setState({ paused })
  }

  pause(): void {
    this.setPaused(true)
  }

  resume(): void {
    this.setPaused(false)
  }

  togglePause(): void {
    this.setPaused(!this.state.paused)
  }

  setTimeScale(timeScale: number): void {
    this.store.setState({ timeScale: Math.max(0, timeScale) })
  }

  /** 当前鼠标视角设置（只读快照） */
  get look(): LookSettings {
    return this.state.look
  }

  /** 合并更新鼠标视角设置，相机系统在下一帧生效 */
  setLookSettings(patch: Partial<LookSettings>): void {
    this.store.setState({ look: { ...this.state.look, ...patch } })
  }

  setScene(sceneId: string | null): void {
    if (sceneId !== null && !this.scenes.get(sceneId)) {
      throw new Error(`未注册的场景: ${sceneId}`)
    }
    this.store.setState({ sceneId })
  }

  /** 渲染循环每帧调用一次，由 EngineCanvas 内部驱动。 */
  update(rawDelta: number, frame: RootState): void {
    // 先轮询手柄与虚拟输入，保证本帧系统读到最新状态与边沿
    this.input.poll()

    const { paused, timeScale } = this.state
    const delta = Math.min(Math.max(rawDelta, 0), MAX_FRAME_DELTA)
    const scaledDelta = paused ? 0 : delta * timeScale
    const frameInterval = Math.max(rawDelta, 0)

    this.time.delta = delta
    this.time.scaledDelta = scaledDelta
    this.time.frame += 1
    // 指标用未钳制的原始间隔，长卡顿时才能反映真实帧率
    this.metrics.frameMs = frameInterval * 1000
    this.metrics.fps = frameInterval > 0 ? 1 / frameInterval : 0
    // 每帧重置系统耗时，暂停后不再显示上一帧的过期数据
    this.metrics.systemMs = {}

    // 补间按帧推进，自动受暂停与 timeScale 影响
    this.tweens.update(scaledDelta)

    if (paused) {
      // 暂停时只运行显式声明 runWhilePaused 的系统（用于恢复游戏、菜单输入等）
      this.runSystems((system) => system.runWhilePaused === true, 0, 0, frame)
    } else {
      this.accumulator += scaledDelta
      let steps = 0
      while (this.accumulator >= this.fixedStep && steps < this.maxSubSteps) {
        this.accumulator -= this.fixedStep
        this.time.elapsed += this.fixedStep
        this.runSystems((system) => system.fixed === true, this.fixedStep, this.fixedStep, frame)
        steps += 1
      }
      if (steps === this.maxSubSteps) {
        // 丢弃积压时间，避免帧率过低时出现死亡螺旋
        this.accumulator = 0
      }
      if (scaledDelta > 0) {
        this.time.elapsed += scaledDelta
        this.runSystems((system) => system.fixed !== true, delta, scaledDelta, frame)
      }
    }

    this.input.endFrame()
  }

  /** 挂载浏览器事件监听与音频解锁，返回清理函数。 */
  mount(window: Window): () => void {
    if (this.cleanups.length > 0) return () => this.unmount()

    this.cleanups.push(this.input.attach(window))

    const unlock = () => {
      void this.audio.unlock()
    }
    window.addEventListener('pointerdown', unlock, { once: true })
    window.addEventListener('keydown', unlock, { once: true })
    this.cleanups.push(() => {
      window.removeEventListener('pointerdown', unlock)
      window.removeEventListener('keydown', unlock)
    })

    return () => this.unmount()
  }

  unmount(): void {
    for (const cleanup of this.cleanups.splice(0)) cleanup()
  }

  private runSystems(
    predicate: (system: System) => boolean,
    delta: number,
    scaledDelta: number,
    frame: RootState,
  ): void {
    for (const system of this.systems.list()) {
      if (!predicate(system)) continue
      const context: SystemContext = {
        engine: this,
        delta,
        scaledDelta,
        elapsed: this.time.elapsed,
        frame,
      }
      const start = performance.now()
      system.update(context)
      // 固定步系统一帧可能跑多次，这里累加成帧总耗时
      this.metrics.systemMs[system.name] =
        (this.metrics.systemMs[system.name] ?? 0) + (performance.now() - start)
    }
  }
}

export function createEngine(options: EngineOptions = {}): Engine {
  return new Engine(options)
}
