import type { Annotation, GarmentDocument } from './document'
import { annotationLength } from './annotation'
import type { GarmentMesh } from './compile'

/** 一段连续的三角面分组，对应 three 的 geometry group 与一个材质。 */
export interface PieceGroup {
  readonly pieceId: string
  /** 在索引数组中的起始位置。 */
  readonly start: number
  /** 该组占用的索引数量（三角形数 × 3）。 */
  readonly count: number
}

/** 按版片把三角面切成连续分组；分色与高亮都以此为准。 */
export function buildPieceGroups(mesh: GarmentMesh): PieceGroup[] {
  // 累积阶段需要可写的 count，对外返回只读的 PieceGroup
  const groups: Array<{ pieceId: string; start: number; count: number }> = []

  for (let triangle = 0; triangle < mesh.pieceIds.length; triangle += 1) {
    const pieceId = mesh.pieceIds[triangle]
    const last = groups[groups.length - 1]
    if (last && last.pieceId === pieceId) {
      last.count += 3
    } else {
      groups.push({ pieceId, start: triangle * 3, count: 3 })
    }
  }

  return groups
}

/** 3D 点选溯源：三角面索引反查所属版片。 */
export function pieceAtTriangle(mesh: GarmentMesh, triangleIndex: number): string | null {
  return mesh.pieceIds[triangleIndex] ?? null
}

export interface GarmentMeasurements {
  /** 衣长：body 片的垂直跨度。 */
  readonly length: number
  /** 胸围：胸线处截面的凸包周长。 */
  readonly bust: number
  /** 袖长：sleeve 片的最长轴跨度。 */
  readonly sleeve: number
  /** 摆围：下摆处截面的凸包周长。 */
  readonly hem: number
}

/** 从编译网格实测成衣尺寸，单位与版片坐标一致（毫米）。 */
export function measureGarment(
  mesh: GarmentMesh,
  document: GarmentDocument,
): GarmentMeasurements {
  const slotOf = new Map(document.pieces.map((piece) => [piece.id, piece.slot]))
  const groups = buildPieceGroups(mesh)
  // 衣身与裙片共同决定衣长与摆围；袖片单独测袖长
  const body = groups.filter((group) => {
    const slot = slotOf.get(group.pieceId)
    return slot === 'body' || slot === 'skirt'
  })
  const sleeves = groups.filter((group) => slotOf.get(group.pieceId) === 'sleeve')

  if (body.length === 0) {
    return { length: 0, bust: 0, sleeve: sleeveLength(mesh, sleeves), hem: 0 }
  }

  const bounds = groupBounds(mesh, body)
  const length = bounds.maxY - bounds.minY

  return {
    length,
    bust: sectionPerimeter(mesh, body, bounds.minY + length * BUST_HEIGHT_RATIO),
    sleeve: sleeveLength(mesh, sleeves),
    hem: sectionPerimeter(mesh, body, bounds.minY + length * HEM_HEIGHT_RATIO),
  }
}

/** 胸线相对衣长的位置（自下摆起算），用于截面测量。 */
const BUST_HEIGHT_RATIO = 0.7
/** 摆围截面相对衣长的位置；略高于下摆避免与底边重合。 */
const HEM_HEIGHT_RATIO = 0.02

export interface MeasurementComparison {
  readonly label: string
  readonly measured: number
  readonly annotated: number
  readonly delta: number
}

/** 实测尺寸字段对应的中文标注名；编辑器的提示与对比都以此为准。 */
export const MEASUREMENT_LABELS: Record<keyof GarmentMeasurements, string> = {
  length: '衣长',
  bust: '胸围',
  sleeve: '袖长',
  hem: '摆围',
}

/** 把实测尺寸与标注值逐项对比；不认识的标注跳过。 */
export function compareMeasurements(
  measurements: GarmentMeasurements,
  annotations: readonly Annotation[],
): MeasurementComparison[] {
  const entries = Object.entries(MEASUREMENT_LABELS) as Array<
    [keyof GarmentMeasurements, string]
  >

  return annotations.flatMap((annotation) => {
    const label = annotation.label.trim()
    const key = entries.find(([, name]) => name === label)?.[0]
    if (!key) return []

    const annotated = annotationLength(annotation.from, annotation.to)
    const measured = measurements[key]
    return [{ label, measured, annotated, delta: measured - annotated }]
  })
}

function sleeveLength(mesh: GarmentMesh, sleeves: readonly PieceGroup[]): number {
  if (sleeves.length === 0) return 0
  const bounds = groupBounds(mesh, sleeves)
  return Math.max(
    bounds.maxX - bounds.minX,
    bounds.maxY - bounds.minY,
    bounds.maxZ - bounds.minZ,
  )
}

interface Bounds {
  minX: number
  maxX: number
  minY: number
  maxY: number
  minZ: number
  maxZ: number
}

function groupBounds(mesh: GarmentMesh, groups: readonly PieceGroup[]): Bounds {
  const bounds: Bounds = {
    minX: Number.POSITIVE_INFINITY,
    maxX: Number.NEGATIVE_INFINITY,
    minY: Number.POSITIVE_INFINITY,
    maxY: Number.NEGATIVE_INFINITY,
    minZ: Number.POSITIVE_INFINITY,
    maxZ: Number.NEGATIVE_INFINITY,
  }

  forEachVertex(mesh, groups, (x, y, z) => {
    bounds.minX = Math.min(bounds.minX, x)
    bounds.maxX = Math.max(bounds.maxX, x)
    bounds.minY = Math.min(bounds.minY, y)
    bounds.maxY = Math.max(bounds.maxY, y)
    bounds.minZ = Math.min(bounds.minZ, z)
    bounds.maxZ = Math.max(bounds.maxZ, z)
  })

  return bounds
}

/** 用水平面切这些分组，返回截面凸包的周长。 */
function sectionPerimeter(
  mesh: GarmentMesh,
  groups: readonly PieceGroup[],
  planeY: number,
): number {
  const points: Array<[number, number]> = []
  const epsilon = 1e-6

  for (const group of groups) {
    for (let index = group.start; index < group.start + group.count; index += 3) {
      const [a, b, c] = [mesh.indices[index], mesh.indices[index + 1], mesh.indices[index + 2]]
      for (const [from, to] of [
        [a, b],
        [b, c],
        [c, a],
      ]) {
        const y1 = mesh.positions[from * 3 + 1]
        const y2 = mesh.positions[to * 3 + 1]
        const d1 = y1 - planeY
        const d2 = y2 - planeY
        if (Math.abs(d1) <= epsilon) {
          points.push([mesh.positions[from * 3], mesh.positions[from * 3 + 2]])
        }
        if (d1 * d2 < 0) {
          const t = d1 / (d1 - d2)
          points.push([
            mesh.positions[from * 3] + (mesh.positions[to * 3] - mesh.positions[from * 3]) * t,
            mesh.positions[from * 3 + 2] +
              (mesh.positions[to * 3 + 2] - mesh.positions[from * 3 + 2]) * t,
          ])
        }
      }
    }
  }

  return hullPerimeter(points)
}

/** 单调链凸包；点数不足 3 时按退化线段计周长。 */
function hullPerimeter(points: ReadonlyArray<readonly [number, number]>): number {
  const unique = [...new Map(points.map((point) => [`${point[0]},${point[1]}`, point])).values()]
  if (unique.length < 2) return 0

  unique.sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const cross = (o: readonly [number, number], a: readonly [number, number], b: readonly [number, number]) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])

  const lower: Array<readonly [number, number]> = []
  for (const point of unique) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], point) <= 0) {
      lower.pop()
    }
    lower.push(point)
  }

  const upper: Array<readonly [number, number]> = []
  for (let index = unique.length - 1; index >= 0; index -= 1) {
    const point = unique[index]
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], point) <= 0) {
      upper.pop()
    }
    upper.push(point)
  }

  const hull = [...lower.slice(0, -1), ...upper.slice(0, -1)]
  if (hull.length < 3) {
    return 2 * Math.hypot(hull[0][0] - hull[1][0], hull[0][1] - hull[1][1])
  }

  let perimeter = 0
  for (let index = 0; index < hull.length; index += 1) {
    const from = hull[index]
    const to = hull[(index + 1) % hull.length]
    perimeter += Math.hypot(to[0] - from[0], to[1] - from[1])
  }
  return perimeter
}

function forEachVertex(
  mesh: GarmentMesh,
  groups: readonly PieceGroup[],
  visit: (x: number, y: number, z: number) => void,
): void {
  const seen = new Set<number>()
  for (const group of groups) {
    for (let index = group.start; index < group.start + group.count; index += 1) {
      const vertex = mesh.indices[index]
      if (seen.has(vertex)) continue
      seen.add(vertex)
      visit(
        mesh.positions[vertex * 3],
        mesh.positions[vertex * 3 + 1],
        mesh.positions[vertex * 3 + 2],
      )
    }
  }
}
