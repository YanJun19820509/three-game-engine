import { createPortal, useFrame, useThree } from '@react-three/fiber'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Vector3 } from 'three'
import { CrashcatRagdoll } from 'react-three-game/plugins/crashcat'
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

export interface RagdollControllerProperties {
  /** 布娃娃缩放 */
  scale: number
  /** 布娃娃颜色 */
  color: string
  /** 是否启用稳定约束 */
  stabilize: boolean
  /** 布娃娃生成位置相对节点原点的偏移（节点原点在胶囊中心时通常为负值） */
  positionOffset: [number, number, number]
  /** 触发死亡的 GameEvents 名称，留空则仅通过 API 切换 */
  deathEventName: string
  /** 命中冲量强度（沿事件法线方向） */
  hitImpulse: number
  /** 是否自动恢复 */
  autoRestore: boolean
  /** 自动恢复延迟（秒） */
  restoreDelay: number
}

export interface RagdollControllerHandle {
  readonly active: boolean
  /** 切换到布娃娃；可传入初始速度作为命中冲量 */
  activate(impulse?: [number, number, number]): void
  /** 恢复动画状态（布娃娃刚体卸载，不移动节点） */
  restore(): void
}

export const RAGDOLL_CONTROLLER_COMPONENT =
  createNodeComponentType<RagdollControllerHandle>('RagdollController')

const DEFAULT_IMPULSE: [number, number, number] = [0, 0, 0]

function RagdollControllerView({
  properties,
  children,
}: ComponentViewProps<RagdollControllerProperties>) {
  const engine = useEngine()
  const gameEvents = useGameEvents()
  const gameObject = useGameObject()
  const scene = useThree((state) => state.scene)

  const [active, setActive] = useState(false)
  const [impulse, setImpulse] = useState<[number, number, number]>(DEFAULT_IMPULSE)
  const activeRef = useRef(false)
  const activeSinceRef = useRef(0)
  const spawnRef = useRef<[number, number, number]>([0, 0, 0])
  const nodeVisibilityRef = useRef<boolean | null>(null)
  const worldPosition = useRef(new Vector3())

  const hideNode = useCallback(() => {
    const object = gameObject.transform
    if (!object) return
    nodeVisibilityRef.current = object.visible
    object.visible = false
  }, [gameObject])

  const showNode = useCallback(() => {
    const object = gameObject.transform
    if (!object || nodeVisibilityRef.current === null) return
    object.visible = nodeVisibilityRef.current
    nodeVisibilityRef.current = null
  }, [gameObject])

  const activate = useCallback(
    (nextImpulse?: [number, number, number]) => {
      if (activeRef.current) return
      const object = gameObject.transform
      if (object) {
        object.getWorldPosition(worldPosition.current)
        const [ox, oy, oz] = properties.positionOffset
        spawnRef.current = [
          worldPosition.current.x + ox,
          worldPosition.current.y + oy,
          worldPosition.current.z + oz,
        ]
      }
      setImpulse(nextImpulse ?? DEFAULT_IMPULSE)
      activeRef.current = true
      activeSinceRef.current = engine.time.elapsed
      setActive(true)
      hideNode()
    },
    [engine, gameObject, hideNode, properties.positionOffset],
  )

  const restore = useCallback(() => {
    if (!activeRef.current) return
    activeRef.current = false
    setActive(false)
    showNode()
  }, [showNode])

  const handle = useMemo<RagdollControllerHandle>(
    () => ({
      get active() {
        return activeRef.current
      },
      activate,
      restore,
    }),
    [activate, restore],
  )
  useRegisterNodeComponent(RAGDOLL_CONTROLLER_COMPONENT, handle)

  // 死亡事件触发：有碰撞法线时沿法线施加冲量
  useEffect(() => {
    const name = properties.deathEventName
    if (!name) return
    return gameEvents.on(name, (payload) => {
      const contact = payload as { collisionNormal?: [number, number, number] } | undefined
      const normal = contact?.collisionNormal
      if (normal && properties.hitImpulse > 0) {
        activate([
          normal[0] * properties.hitImpulse,
          normal[1] * properties.hitImpulse + properties.hitImpulse * 0.5,
          normal[2] * properties.hitImpulse,
        ])
      } else {
        activate()
      }
    })
  }, [gameEvents, properties.deathEventName, properties.hitImpulse, activate])

  // 自动恢复
  useFrame(() => {
    if (!activeRef.current || !properties.autoRestore) return
    if (engine.time.elapsed - activeSinceRef.current >= properties.restoreDelay) restore()
  })

  // 卸载时恢复节点可见性（不改 React 状态）
  useEffect(() => {
    return () => {
      const object = gameObject.transform
      if (object && nodeVisibilityRef.current !== null) {
        object.visible = nodeVisibilityRef.current
      }
    }
  }, [gameObject])

  return (
    <>
      {children}
      {active
        ? createPortal(
            <CrashcatRagdoll
              position={spawnRef.current}
              scale={properties.scale}
              stabilize={properties.stabilize}
              color={properties.color}
              initialLinearVelocity={impulse}
              clickImpulse={0}
            />,
            scene,
          )
        : null}
    </>
  )
}

/** 动画 ↔ 布娃娃切换组件（G-08）：死亡切换、命中冲量、恢复与自动恢复 */
export const RagdollControllerComponent: Component<RagdollControllerProperties> = {
  name: 'RagdollController',
  description: '动画与布娃娃切换：死亡事件触发、命中冲量、恢复/自动恢复',
  properties: {
    scale: { default: 1, step: 0.1, description: '布娃娃缩放' },
    color: { type: 'color', default: '#f97316', description: '布娃娃颜色' },
    stabilize: { type: 'boolean', default: true, description: '启用稳定约束' },
    positionOffset: {
      type: 'vector3',
      default: [0, -0.95, 0],
      description: '布娃娃生成位置相对节点的偏移',
    },
    deathEventName: {
      type: 'string',
      default: '',
      description: '触发死亡的 GameEvents 名称',
    },
    hitImpulse: { default: 0, step: 0.5, min: 0, description: '命中冲量强度' },
    autoRestore: { type: 'boolean', default: false, description: '是否自动恢复' },
    restoreDelay: { default: 4, step: 0.5, min: 0, description: '自动恢复延迟（秒）' },
  },
  View: RagdollControllerView,
}

registerComponent(RagdollControllerComponent)
