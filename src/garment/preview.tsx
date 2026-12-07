import { OrbitControls } from '@react-three/drei'
import { useEffect, useMemo } from 'react'
import { BufferGeometry, DoubleSide, Float32BufferAttribute, Vector3 } from 'three'
import { compileGarment } from './compile'
import type { GarmentDocument } from './document'

export type PreviewMode = 'solid' | 'wireframe' | 'seams'

export interface GarmentPreviewProps {
  document: GarmentDocument
  mode?: PreviewMode
  /** 版片单位是毫米，默认缩放到视口尺度。 */
  scale?: number
  position?: readonly [number, number, number]
}

/** 把版片文档编译成双面网格并挂到当前场景，同时提供最小光照、缝合边线与相机控制。 */
export function GarmentPreview({
  document,
  mode = 'solid',
  scale = 0.01,
  position = [0, 0, 0],
}: GarmentPreviewProps) {
  const compiled = useMemo(() => compileGarment(document), [document])

  const geometry = useMemo(() => {
    const result = new BufferGeometry()
    result.setAttribute('position', new Float32BufferAttribute(compiled.positions, 3))
    result.setAttribute('normal', new Float32BufferAttribute(compiled.normals, 3))
    result.setIndex(compiled.indices)
    result.computeBoundingSphere()
    return result
  }, [compiled])

  const seamGeometry = useMemo(() => buildSeamGeometry(compiled), [compiled])
  const center = useMemo(
    () => geometry.boundingSphere?.center.clone() ?? new Vector3(),
    [geometry],
  )

  useEffect(
    () => () => {
      geometry.dispose()
      seamGeometry?.dispose()
    },
    [geometry, seamGeometry],
  )

  const offset: [number, number, number] = [-center.x, -center.y, -center.z]

  return (
    <group position={position} scale={scale}>
      <ambientLight intensity={0.7} />
      <directionalLight position={[2, 3, 4]} intensity={2} />
      <mesh geometry={geometry} position={offset}>
        <meshStandardMaterial
          color="#7dd3fc"
          roughness={0.75}
          metalness={0.05}
          side={DoubleSide}
          wireframe={mode === 'wireframe'}
        />
      </mesh>
      {mode === 'seams' && seamGeometry && (
        <lineSegments geometry={seamGeometry} position={offset}>
          <lineBasicMaterial color="#f97316" />
        </lineSegments>
      )}
      <OrbitControls enablePan enableRotate enableZoom />
    </group>
  )
}

function buildSeamGeometry(mesh: ReturnType<typeof compileGarment>): BufferGeometry | null {
  const points: number[] = []
  for (const seam of mesh.seams) {
    for (let i = 0; i < seam.a.length - 1; i += 1) {
      for (const index of [seam.a[i], seam.a[i + 1]]) {
        points.push(
          mesh.positions[index * 3],
          mesh.positions[index * 3 + 1],
          mesh.positions[index * 3 + 2],
        )
      }
    }
  }
  if (points.length === 0) return null

  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(points, 3))
  return geometry
}
