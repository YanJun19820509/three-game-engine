import { useFrame } from '@react-three/fiber'
import { useRef } from 'react'
import { Vector3 } from 'three'
import {
  registerComponent,
  useGameObject,
  type Component,
  type ComponentViewProps,
} from 'react-three-game/viewer'
import { useEngine } from '../EngineProvider'

export interface MovingPlatformProperties {
  /** 往返位移（米），相对初始位置沿此向量移动 */
  offset: [number, number, number]
  /** 移动速度（米/秒） */
  speed: number
  /** 端点停留时间（秒） */
  pauseDuration: number
  /** 起始相位（0-1），用于错开多个平台 */
  phase: number
}

/**
 * 移动平台（G-09）：按当前引擎时间做往返位移。
 * 节点需同时挂 `CrashcatPhysics`（type = kinematicPosition），
 * 平台刚体速度由官方运行时同步，KCC 角色可随之承载。
 */
function MovingPlatformView({
  properties,
  children,
}: ComponentViewProps<MovingPlatformProperties>) {
  const engine = useEngine()
  const gameObject = useGameObject()
  const spawnRef = useRef(new Vector3())
  const initializedRef = useRef(false)

  useFrame(() => {
    const object = gameObject.transform
    if (!object) return
    if (!initializedRef.current) {
      spawnRef.current.copy(object.position)
      initializedRef.current = true
    }

    const [ox, oy, oz] = properties.offset
    const distance = Math.hypot(ox, oy, oz)
    if (distance < 1e-4 || properties.speed <= 0) return

    const travel = distance / properties.speed
    const pause = Math.max(0, properties.pauseDuration)
    const cycle = travel * 2 + pause * 2
    let time = (engine.time.elapsed + properties.phase * cycle) % cycle
    if (time < 0) time += cycle

    let progress: number
    if (time < travel) progress = time / travel
    else if (time < travel + pause) progress = 1
    else if (time < travel * 2 + pause) progress = 1 - (time - travel - pause) / travel
    else progress = 0

    const travelled = progress * distance
    object.position.set(
      spawnRef.current.x + (ox / distance) * travelled,
      spawnRef.current.y + (oy / distance) * travelled,
      spawnRef.current.z + (oz / distance) * travelled,
    )
  }, -3)

  return <>{children}</>
}

/** 移动平台组件：往返位移，配合 kinematicPosition 刚体承载角色 */
export const MovingPlatformComponent: Component<MovingPlatformProperties> = {
  name: 'MovingPlatform',
  description: '往返移动平台；需同时挂 CrashcatPhysics(type=kinematicPosition) 才能承载角色',
  properties: {
    offset: { type: 'vector3', default: [0, 0, -6], description: '往返位移（米）' },
    speed: { default: 1.2, step: 0.1, min: 0, description: '移动速度（米/秒）' },
    pauseDuration: { default: 0.5, step: 0.1, min: 0, description: '端点停留时间（秒）' },
    phase: { default: 0, step: 0.05, description: '起始相位（0-1）' },
  },
  View: MovingPlatformView,
}

registerComponent(MovingPlatformComponent)
