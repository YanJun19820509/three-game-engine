import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import {
  ANIMATED_MODEL_COMPONENT,
  createNodeComponentType,
  registerComponent,
  useGameEvents,
  useGameObject,
  useRegisterNodeComponent,
  useSceneComponents,
  type Component,
  type ComponentViewProps,
} from 'react-three-game/viewer'
import { useEngine } from '../EngineProvider'
import {
  createAnimationStateMachine,
  type AnimationParameter,
  type AnimationStateMachineDefinition,
  type AnimationStateMachineRuntime,
} from './stateMachine'

export interface AnimationStateMachineProperties {
  /** 状态机定义（JSON）：{ states, transitions, defaultState } */
  definitionJson: string
  /** 上身层轨道匹配的骨骼名关键字（逗号分隔） */
  upperBodyBones: string
  /** 自动把根运动位移应用到节点 */
  applyRootMotion: boolean
  /** 根骨骼名（与状态里的 rootBone 互为兜底） */
  rootMotionBone: string
  /** 根运动缩放 */
  rootMotionScale: number
}

export interface AnimationStateMachineHandle {
  readonly ready: boolean
  readonly state: string
  readonly upperState: string | null
  setParam(name: string, value: AnimationParameter): void
  getParam(name: string): AnimationParameter | undefined
  setTrigger(name: string): void
  setState(state: string, immediate?: boolean): void
  /** 取出并清空累计根运动位移（供角色控制器等自行应用） */
  consumeRootMotion(): [number, number, number] | null
}

export const ANIMATION_STATE_MACHINE_COMPONENT =
  createNodeComponentType<AnimationStateMachineHandle>('AnimationStateMachine')

function parseDefinition(json: string): AnimationStateMachineDefinition {
  try {
    const parsed = JSON.parse(json) as Partial<AnimationStateMachineDefinition>
    return {
      states: Array.isArray(parsed.states) ? parsed.states : [],
      transitions: Array.isArray(parsed.transitions) ? parsed.transitions : [],
      defaultState: typeof parsed.defaultState === 'string' ? parsed.defaultState : undefined,
    }
  } catch (error) {
    console.warn('[AnimationStateMachine] definitionJson 解析失败', error)
    return { states: [], transitions: [] }
  }
}

function AnimationStateMachineView({
  properties,
  children,
}: ComponentViewProps<AnimationStateMachineProperties>) {
  const engine = useEngine()
  const gameEvents = useGameEvents()
  const gameObject = useGameObject()
  const animatedModels = useSceneComponents(ANIMATED_MODEL_COMPONENT)
  const runtimeRef = useRef<AnimationStateMachineRuntime | null>(null)

  const definition = useMemo(
    () => parseDefinition(properties.definitionJson),
    [properties.definitionJson],
  )
  const animated = useMemo(
    () => animatedModels.find((entry) => entry.nodeId === gameObject.id)?.value ?? null,
    [animatedModels, gameObject],
  )

  useEffect(() => {
    if (!animated) return
    // 停掉官方 AnimatedModel 的默认 mixer，避免与状态机 mixer 写同一批骨骼
    animated.stop()

    const runtime = createAnimationStateMachine({
      root: animated.object,
      clips: animated.animations,
      definition,
      upperBodyBones: properties.upperBodyBones
        .split(',')
        .map((bone) => bone.trim())
        .filter(Boolean),
      rootMotionBone: properties.rootMotionBone || undefined,
      onEvent: (payload) => {
        gameEvents.emit(payload.event.name, {
          sourceNodeId: gameObject.id,
          state: payload.state,
          animationTime: payload.event.time,
          ...payload.event.data,
        })
      },
    })
    runtimeRef.current = runtime

    return () => {
      runtimeRef.current = null
      runtime.dispose()
    }
  }, [
    animated,
    definition,
    properties.upperBodyBones,
    properties.rootMotionBone,
    gameEvents,
    gameObject,
  ])

  const handle = useMemo<AnimationStateMachineHandle>(
    () => ({
      get ready() {
        return runtimeRef.current !== null
      },
      get state() {
        return runtimeRef.current?.state ?? ''
      },
      get upperState() {
        return runtimeRef.current?.upperState ?? null
      },
      setParam(name, value) {
        runtimeRef.current?.setParam(name, value)
      },
      getParam(name) {
        return runtimeRef.current?.getParam(name)
      },
      setTrigger(name) {
        runtimeRef.current?.setTrigger(name)
      },
      setState(state, immediate) {
        runtimeRef.current?.setState(state, immediate)
      },
      consumeRootMotion() {
        return runtimeRef.current?.consumeRootMotion() ?? null
      },
    }),
    [],
  )
  useRegisterNodeComponent(ANIMATION_STATE_MACHINE_COMPONENT, handle)

  useFrame((_, delta) => {
    const runtime = runtimeRef.current
    if (!runtime) return
    const { paused, timeScale } = engine.state
    if (paused) return
    runtime.update(delta * timeScale)

    if (!properties.applyRootMotion) return
    const motion = runtime.consumeRootMotion()
    if (!motion) return
    const object = gameObject.transform
    if (!object) return
    const scale = properties.rootMotionScale
    object.position.x += motion[0] * scale
    object.position.y += motion[1] * scale
    object.position.z += motion[2] * scale
  })

  return <>{children}</>
}

/** 轻量动画状态机组件（G-10）：条件过渡、参数、trigger、全身/上身分层 */
export const AnimationStateMachineComponent: Component<AnimationStateMachineProperties> = {
  name: 'AnimationStateMachine',
  description:
    '基于自建 AnimationMixer 的状态机：条件过渡、参数/trigger、全身与上身遮罩分层；需与 AnimatedModel 同节点',
  properties: {
    definitionJson: {
      type: 'string',
      default: '{"states":[],"transitions":[]}',
      description: '状态机 JSON：states / transitions / defaultState',
    },
    upperBodyBones: {
      type: 'string',
      default: 'spine,chest,neck,head,shoulder,upperarm',
      description: '上身层轨道匹配的骨骼名关键字（逗号分隔）',
    },
    applyRootMotion: {
      type: 'boolean',
      default: false,
      description: '自动把根运动位移应用到节点',
    },
    rootMotionBone: { type: 'string', default: 'root', description: '根骨骼名' },
    rootMotionScale: { default: 1, step: 0.1, description: '根运动缩放' },
  },
  View: AnimationStateMachineView,
}

registerComponent(AnimationStateMachineComponent)
