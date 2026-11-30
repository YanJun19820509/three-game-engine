import {
  AnimationClip,
  AnimationMixer,
  LoopOnce,
  LoopRepeat,
  VectorKeyframeTrack,
  type AnimationAction,
  type Object3D,
} from 'three'

export type AnimationLayer = 'full' | 'upper'

export type AnimationParameter = number | boolean

export type ConditionOperator = '>' | '>=' | '<' | '<=' | '==' | '!=' | 'trigger'

export interface AnimationCondition {
  param: string
  op: ConditionOperator
  value?: number | boolean
}

export interface AnimationStateEvent {
  /** 片段内触发时间（秒） */
  time: number
  /** 事件名（由组件派发到 GameEvents） */
  name: string
  /** 附加数据 */
  data?: Record<string, unknown>
}

export interface AnimationStateDefinition {
  /** 状态 id */
  name: string
  /** 动画片段名（AnimatedModel 的 clip 名） */
  clip: string
  /** full = 全身层；upper = 上身叠加层（只取匹配骨骼的轨道） */
  layer?: AnimationLayer
  /** 播放速度倍率，默认 1 */
  speed?: number
  /** 是否循环，默认 true */
  loop?: boolean
  /** 过渡时间（秒），默认 0.2 */
  fade?: number
  /** 片段内定时事件 */
  events?: AnimationStateEvent[]
  /** 提取根运动位移（仅 full 层） */
  rootMotion?: boolean
  /** 根骨骼名，缺省使用 rootMotionBone 选项 */
  rootBone?: string
}

export interface AnimationTransition {
  /** 来源状态 id，'*' 表示任意状态 */
  from: string | '*'
  to: string
  /** 全部满足才触发；为空表示无条件 */
  conditions?: AnimationCondition[]
  /** 需要当前动画播放到 exitTime 才允许过渡 */
  hasExitTime?: boolean
  /** 归一化退出时间（0-1），默认 1 */
  exitTime?: number
  /** 进入来源状态后的最短停留时间（秒） */
  minDuration?: number
  /** 数值大的优先 */
  priority?: number
}

export interface AnimationStateMachineDefinition {
  states: AnimationStateDefinition[]
  transitions?: AnimationTransition[]
  defaultState?: string
}

export interface AnimationEventPayload {
  state: string
  event: AnimationStateEvent
}

export interface AnimationStateMachineRuntime {
  setParam(name: string, value: AnimationParameter): void
  getParam(name: string): AnimationParameter | undefined
  setTrigger(name: string): void
  setState(state: string, immediate?: boolean): void
  /** 取出并清空累计根运动位移（模型局部空间） */
  consumeRootMotion(): [number, number, number] | null
  readonly state: string
  readonly upperState: string | null
  update(delta: number): void
  dispose(): void
}

interface LayerState {
  current: AnimationAction | null
  stateName: string
  elapsed: number
  /** 上一帧的片段播放时间，-1 表示刚进入状态 */
  prevTime: number
  firedEvents: Set<number>
}

/** three 的 KeyframeTrack 运行时提供 createInterpolant，但类型未公开 */
interface RootMotionInterpolant {
  evaluate(time: number): ArrayLike<number>
}

function createTrackInterpolant(track: VectorKeyframeTrack): RootMotionInterpolant {
  return (
    track as unknown as { createInterpolant(): RootMotionInterpolant }
  ).createInterpolant()
}

interface StateRuntime {
  action: AnimationAction
  definition: AnimationStateDefinition
  /** 根骨骼位置轨道的插值器（轨道已从播放片段中剥离） */
  rootInterpolant: RootMotionInterpolant | null
  rootPrevious: [number, number, number] | null
  /** 上一次根运动采样时间，用于检测循环回绕 */
  rootPrevTime: number
}

const DEFAULT_FADE = 0.2
/** 单帧根运动上限，避免循环回绕造成瞬移 */
const MAX_ROOT_MOTION_STEP = 0.5

/**
 * 轻量动画状态机（G-10 / G-11）：
 * - 条件过渡（数值/布尔/trigger）、最短停留、退出时间、优先级
 * - full（全身）与 upper（上身遮罩）两层，独立切换并交叉淡化
 * - 片段内定时事件、根骨骼位移提取
 */
export function createAnimationStateMachine(options: {
  root: Object3D
  clips: readonly AnimationClip[]
  definition: AnimationStateMachineDefinition
  upperBodyBones?: readonly string[]
  rootMotionBone?: string
  onEvent?: (payload: AnimationEventPayload) => void
}): AnimationStateMachineRuntime {
  const { root, clips, definition } = options
  const upperBodyBones = (options.upperBodyBones ?? []).map((bone) => bone.toLowerCase())
  const states = new Map(definition.states.map((state) => [state.name, state]))
  const transitions = definition.transitions ?? []
  const params = new Map<string, AnimationParameter>()
  const triggers = new Set<string>()
  const mixer = new AnimationMixer(root)
  const stateRuntimes = new Map<string, StateRuntime>()
  const clipByName = new Map(clips.map((clip) => [clip.name.toLowerCase(), clip]))
  const rootMotion: [number, number, number] = [0, 0, 0]

  const layers: Record<AnimationLayer, LayerState> = {
    full: { current: null, stateName: '', elapsed: 0, prevTime: -1, firedEvents: new Set() },
    upper: { current: null, stateName: '', elapsed: 0, prevTime: -1, firedEvents: new Set() },
  }

  for (const state of definition.states) {
    const layer = state.layer ?? 'full'
    const sourceClip = clipByName.get(state.clip.toLowerCase())
    if (!sourceClip) continue

    let clip = sourceClip

    // 上身层：只保留匹配骨骼的轨道
    if (layer === 'upper') {
      const tracks = sourceClip.tracks.filter((track) =>
        upperBodyBones.some((bone) => track.name.toLowerCase().includes(bone)),
      )
      if (tracks.length === 0) continue
      clip = new AnimationClip(`${sourceClip.name}__upper`, sourceClip.duration, tracks)
    }

    // 根运动：提取根骨骼位置轨道供采样，并从播放片段中剥离避免视觉位移叠加
    let rootInterpolant: RootMotionInterpolant | null = null
    const rootBone = state.rootBone ?? options.rootMotionBone
    if (layer === 'full' && state.rootMotion && rootBone) {
      const trackName = `${rootBone}.position`
      const rootTrack = sourceClip.tracks.find((track) => track.name === trackName)
      if (rootTrack instanceof VectorKeyframeTrack) {
        rootInterpolant = createTrackInterpolant(rootTrack)
        clip = new AnimationClip(
          `${sourceClip.name}__root`,
          sourceClip.duration,
          sourceClip.tracks.filter((track) => track !== rootTrack),
        )
      }
    }

    const action = mixer.clipAction(clip, root)
    action.setLoop(state.loop === false ? LoopOnce : LoopRepeat, state.loop === false ? 1 : Infinity)
    action.clampWhenFinished = state.loop === false
    stateRuntimes.set(state.name, {
      action,
      definition: state,
      rootInterpolant,
      rootPrevious: null,
      rootPrevTime: -1,
    })
  }

  const normalizedTime = (layer: LayerState): number => {
    const action = layer.current
    if (!action) return 0
    const duration = action.getClip().duration
    if (duration <= 0) return 1
    if (action.loop === LoopOnce) return Math.min(1, action.time / duration)
    return (action.time % duration) / duration
  }

  const conditionMet = (condition: AnimationCondition): boolean => {
    if (condition.op === 'trigger') return triggers.has(condition.param)
    const current = params.get(condition.param)
    if (current === undefined) return false
    const expected = condition.value

    if (typeof current === 'boolean' || typeof expected === 'boolean') {
      const a = Boolean(current)
      const b = Boolean(expected)
      if (condition.op === '==') return a === b
      if (condition.op === '!=') return a !== b
      return false
    }

    const a = Number(current)
    const b = Number(expected ?? 0)
    switch (condition.op) {
      case '>':
        return a > b
      case '>=':
        return a >= b
      case '<':
        return a < b
      case '<=':
        return a <= b
      case '==':
        return a === b
      case '!=':
        return a !== b
      default:
        return false
    }
  }

  const pickTransition = (
    layerName: AnimationLayer,
    layer: LayerState,
  ): AnimationTransition | null => {
    let best: AnimationTransition | null = null
    let bestPriority = -Infinity

    for (const transition of transitions) {
      if (transition.to === layer.stateName) continue
      if (transition.from !== '*' && transition.from !== layer.stateName) continue
      const target = states.get(transition.to)
      if (!target || (target.layer ?? 'full') !== layerName) continue
      if (layer.stateName !== '' && transition.minDuration !== undefined) {
        if (layer.elapsed < transition.minDuration) continue
      }
      if (transition.hasExitTime) {
        const exitTime = transition.exitTime ?? 1
        if (normalizedTime(layer) < exitTime) continue
      }
      if (transition.conditions && !transition.conditions.every(conditionMet)) continue

      const priority = transition.priority ?? 0
      if (priority > bestPriority) {
        best = transition
        bestPriority = priority
      }
    }

    return best
  }

  const enterState = (stateName: string, immediate: boolean): void => {
    const state = states.get(stateName)
    const runtime = stateRuntimes.get(stateName)
    if (!state || !runtime) return

    const layerName = state.layer ?? 'full'
    const layer = layers[layerName]
    const previous = layer.current
    const next = runtime.action
    const fade = state.fade ?? DEFAULT_FADE

    if (previous !== next) {
      next.reset()
      next.setEffectiveTimeScale(state.speed ?? 1)
      next.setEffectiveWeight(1)
      next.play()

      if (previous) {
        if (immediate || fade <= 0) previous.stop()
        else next.crossFadeFrom(previous, fade, false)
      } else if (!immediate && fade > 0) {
        next.fadeIn(fade)
      }
    } else if (!next.isRunning()) {
      next.play()
    }

    layer.current = next
    layer.stateName = stateName
    layer.elapsed = 0
    layer.prevTime = -1
    layer.firedEvents.clear()
    runtime.rootPrevious = null
    runtime.rootPrevTime = -1
  }

  const consumeTriggers = (transition: AnimationTransition): void => {
    for (const condition of transition.conditions ?? []) {
      if (condition.op === 'trigger') triggers.delete(condition.param)
    }
  }

  const fireEvents = (
    layer: LayerState,
    from: number,
    to: number,
    duration: number,
  ): void => {
    const runtime = stateRuntimes.get(layer.stateName)
    if (!runtime) return
    const events = runtime.definition.events
    if (!events?.length) return

    for (let index = 0; index < events.length; index += 1) {
      if (layer.firedEvents.has(index)) continue
      const time = Math.min(Math.max(events[index].time, 0), duration)
      if (time <= from || time > to) continue
      layer.firedEvents.add(index)
      options.onEvent?.({ state: layer.stateName, event: events[index] })
    }
  }

  const processEvents = (layer: LayerState): void => {
    const runtime = stateRuntimes.get(layer.stateName)
    if (!runtime) return
    const duration = runtime.action.getClip().duration
    const currentTime = runtime.action.time
    const looping = runtime.action.loop === LoopRepeat

    if (layer.prevTime < 0) {
      fireEvents(layer, -1, currentTime, duration)
    } else if (looping && currentTime < layer.prevTime) {
      fireEvents(layer, layer.prevTime, duration, duration)
      layer.firedEvents.clear()
      fireEvents(layer, -1, currentTime, duration)
    } else {
      fireEvents(layer, layer.prevTime, currentTime, duration)
    }

    layer.prevTime = currentTime
  }

  const processRootMotion = (layer: LayerState): void => {
    const runtime = stateRuntimes.get(layer.stateName)
    if (!runtime?.rootInterpolant) return

    const time = runtime.action.time
    // 循环回绕时丢弃跨圈位移，避免瞬移
    if (runtime.rootPrevTime >= 0 && time < runtime.rootPrevTime) {
      runtime.rootPrevious = null
    }

    const sample = runtime.rootInterpolant.evaluate(time)
    const current: [number, number, number] = [sample[0], sample[1], sample[2]]

    if (runtime.rootPrevious) {
      let dx = current[0] - runtime.rootPrevious[0]
      let dy = current[1] - runtime.rootPrevious[1]
      let dz = current[2] - runtime.rootPrevious[2]
      const length = Math.hypot(dx, dy, dz)
      if (length > MAX_ROOT_MOTION_STEP) {
        const scale = MAX_ROOT_MOTION_STEP / length
        dx *= scale
        dy *= scale
        dz *= scale
      }
      rootMotion[0] += dx
      rootMotion[1] += dy
      rootMotion[2] += dz
    }

    runtime.rootPrevious = current
    runtime.rootPrevTime = time
  }

  const runtime: AnimationStateMachineRuntime = {
    setParam(name, value) {
      params.set(name, value)
    },
    getParam(name) {
      return params.get(name)
    },
    setTrigger(name) {
      triggers.add(name)
    },
    setState(state, immediate = false) {
      enterState(state, immediate)
    },
    consumeRootMotion() {
      if (rootMotion[0] === 0 && rootMotion[1] === 0 && rootMotion[2] === 0) return null
      const result: [number, number, number] = [rootMotion[0], rootMotion[1], rootMotion[2]]
      rootMotion[0] = 0
      rootMotion[1] = 0
      rootMotion[2] = 0
      return result
    },
    get state() {
      return layers.full.stateName
    },
    get upperState() {
      return layers.upper.stateName || null
    },
    update(delta) {
      for (const layerName of ['full', 'upper'] as const) {
        const layer = layers[layerName]
        if (!layer.current) continue
        layer.elapsed += delta
        const transition = pickTransition(layerName, layer)
        if (!transition) continue
        enterState(transition.to, false)
        consumeTriggers(transition)
      }

      mixer.update(delta)

      for (const layerName of ['full', 'upper'] as const) {
        const layer = layers[layerName]
        if (!layer.current) continue
        processEvents(layer)
        if (layerName === 'full') processRootMotion(layer)
      }
    },
    dispose() {
      mixer.stopAllAction()
      mixer.uncacheRoot(root)
    },
  }

  const initial = definition.defaultState ?? definition.states[0]?.name
  if (initial) enterState(initial, true)

  return runtime
}
