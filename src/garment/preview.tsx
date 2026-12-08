import { OrbitControls } from '@react-three/drei'
import { useEffect, useMemo, useRef } from 'react'
import {
  BufferGeometry,
  DoubleSide,
  Float32BufferAttribute,
  MeshStandardMaterial,
  Vector3,
} from 'three'
import { compileGarment } from './compile'
import type { GarmentDocument } from './document'
import {
  budgetWarnings,
  compileIncremental,
  type CompileCache,
  type CompileStats,
} from './incremental'
import {
  buildPieceGroups,
  compareMeasurements,
  measureGarment,
  pieceAtTriangle,
  type GarmentMeasurements,
  type MeasurementComparison,
} from './inspect'

export type PreviewMode = 'solid' | 'wireframe' | 'seams'

/** 分色用的固定色板，按版片顺序循环取色。 */
const PIECE_COLORS = ['#7dd3fc', '#a7f3d0', '#fbcfe8', '#fde68a', '#c4b5fd', '#99f6e4']

export interface GarmentPreviewProps {
  document: GarmentDocument
  mode?: PreviewMode
  /** 版片单位是毫米，默认缩放到视口尺度。 */
  scale?: number
  position?: readonly [number, number, number]
  /** 当前选中的版片 ID，用于 2D → 3D 高亮。 */
  selectedPieceId?: string | null
  /** 3D 点选面片时回传所属版片 ID，用于 3D → 2D 同步。 */
  onSelectPiece?: (pieceId: string) => void
  /** 超出规模或耗时预算时的告警文案，供外层展示。 */
  onWarnings?: (warnings: string[]) => void
  /** 实测尺寸与标注对比，供外层展示。 */
  onInspect?: (result: {
    measurements: GarmentMeasurements
    comparisons: MeasurementComparison[]
  }) => void
}

/** 把版片文档增量编译成双面网格并挂到当前场景，同时提供最小光照、缝合边线与相机控制。 */
export function GarmentPreview({
  document,
  mode = 'solid',
  scale = 0.01,
  position = [0, 0, 0],
  selectedPieceId = null,
  onSelectPiece,
  onWarnings,
  onInspect,
}: GarmentPreviewProps) {
  const cacheRef = useRef<CompileCache | null>(null)

  // 只重建改动过的版片，其余编译块直接复用；计时用于预算告警
  const compiledResult = useMemo(() => {
    const started = performance.now()
    const result = compileIncremental(document, cacheRef.current)

    const stats: CompileStats = {
      pieceCount: document.pieces.length,
      triangleCount: result.mesh.indices.length / 3,
      rebuiltPieces: result.rebuilt.length,
      elapsedMs: performance.now() - started,
    }
    return { compiled: result.mesh, cache: result.cache, warnings: budgetWarnings(stats) }
  }, [document])

  // 缓存在提交阶段回写，避免渲染期副作用（StrictMode 下双调用也不会污染）
  useEffect(() => {
    cacheRef.current = compiledResult.cache
  }, [compiledResult])

  const { compiled, warnings } = compiledResult

  useEffect(() => {
    onWarnings?.(warnings)
  }, [onWarnings, warnings])

  const groups = useMemo(() => buildPieceGroups(compiled), [compiled])

  const geometry = useMemo(() => {
    const result = new BufferGeometry()
    result.setAttribute('position', new Float32BufferAttribute(compiled.positions, 3))
    result.setAttribute('normal', new Float32BufferAttribute(compiled.normals, 3))
    result.setIndex(compiled.indices)
    // 每个版片一个 group + 一个材质，分色与高亮都靠版片 ID 溯源
    groups.forEach((group, index) => result.addGroup(group.start, group.count, index))
    result.computeBoundingSphere()
    return result
  }, [compiled, groups])

  const materials = useMemo(
    () =>
      groups.map((group, index) => {
        const selected = group.pieceId === selectedPieceId
        return new MeshStandardMaterial({
          color: selected ? '#fbbf24' : PIECE_COLORS[index % PIECE_COLORS.length],
          emissive: selected ? '#f59e0b' : '#000000',
          emissiveIntensity: selected ? 0.45 : 0,
          roughness: 0.75,
          metalness: 0.05,
          side: DoubleSide,
          wireframe: mode === 'wireframe',
        })
      }),
    [groups, selectedPieceId, mode],
  )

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

  useEffect(() => () => materials.forEach((material) => material.dispose()), [materials])

  // 实测尺寸与标注对比：只依赖编译结果与文档
  const inspected = useMemo(() => {
    const measurements = measureGarment(compiled, document)
    return {
      measurements,
      comparisons: compareMeasurements(measurements, document.annotations ?? []),
    }
  }, [compiled, document])

  useEffect(() => {
    onInspect?.(inspected)
  }, [onInspect, inspected])

  const offset: [number, number, number] = [-center.x, -center.y, -center.z]

  return (
    <group position={position} scale={scale}>
      <ambientLight intensity={0.7} />
      <directionalLight position={[2, 3, 4]} intensity={2} />
      <mesh
        geometry={geometry}
        material={groups.length > 0 ? materials : undefined}
        position={offset}
        onClick={(event) => {
          event.stopPropagation()
          if (event.faceIndex == null) return
          const pieceId = pieceAtTriangle(compiled, event.faceIndex)
          if (pieceId) onSelectPiece?.(pieceId)
        }}
      >
        {groups.length === 0 && (
          <meshStandardMaterial
            color="#7dd3fc"
            roughness={0.75}
            metalness={0.05}
            side={DoubleSide}
            wireframe={mode === 'wireframe'}
          />
        )}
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
