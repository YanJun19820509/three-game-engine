import { useFrame, useThree } from '@react-three/fiber'
import { useRef } from 'react'
import { Vector3, type Mesh } from 'three'
import { useEngine, usePhysicsQueries } from '../../engine'

const PROBE_INTERVAL = 0.1

/**
 * 查询 API 的可视化验证：从相机中心发射射线，
 * 命中处显示一个红色小球（物理查询与场景同步的直观证据）。
 */
export function RaycastProbe() {
  const engine = useEngine()
  const queries = usePhysicsQueries()
  const { camera } = useThree()
  const marker = useRef<Mesh>(null)
  const origin = useRef(new Vector3())
  const direction = useRef(new Vector3())
  const nextProbeAt = useRef(0)

  useFrame(() => {
    const mesh = marker.current
    if (!mesh) return
    if (!queries) {
      mesh.visible = false
      return
    }
    if (engine.time.elapsed < nextProbeAt.current) return
    nextProbeAt.current = engine.time.elapsed + PROBE_INTERVAL

    camera.getWorldPosition(origin.current)
    camera.getWorldDirection(direction.current)

    const hit = queries.raycast(
      [origin.current.x, origin.current.y, origin.current.z],
      [direction.current.x, direction.current.y, direction.current.z],
      { maxDistance: 60, includeSensors: false },
    )

    if (!hit) {
      mesh.visible = false
      return
    }

    mesh.visible = true
    mesh.position.set(
      hit.point[0] - direction.current.x * 0.05,
      hit.point[1] - direction.current.y * 0.05,
      hit.point[2] - direction.current.z * 0.05,
    )
  })

  return (
    <mesh ref={marker} visible={false} frustumCulled={false}>
      <sphereGeometry args={[0.12, 16, 16]} />
      <meshBasicNodeMaterial color="#f43f5e" toneMapped={false} />
    </mesh>
  )
}
