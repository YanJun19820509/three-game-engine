import { useMemo, useEffect, useRef } from 'react'
import { box, capsule, MotionType, rigidBody, sphere } from 'crashcat'
import {
  createNodeComponentType,
  registerComponent,
  useGameEvents,
  useGameObject,
  useRegisterNodeComponent,
  type Component,
  type ComponentViewProps,
} from 'react-three-game/viewer'
import { useEngine } from '../EngineProvider'
import { usePhysics } from './PhysicsProvider'

export interface TriggerVolumeProperties {
  /** 触发体形状 */
  shape: 'box' | 'sphere' | 'capsule'
  /** box 尺寸（米） */
  size: [number, number, number]
  /** sphere / capsule 半径 */
  radius: number
  /** capsule 圆柱段半高 */
  halfHeight: number
  /** 只触发一次 */
  once: boolean
  /** 重复触发的冷却时间（秒） */
  cooldown: number
  /** 进入时派发的 GameEvents 名称，留空不派发 */
  enterEventName: string
  /** 离开时派发的 GameEvents 名称，留空不派发 */
  exitEventName: string
}

export interface TriggerEvent {
  readonly triggerNodeId: string
  readonly otherNodeId: string
  /** 当前区域内数量 */
  readonly count: number
}

export type TriggerEventHandler = (event: TriggerEvent) => void

export interface TriggerVolumeHandle {
  readonly nodeId: string
  /** 当前区域内节点数 */
  readonly count: number
  /** 当前区域内的节点 id */
  readonly inside: readonly string[]
  /** 是否已触发过（once 模式） */
  readonly fired: boolean
  onEnter(handler: TriggerEventHandler): () => void
  onExit(handler: TriggerEventHandler): () => void
}

export const TRIGGER_VOLUME_COMPONENT =
  createNodeComponentType<TriggerVolumeHandle>('TriggerVolume')

function TriggerVolumeView({
  properties,
  children,
}: ComponentViewProps<TriggerVolumeProperties>) {
  const engine = useEngine()
  const physics = usePhysics()
  const gameEvents = useGameEvents()
  const gameObject = useGameObject()
  const insideRef = useRef(new Set<string>())
  const firedRef = useRef(false)
  const lastFireRef = useRef(-Infinity)
  const enterListenersRef = useRef(new Set<TriggerEventHandler>())
  const exitListenersRef = useRef(new Set<TriggerEventHandler>())

  const runtimeId = gameObject.id
  const [sizeX, sizeY, sizeZ] = properties.size

  const debug = useMemo(
    () =>
      typeof window !== 'undefined' &&
      new URLSearchParams(window.location.search).get('physicsDebug') === '1',
    [],
  )

  const handle = useMemo<TriggerVolumeHandle>(
    () => ({
      nodeId: runtimeId,
      get count() {
        return insideRef.current.size
      },
      get inside() {
        return [...insideRef.current]
      },
      get fired() {
        return firedRef.current
      },
      onEnter(handler) {
        enterListenersRef.current.add(handler)
        return () => {
          enterListenersRef.current.delete(handler)
        }
      },
      onExit(handler) {
        exitListenersRef.current.add(handler)
        return () => {
          exitListenersRef.current.delete(handler)
        }
      },
    }),
    [runtimeId],
  )
  useRegisterNodeComponent(TRIGGER_VOLUME_COMPONENT, handle)

  // 创建固定传感器刚体
  useEffect(() => {
    const api = physics.api
    const object = gameObject.transform
    if (!api || !object) return

    const position = object.getWorldPosition(object.position.clone())
    const quaternion = object.getWorldQuaternion(object.quaternion.clone())

    const shape =
      properties.shape === 'sphere'
        ? sphere.create({ radius: Math.max(properties.radius, 0.01) })
        : properties.shape === 'capsule'
          ? capsule.create({
              radius: Math.max(properties.radius, 0.01),
              halfHeightOfCylinder: Math.max(properties.halfHeight, 0.01),
            })
          : box.create({
              halfExtents: [
                Math.max(sizeX / 2, 0.01),
                Math.max(sizeY / 2, 0.01),
                Math.max(sizeZ / 2, 0.01),
              ],
            })

    const body = rigidBody.create(api.world, {
      shape,
      objectLayer: api.staticObjectLayer,
      motionType: MotionType.STATIC,
      position: [position.x, position.y, position.z],
      quaternion: [quaternion.x, quaternion.y, quaternion.z, quaternion.w],
      sensor: true,
      userData: { nodeId: runtimeId },
    })
    api.register(runtimeId, body, {
      object,
      motionType: MotionType.STATIC,
      sensor: true,
    })

    insideRef.current.clear()
    firedRef.current = false
    lastFireRef.current = -Infinity

    return () => {
      api.unregister(runtimeId)
    }
  }, [
    physics.api,
    gameObject,
    runtimeId,
    properties.shape,
    properties.radius,
    properties.halfHeight,
    sizeX,
    sizeY,
    sizeZ,
  ])

  // 订阅传感器事件并应用触发规则
  useEffect(() => {
    const { events } = physics

    const fire = (handlers: Set<TriggerEventHandler>, otherNodeId: string) => {
      const event: TriggerEvent = {
        triggerNodeId: runtimeId,
        otherNodeId,
        count: insideRef.current.size,
      }
      for (const handler of handlers) handler(event)
    }

    const emitNamed = (name: string, otherNodeId: string) => {
      if (!name) return
      gameEvents.emit(name, {
        sourceNodeId: runtimeId,
        targetNodeId: otherNodeId,
        triggerCount: insideRef.current.size,
      })
    }

    return events.onAny((event) => {
      if (event.sourceNodeId !== runtimeId) return
      const other = event.targetNodeId
      if (!other) return

      if (event.type === 'sensor:enter') {
        if (insideRef.current.has(other)) return
        insideRef.current.add(other)

        const now = engine.time.elapsed
        if (properties.once && firedRef.current) return
        if (now - lastFireRef.current < properties.cooldown) return

        firedRef.current = true
        lastFireRef.current = now
        fire(enterListenersRef.current, other)
        emitNamed(properties.enterEventName, other)
      } else if (event.type === 'sensor:exit') {
        if (!insideRef.current.delete(other)) return
        fire(exitListenersRef.current, other)
        emitNamed(properties.exitEventName, other)
      }
    })
  }, [
    physics,
    runtimeId,
    engine,
    gameEvents,
    properties.once,
    properties.cooldown,
    properties.enterEventName,
    properties.exitEventName,
  ])

  // 静态触发体不需要逐帧同步
  return (
    <>
      {debug ? (
        <mesh frustumCulled={false} renderOrder={999}>
          {properties.shape === 'sphere' ? (
            <sphereGeometry args={[properties.radius, 16, 12]} />
          ) : properties.shape === 'capsule' ? (
            <capsuleGeometry args={[properties.radius, properties.halfHeight * 2, 8, 16]} />
          ) : (
            <boxGeometry args={[sizeX, sizeY, sizeZ]} />
          )}
          <meshBasicNodeMaterial
            wireframe
            color="#f472b6"
            transparent
            opacity={0.45}
            toneMapped={false}
          />
        </mesh>
      ) : null}
      {children}
    </>
  )
}

/** 触发器区域组件（G-07）：一次性触发、区域计数、进出回调与调试可视化 */
export const TriggerVolumeComponent: Component<TriggerVolumeProperties> = {
  name: 'TriggerVolume',
  description: '传感器触发区域：一次性/冷却、区域计数、进出回调、调试线框（?physicsDebug=1）',
  properties: {
    shape: {
      type: 'select',
      default: 'box',
      options: [
        { value: 'box', label: 'Box' },
        { value: 'sphere', label: 'Sphere' },
        { value: 'capsule', label: 'Capsule' },
      ],
    },
    size: { type: 'vector3', default: [2, 2, 2], description: 'box 尺寸（米）' },
    radius: { default: 1, step: 0.1, description: 'sphere / capsule 半径' },
    halfHeight: { default: 0.5, step: 0.1, description: 'capsule 圆柱段半高' },
    once: { type: 'boolean', default: false, description: '只触发一次' },
    cooldown: { default: 0.5, step: 0.1, description: '重复触发冷却（秒）' },
    enterEventName: { type: 'string', default: '', description: '进入时派发的 GameEvents 名称' },
    exitEventName: { type: 'string', default: '', description: '离开时派发的 GameEvents 名称' },
  },
  View: TriggerVolumeView,
}

registerComponent(TriggerVolumeComponent)
