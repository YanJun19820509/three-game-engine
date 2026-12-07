import { sampleOutline, segmentSampleCount } from './compile'
import type {
  DocumentEditResult,
  GarmentDocument,
  Outline,
  PatternPiece,
  Seam,
  SeamEdge,
  Vec2,
} from './document'
import { nearestOutlineHit } from './editor'

/** 新建缝合关系的默认长度容差，单位毫米。 */
export const DEFAULT_SEAM_TOLERANCE = 10

/** 轮廓的一条边：一个轮廓段对应一条可缝合的边。 */
export interface OutlineEdge {
  readonly index: number
  readonly startVertex: number
  readonly endVertex: number
  readonly from: Vec2
  readonly to: Vec2
}

/** 把闭合轮廓拆成可缝合的边；曲线段按采样步数占多个顶点。 */
export function outlineEdges(outline: Outline): OutlineEdge[] {
  const total = sampleOutline(outline).length
  const edges: OutlineEdge[] = []
  let vertex = 0

  outline.segments.forEach((segment, index) => {
    const span = segmentSampleCount(segment)
    edges.push({
      index,
      startVertex: vertex,
      endVertex: (vertex + span) % total,
      from: index === 0 ? outline.start : outline.segments[index - 1].to,
      to: segment.to,
    })
    vertex += span
  })

  return edges
}

/** 点选命中的版片边。 */
export interface PieceEdgeHit {
  readonly pieceId: string
  readonly edgeIndex: number
  readonly distance: number
  readonly edge: OutlineEdge
}

/** 在所有版片的轮廓边里找离目标点最近的一条。 */
export function nearestPieceEdge(
  pieces: readonly PatternPiece[],
  point: Vec2,
): PieceEdgeHit | null {
  let best: PieceEdgeHit | null = null

  for (const piece of pieces) {
    const hit = nearestOutlineHit(piece.outline, point)
    if (best && hit.distance >= best.distance) continue

    const edges = outlineEdges(piece.outline)
    const total = sampleOutline(piece.outline).length
    const edge = edges.find((item) => edgeContainsVertex(item, hit.vertexIndex, total)) ?? edges[0]
    best = { pieceId: piece.id, edgeIndex: edge.index, distance: hit.distance, edge }
  }

  return best
}

function edgeContainsVertex(edge: OutlineEdge, vertex: number, total: number): boolean {
  const span = ((edge.endVertex - edge.startVertex + total) % total) || total
  return ((vertex - edge.startVertex + total) % total) < span
}

/** 建立缝合关系的结果：成功时给出新文档、缝合关系与是否自动翻转方向。 */
export type AddSeamResult =
  | {
      readonly ok: true
      readonly document: GarmentDocument
      readonly seam: Seam
      readonly flipped: boolean
    }
  | { readonly ok: false; readonly error: string }

/** 把两条边配对成缝合关系，自动判定方向并给出冲突提示。 */
export function addSeam(
  document: GarmentDocument,
  a: SeamEdge,
  b: SeamEdge,
  tolerance = DEFAULT_SEAM_TOLERANCE,
): AddSeamResult {
  if (sameRange(a, b)) return { ok: false, error: '不能把同一条边缝到自己' }

  const pieceA = findPiece(document, a.pieceId)
  const pieceB = findPiece(document, b.pieceId)
  if (!pieceA) return { ok: false, error: `缝合引用了不存在的版片：${a.pieceId}` }
  if (!pieceB) return { ok: false, error: `缝合引用了不存在的版片：${b.pieceId}` }

  const edgeA = findEdge(pieceA, a)
  const edgeB = findEdge(pieceB, b)
  if (!edgeA) return { ok: false, error: `缝合边不存在：${pieceA.name} 的第 ${a.startVertex} 个顶点` }
  if (!edgeB) return { ok: false, error: `缝合边不存在：${pieceB.name} 的第 ${b.startVertex} 个顶点` }

  const seams = document.seams ?? []
  if (seams.some((seam) => sameRange(seam.a, a) || sameRange(seam.b, a))) {
    return { ok: false, error: `边已被占用：${pieceA.name} 的这条边已经建立缝合关系` }
  }
  if (seams.some((seam) => sameRange(seam.a, b) || sameRange(seam.b, b))) {
    return { ok: false, error: `边已被占用：${pieceB.name} 的这条边已经建立缝合关系` }
  }

  const totalA = sampleOutline(pieceA.outline).length
  const totalB = sampleOutline(pieceB.outline).length
  if (edgeSpan(a, totalA) !== edgeSpan(b, totalB)) {
    return { ok: false, error: '两侧采样点数不一致：起止点可能反了或选错边' }
  }

  const difference = Math.abs(
    edgeLength(pieceA.outline, a) - edgeLength(pieceB.outline, b),
  )
  if (difference > tolerance) {
    return {
      ok: false,
      error: `两侧长度差 ${difference.toFixed(2)}mm 超出容差 ${tolerance}mm`,
    }
  }

  const flipped =
    endpointDistance(edgeA, edgeB, true) > endpointDistance(edgeA, edgeB, false)
  const seam: Seam = {
    id: nextSeamId(seams),
    a,
    b,
    ...(flipped ? { reversed: true } : {}),
    tolerance,
  }

  return { ok: true, document: { ...document, seams: [...seams, seam] }, seam, flipped }
}

/** 按 id 删除缝合关系。 */
export function removeSeam(document: GarmentDocument, id: string): DocumentEditResult {
  const seams = document.seams ?? []
  if (!seams.some((seam) => seam.id === id)) {
    return { ok: false, error: '缝合关系不存在' }
  }
  return { ok: true, document: { ...document, seams: seams.filter((seam) => seam.id !== id) } }
}

/** 未配对的边：还没被任何缝合关系引用的轮廓段。 */
export interface UnpairedEdge {
  readonly pieceId: string
  readonly pieceName: string
  readonly edge: OutlineEdge
}

/** 列出所有尚未配对的边，供编辑器提示整衣还差哪些缝合。 */
export function unpairedEdges(document: GarmentDocument): UnpairedEdge[] {
  const used = new Set<string>()
  for (const seam of document.seams ?? []) {
    used.add(rangeKey(seam.a))
    used.add(rangeKey(seam.b))
  }

  return document.pieces.flatMap((piece) =>
    outlineEdges(piece.outline)
      .filter(
        (edge) =>
          !used.has(
            rangeKey({
              pieceId: piece.id,
              startVertex: edge.startVertex,
              endVertex: edge.endVertex,
            }),
          ),
      )
      .map((edge) => ({ pieceId: piece.id, pieceName: piece.name, edge })),
  )
}

function findPiece(document: GarmentDocument, id: string): PatternPiece | undefined {
  return document.pieces.find((piece) => piece.id === id)
}

function findEdge(piece: PatternPiece, edge: SeamEdge): OutlineEdge | undefined {
  return outlineEdges(piece.outline).find(
    (item) => item.startVertex === edge.startVertex && item.endVertex === edge.endVertex,
  )
}

/** 缝合边覆盖的顶点数（首尾含端点）；起点终点重合表示绕整圈。 */
function edgeSpan(edge: SeamEdge, total: number): number {
  const delta = (edge.endVertex - edge.startVertex + total) % total
  return delta === 0 ? total : delta + 1
}

/** 取出一条边的采样点，按缝合方向排列。 */
export function edgePoints(outline: Outline, edge: SeamEdge): Vec2[] {
  const contour = sampleOutline(outline)
  const span = edgeSpan(edge, contour.length)
  const points: Vec2[] = []
  for (let offset = 0; offset < span; offset += 1) {
    points.push(contour[(edge.startVertex + offset) % contour.length])
  }
  return points
}

/** 按采样轮廓计算缝合边的 2D 长度。 */
function edgeLength(outline: Outline, edge: SeamEdge): number {
  const points = edgePoints(outline, edge)
  let length = 0
  for (let index = 0; index < points.length - 1; index += 1) {
    length += distance(points[index], points[index + 1])
  }
  return length
}

/** 端点配对距离：straight 判断同向，否则判断反向。 */
function endpointDistance(a: OutlineEdge, b: OutlineEdge, straight: boolean): number {
  const first = straight ? b.from : b.to
  const second = straight ? b.to : b.from
  return distance(a.from, first) + distance(a.to, second)
}

function sameRange(a: SeamEdge, b: SeamEdge): boolean {
  return (
    a.pieceId === b.pieceId &&
    a.startVertex === b.startVertex &&
    a.endVertex === b.endVertex
  )
}

function rangeKey(edge: SeamEdge): string {
  return `${edge.pieceId}:${edge.startVertex}:${edge.endVertex}`
}

function nextSeamId(seams: readonly Seam[]): string {
  const taken = new Set(seams.map((seam) => seam.id))
  let index = seams.length + 1
  while (taken.has(`seam-${index}`)) index += 1
  return `seam-${index}`
}

function distance(a: Vec2, b: Vec2): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1])
}
