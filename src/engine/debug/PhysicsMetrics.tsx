import { useFrame } from '@react-three/fiber'
import type { Engine } from '../Engine'
import { usePhysics } from '../physics/PhysicsProvider'

/**
 * 物理刚体数采样（#12）：只有画布内才能拿到物理上下文，
 * 这里把数值写进引擎指标，DOM 调试面板再低频读取。
 */
export function PhysicsMetrics({ engine }: { engine: Engine }) {
  const { api } = usePhysics()
  useFrame(() => {
    engine.metrics.bodyCount = api?.world.bodies.activeBodyCount ?? 0
  })
  return null
}
