import type { GarmentDocument, Outline, OutlineSegment, Vec2 } from './document'

/** 几何比较容差。 */
const EPSILON = 1e-9
/** 圆角默认吃掉的相邻边比例。 */
const CORNER_RATIO = 0.25

export type EditResult =
  | { readonly ok: true; readonly outline: Outline }
  | { readonly ok: false; readonly error: string }

function fail(error: string): EditResult {
  return { ok: false, error }
}

function succeed(outline: Outline): EditResult {
  return { ok: true, outline }
}

/** 轮廓的顶点序列：起点加各段终点，去掉最后一段回到起点的重复项。 */
export function outlineVertices(outline: Outline): Vec2[] {
  return [outline.start, ...outline.segments.map((segment) => segment.to)].slice(0, -1)
}

export interface ControlHandle {
  readonly segmentIndex: number
  readonly point: Vec2
}

/** 二次贝塞尔的控制点，作为独立可拖动手柄。 */
export function outlineControls(outline: Outline): ControlHandle[] {
  const handles: ControlHandle[] = []
  outline.segments.forEach((segment, segmentIndex) => {
    if (segment.type === 'quadratic') handles.push({ segmentIndex, point: segment.control })
  })
  return handles
}

/** 拖动顶点；拖动起点时同步闭合段终点。 */
export function moveVertex(outline: Outline, vertexIndex: number, to: Vec2): EditResult {
  const vertices = outlineVertices(outline)
  if (vertexIndex < 0 || vertexIndex >= vertices.length) return fail('轮廓点不存在')

  const segments = [...outline.segments]
  if (vertexIndex === 0) {
    const lastIndex = segments.length - 1
    segments[lastIndex] = { ...segments[lastIndex], to }
    return succeed({ start: to, segments })
  }

  segments[vertexIndex - 1] = { ...segments[vertexIndex - 1], to }
  return succeed({ start: outline.start, segments })
}

/** 拖动二次贝塞尔控制点。 */
export function moveControl(outline: Outline, segmentIndex: number, to: Vec2): EditResult {
  const segment = outline.segments[segmentIndex]
  if (!segment || segment.type !== 'quadratic') return fail('该段没有控制点')

  const segments = [...outline.segments]
  segments[segmentIndex] = { ...segment, control: to }
  return succeed({ ...outline, segments })
}

/** 在指定段的中点插入一个顶点，曲线用精确分割保持形状。 */
export function insertVertex(outline: Outline, segmentIndex: number): EditResult {
  const segment = outline.segments[segmentIndex]
  if (!segment) return fail('轮廓段不存在')

  const from = outlineVertices(outline)[segmentIndex]
  const split = splitSegment(segment, from)
  if (!split.ok) return fail(split.error)

  const segments = [...outline.segments]
  segments.splice(segmentIndex, 1, ...split.segments)
  return succeed({ start: outline.start, segments })
}

/** 删除顶点，相邻两段并成一条直线；轮廓至少保留三个点。 */
export function deleteVertex(outline: Outline, vertexIndex: number): EditResult {
  const vertices = outlineVertices(outline)
  if (vertexIndex < 0 || vertexIndex >= vertices.length) return fail('轮廓点不存在')
  if (vertices.length <= 3) return fail('轮廓至少需要三个点')

  const count = outline.segments.length
  if (vertexIndex === 0) {
    // 起点被删：把倒数第二个顶点提到起点，最后一段作为闭合边去掉
    return succeed({
      start: outline.segments[count - 2].to,
      segments: outline.segments.slice(0, count - 1),
    })
  }

  const segments = [...outline.segments]
  const removed = segments[vertexIndex]
  segments[vertexIndex - 1] = { type: 'line', to: removed.to }
  segments.splice(vertexIndex, 1)
  return succeed({ start: outline.start, segments })
}

/** 把尖角变成二次贝塞尔圆角；圆弧相邻的角暂不支持。 */
export function roundCorner(outline: Outline, vertexIndex: number): EditResult {
  const vertices = outlineVertices(outline)
  const count = vertices.length
  if (vertexIndex < 0 || vertexIndex >= count) return fail('轮廓点不存在')

  const prevIndex = (vertexIndex - 1 + count) % count
  const prev = outline.segments[prevIndex]
  const next = outline.segments[vertexIndex]
  if (!prev || !next) return fail('轮廓段不存在')
  if (prev.type === 'arc' || next.type === 'arc') return fail('圆弧相邻的角暂不支持圆角')

  const vertex = vertices[vertexIndex]
  const previous = vertices[prevIndex]
  const following = vertices[(vertexIndex + 1) % count]

  // 贝塞尔用控制点方向做切线，直线用邻点方向
  const inDirection = normalize(
    prev.type === 'quadratic' ? subtract(vertex, prev.control) : subtract(vertex, previous),
  )
  const outDirection = normalize(
    next.type === 'quadratic' ? subtract(next.control, vertex) : subtract(following, vertex),
  )
  const inLength = prev.type === 'quadratic' ? length(vertex, prev.control) : length(vertex, previous)
  const outLength =
    next.type === 'quadratic' ? length(next.control, vertex) : length(following, vertex)
  const cut = CORNER_RATIO * Math.min(inLength, outLength)
  if (!inDirection || !outDirection || cut < EPSILON) return fail('相邻边太短，无法圆角')

  const entry: Vec2 = [vertex[0] - inDirection[0] * cut, vertex[1] - inDirection[1] * cut]
  const exit: Vec2 = [vertex[0] + outDirection[0] * cut, vertex[1] + outDirection[1] * cut]

  const segments = [...outline.segments]
  segments[prevIndex] = { ...prev, to: entry }
  segments.splice(prevIndex + 1, 0, { type: 'quadratic', control: vertex, to: exit })

  // 起点处的圆角会把新起点推到出口点，保证最后一段仍然闭合
  return succeed({ start: vertexIndex === 0 ? exit : outline.start, segments })
}

/** 把二次贝塞尔圆角还原成尖角。 */
export function unroundCorner(outline: Outline, segmentIndex: number): EditResult {
  const segment = outline.segments[segmentIndex]
  if (!segment || segment.type !== 'quadratic') return fail('只有二次贝塞尔的圆角可以还原成尖角')

  const count = outline.segments.length
  const vertex = segment.control
  const prevIndex = (segmentIndex - 1 + count) % count

  const segments = [...outline.segments]
  segments[prevIndex] = { ...segments[prevIndex], to: vertex }
  segments.splice(segmentIndex, 1)

  // 圆角跨过起点时换起点，避免最后一段终点与起点脱节
  const wrapsStart = segmentIndex === 0 || segmentIndex === count - 1
  return succeed({ start: wrapsStart ? vertex : outline.start, segments })
}

/** 按指定轴镜像轮廓；未指定轴线位置时取包围盒中心。 */
export function mirrorOutline(
  outline: Outline,
  axis: 'horizontal' | 'vertical',
  position?: number,
): Outline {
  const points = outlineKeyPoints(outline)
  const line = position ?? axisCenter(points, axis)
  const reflect = (point: Vec2): Vec2 =>
    axis === 'vertical'
      ? [line * 2 - point[0], point[1]]
      : [point[0], line * 2 - point[1]]

  return {
    start: reflect(outline.start),
    segments: outline.segments.map((segment) => {
      if (segment.type === 'line') {
        return { type: 'line', to: reflect(segment.to) }
      }
      if (segment.type === 'quadratic') {
        return { type: 'quadratic', control: reflect(segment.control), to: reflect(segment.to) }
      }
      return {
        type: 'arc',
        center: reflect(segment.center),
        to: reflect(segment.to),
        // 镜像翻转走向，圆弧方向要跟着翻
        clockwise: !(segment.clockwise ?? false),
      }
    }),
  }
}

/** 用射线法判断点是否落在多边形内。 */
export function pointInPolygon(point: Vec2, polygon: readonly Vec2[]): boolean {
  let inside = false
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const [xi, yi] = polygon[i]
    const [xj, yj] = polygon[j]
    const crosses =
      yi > point[1] !== yj > point[1] &&
      point[0] < ((xj - xi) * (point[1] - yi)) / (yj - yi) + xi
    if (crosses) inside = !inside
  }
  return inside
}

/** 替换指定版片的轮廓，其余版片保持同一引用。 */
export function replacePieceOutline(
  document: GarmentDocument,
  pieceId: string,
  outline: Outline,
): GarmentDocument {
  return {
    ...document,
    pieces: document.pieces.map((piece) =>
      piece.id === pieceId ? { ...piece, outline } : piece,
    ),
  }
}

type SplitResult =
  | { readonly ok: true; readonly segments: readonly [OutlineSegment, OutlineSegment] }
  | { readonly ok: false; readonly error: string }

function splitSegment(segment: OutlineSegment, from: Vec2): SplitResult {
  if (segment.type === 'line') {
    const mid: Vec2 = [(from[0] + segment.to[0]) / 2, (from[1] + segment.to[1]) / 2]
    return { ok: true, segments: [{ type: 'line', to: mid }, { type: 'line', to: segment.to }] }
  }

  if (segment.type === 'quadratic') {
    // de Casteljau：精确拆成两段同形贝塞尔
    const first = midpoint(from, segment.control)
    const second = midpoint(segment.control, segment.to)
    const mid = midpoint(first, second)
    return {
      ok: true,
      segments: [
        { type: 'quadratic', control: first, to: mid },
        { type: 'quadratic', control: second, to: segment.to },
      ],
    }
  }

  const radius = length(from, segment.center)
  if (radius < EPSILON) return { ok: false, error: '圆弧半径为 0，无法插入点' }

  const startAngle = Math.atan2(from[1] - segment.center[1], from[0] - segment.center[0])
  const endAngle = Math.atan2(segment.to[1] - segment.center[1], segment.to[0] - segment.center[0])
  let delta = endAngle - startAngle
  if (segment.clockwise) {
    while (delta >= 0) delta -= Math.PI * 2
  } else {
    while (delta <= 0) delta += Math.PI * 2
  }
  if (Math.abs(delta) < EPSILON) return { ok: false, error: '圆弧弧长为 0，无法插入点' }

  const midAngle = startAngle + delta / 2
  const mid: Vec2 = [
    segment.center[0] + Math.cos(midAngle) * radius,
    segment.center[1] + Math.sin(midAngle) * radius,
  ]
  return {
    ok: true,
    segments: [
      { type: 'arc', center: segment.center, to: mid, clockwise: segment.clockwise },
      { type: 'arc', center: segment.center, to: segment.to, clockwise: segment.clockwise },
    ],
  }
}

/** 轮廓上所有有意义的几何点：端点、贝塞尔控制点与圆弧圆心。 */
function outlineKeyPoints(outline: Outline): Vec2[] {
  const points: Vec2[] = [outline.start]
  for (const segment of outline.segments) {
    if (segment.type === 'quadratic') points.push(segment.control)
    if (segment.type === 'arc') points.push(segment.center)
    points.push(segment.to)
  }
  return points
}

function axisCenter(points: readonly Vec2[], axis: 'horizontal' | 'vertical'): number {
  const index = axis === 'vertical' ? 0 : 1
  let min = Number.POSITIVE_INFINITY
  let max = Number.NEGATIVE_INFINITY
  for (const point of points) {
    min = Math.min(min, point[index])
    max = Math.max(max, point[index])
  }
  return (min + max) / 2
}

function midpoint(a: Vec2, b: Vec2): Vec2 {
  return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
}

function subtract(a: Vec2, b: Vec2): Vec2 {
  return [a[0] - b[0], a[1] - b[1]]
}

function length(a: Vec2, b: Vec2): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1])
}

function normalize(vector: Vec2): Vec2 | null {
  const magnitude = Math.hypot(vector[0], vector[1])
  if (magnitude < EPSILON) return null
  return [vector[0] / magnitude, vector[1] / magnitude]
}
