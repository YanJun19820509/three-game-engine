import { ShapeUtils, Vector2 } from 'three'
import { createBodyProxy } from './body'
import type {
  Dart,
  GarmentDocument,
  Outline,
  OutlineSegment,
  PatternPiece,
  Vec2,
} from './document'
import { mapPieceToSlot, createSlotFrame, type MappedVertex } from './mapping'
import { applySeams, type CompiledSeam, type PieceVertexRange } from './seams'

/** 曲线与圆弧的采样段数；固定值保证编译结果确定。 */
const CURVE_STEPS = 12

/** 编译结果：可直接喂给 three 的 BufferGeometry。 */
export interface GarmentMesh {
  positions: number[]
  indices: number[]
  normals: number[]
  /** 每个三角面所属的版片 ID。 */
  pieceIds: string[]
  /** 每个顶点的 2D 版片坐标，与 positions 一一对应。 */
  coordinates: number[]
  /** 编译后的缝合关系，用于渲染缝合边线。 */
  seams: CompiledSeam[]
}

export interface CompileOptions {
  /** 只输出平面几何，不做槽位贴附（用于几何校验）。 */
  flat?: boolean
}

/** 单片编译块：只依赖该版片自身，供整体编译与增量编译共用。 */
export interface PieceBlock {
  readonly piece: PatternPiece
  readonly positions: number[]
  readonly normals: number[]
  readonly coordinates: number[]
  /** 块内局部索引，相对本块 0 号顶点。 */
  readonly indices: number[]
  /** 绕序归一后参与三角化的轮廓顶点数。 */
  readonly contourLength: number
  readonly indexMap: readonly number[]
}

/** 把版片文档编译成三角网格。纯函数，不依赖 WebGL 与 DOM。 */
export function compileGarment(
  document: GarmentDocument,
  options: CompileOptions = {},
): GarmentMesh {
  const proxy = createBodyProxy(document.body)
  const blocks = document.pieces.map((piece) => compilePieceBlock(piece, proxy, options))
  return assembleGarment(blocks, document)
}

/** 三角化单个版片；改动其他版片不会影响本块。 */
export function compilePieceBlock(
  piece: PatternPiece,
  proxy: ReturnType<typeof createBodyProxy>,
  options: CompileOptions = {},
): PieceBlock {
  const sampled = sampleOutline(piece.outline)
  const contour = normalizeWinding(sampled)
  const reversed = contour !== sampled
  const holes = [
    ...(piece.holes ?? []).map((hole) => sampleOutline(hole)),
    ...(piece.darts ?? []).map(dartToHole),
  ]

  const allowance = piece.seamAllowance
  const visibleContour =
    allowance && allowance.visible && allowance.width > 0
      ? offsetPolygon(contour, allowance.width)
      : contour

  const frame = createSlotFrame(visibleContour)
  const toMapped = (points: readonly Vec2[]): MappedVertex[] =>
    options.flat === true
      ? points.map(([x, y]) => ({ position: [x, y, 0], normal: [0, 0, 1] }))
      : mapPieceToSlot(points, piece.slot, proxy, frame, piece.placement?.rotate ?? 0)

  const outer = toMapped(visibleContour)
  const holeVertices = holes.map(toMapped)
  const layers: MappedVertex[][] = [outer, ...holeVertices]
  const sourcePoints: Vec2[][] = [visibleContour, ...holes]

  const positions: number[] = []
  const normals: number[] = []
  const coordinates: number[] = []
  layers.forEach((vertices, layerIndex) => {
    vertices.forEach(({ position: [x, y, z], normal: [nx, ny, nz] }, index) => {
      positions.push(x, y, z)
      normals.push(nx, ny, nz)
      coordinates.push(sourcePoints[layerIndex][index][0], sourcePoints[layerIndex][index][1])
    })
  })

  const indices: number[] = []
  const contourVectors = visibleContour.map(([x, y]) => new Vector2(x, y))
  const holeVectors = holes.map((hole) => hole.map(([x, y]) => new Vector2(x, y)))
  for (const face of ShapeUtils.triangulateShape(contourVectors, holeVectors)) {
    // 贴附到曲面后外侧法线与平面绕序相反，翻一次绕序让面朝向与顶点法线一致
    const [a, b, c] = face
    if (options.flat === true) {
      indices.push(a, b, c)
    } else {
      indices.push(c, b, a)
    }
  }

  const indexMap = sampled.map((_, index) => (reversed ? sampled.length - 1 - index : index))
  return {
    piece,
    positions,
    normals,
    coordinates,
    indices,
    contourLength: visibleContour.length,
    indexMap,
  }
}

/** 按文档顺序把单片编译块拼成完整网格，并统一执行缝合松弛。 */
export function assembleGarment(
  blocks: readonly PieceBlock[],
  document: GarmentDocument,
): GarmentMesh {
  const positions: number[] = []
  const indices: number[] = []
  const normals: number[] = []
  const pieceIds: string[] = []
  const coordinates: number[] = []
  const ranges = new Map<string, PieceVertexRange>()

  for (const block of blocks) {
    const base = positions.length / 3
    ranges.set(block.piece.id, {
      base,
      contourLength: block.contourLength,
      indexMap: block.indexMap,
    })
    positions.push(...block.positions)
    normals.push(...block.normals)
    coordinates.push(...block.coordinates)
    for (let face = 0; face < block.indices.length; face += 3) {
      indices.push(
        block.indices[face] + base,
        block.indices[face + 1] + base,
        block.indices[face + 2] + base,
      )
      pieceIds.push(block.piece.id)
    }
  }

  const seams = applySeams(positions, coordinates, document.seams ?? [], ranges)
  return { positions, indices, normals, pieceIds, coordinates, seams }
}

/** 版片的缝份轮廓（按宽度向外偏移），供 2D 画布显示。 */
export function seamAllowanceOutline(outline: Outline, width: number): Vec2[] {
  return offsetPolygon(normalizeWinding(sampleOutline(outline)), width)
}

/** 单段轮廓采样后的顶点数：直线一段两点间只有终点，曲线按固定步数细分。 */
export function segmentSampleCount(segment: OutlineSegment): number {
  return segment.type === 'line' ? 1 : CURVE_STEPS
}

export function sampleOutline(outline: Outline): Vec2[] {
  const points: Vec2[] = [outline.start]
  let current = outline.start

  for (const segment of outline.segments) {
    if (segment.type === 'line') {
      points.push(segment.to)
    } else if (segment.type === 'quadratic') {
      for (let step = 1; step <= CURVE_STEPS; step += 1) {
        points.push(quadraticPoint(current, segment.control, segment.to, step / CURVE_STEPS))
      }
    } else {
      points.push(...arcPoints(current, segment.center, segment.to, segment.clockwise ?? false))
    }
    current = segment.to
  }

  const first = points[0]
  const last = points[points.length - 1]
  if (points.length > 1 && first[0] === last[0] && first[1] === last[1]) points.pop()
  return points
}

function quadraticPoint(from: Vec2, control: Vec2, to: Vec2, t: number): Vec2 {
  const inv = 1 - t
  return [
    inv * inv * from[0] + 2 * inv * t * control[0] + t * t * to[0],
    inv * inv * from[1] + 2 * inv * t * control[1] + t * t * to[1],
  ]
}

function arcPoints(from: Vec2, center: Vec2, to: Vec2, clockwise: boolean): Vec2[] {
  const radius = Math.hypot(from[0] - center[0], from[1] - center[1])
  const startAngle = Math.atan2(from[1] - center[1], from[0] - center[0])
  const endAngle = Math.atan2(to[1] - center[1], to[0] - center[0])

  let delta = endAngle - startAngle
  if (clockwise) {
    while (delta >= 0) delta -= Math.PI * 2
  } else {
    while (delta <= 0) delta += Math.PI * 2
  }

  const points: Vec2[] = []
  for (let step = 1; step < CURVE_STEPS; step += 1) {
    const angle = startAngle + delta * (step / CURVE_STEPS)
    points.push([center[0] + Math.cos(angle) * radius, center[1] + Math.sin(angle) * radius])
  }
  points.push(to)
  return points
}

function dartToHole(dart: Dart): Vec2[] {
  return [dart.left, dart.right, dart.apex]
}

/** 统一成逆时针，保证三角面绕序与曲面法线方向一致。 */
function normalizeWinding(points: Vec2[]): Vec2[] {
  return signedArea(points) < 0 ? [...points].reverse() : points
}

export function signedArea(points: readonly Vec2[]): number {
  let sum = 0
  for (let i = 0; i < points.length; i += 1) {
    const [x1, y1] = points[i]
    const [x2, y2] = points[(i + 1) % points.length]
    sum += x1 * y2 - x2 * y1
  }
  return sum / 2
}

/** 按斜接（miter）把逆时针轮廓向外偏移，得到缝份轮廓。 */
function offsetPolygon(points: readonly Vec2[], width: number): Vec2[] {
  const count = points.length
  const result: Vec2[] = []

  for (let i = 0; i < count; i += 1) {
    const previous = points[(i - 1 + count) % count]
    const current = points[i]
    const next = points[(i + 1) % count]

    const previousDirection = normalize([current[0] - previous[0], current[1] - previous[1]])
    const nextDirection = normalize([next[0] - current[0], next[1] - current[1]])

    // 逆时针轮廓的外法线在右手侧
    const p1: Vec2 = [
      current[0] + previousDirection[1] * width,
      current[1] - previousDirection[0] * width,
    ]
    const p2: Vec2 = [current[0] + nextDirection[1] * width, current[1] - nextDirection[0] * width]

    const determinant =
      previousDirection[0] * nextDirection[1] - previousDirection[1] * nextDirection[0]
    if (Math.abs(determinant) < 1e-9) {
      result.push([(p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2])
      continue
    }

    const t =
      ((p2[0] - p1[0]) * nextDirection[1] - (p2[1] - p1[1]) * nextDirection[0]) / determinant
    result.push([p1[0] + previousDirection[0] * t, p1[1] + previousDirection[1] * t])
  }

  return result
}

function normalize(vector: Vec2): Vec2 {
  const length = Math.hypot(vector[0], vector[1])
  if (length === 0) return [0, 0]
  return [vector[0] / length, vector[1] / length]
}
