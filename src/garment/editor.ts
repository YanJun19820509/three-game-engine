import { sampleOutline, signedArea } from './compile'
import type { Outline, OutlineSegment, PatternPiece, Vec2 } from './document'

/** 几何比较与共线判定的容差。 */
const EPSILON = 1e-9

export type DraftTool = 'line' | 'quadratic' | 'arc'

/** 已点击但还差一次点击才能成段的手势：贝塞尔控制点或圆弧圆心。 */
export interface PendingGesture {
  readonly tool: 'quadratic' | 'arc'
  readonly point: Vec2
}

/** 绘制中的草稿：从起点出发、逐段累积，闭合前不是版片。 */
export interface DraftState {
  readonly start: Vec2
  readonly segments: readonly OutlineSegment[]
  readonly pending: PendingGesture | null
}

export function createDraft(start: Vec2): DraftState {
  return { start, segments: [], pending: null }
}

/** 草稿的当前末端点；还没有段时就是起点。 */
export function draftEnd(draft: DraftState): Vec2 {
  const last = draft.segments[draft.segments.length - 1]
  return last ? last.to : draft.start
}

/**
 * 处理一次画布点击：
 * 直线直接成段；贝塞尔/圆弧第一次点击取控制点/圆心，第二次点击成段。
 */
export function draftClick(draft: DraftState, tool: DraftTool, point: Vec2): DraftState {
  if (tool === 'line') {
    return {
      ...draft,
      segments: [...draft.segments, { type: 'line', to: point }],
      pending: null,
    }
  }

  if (draft.pending?.tool !== tool) {
    return { ...draft, pending: { tool, point } }
  }

  const from = draftEnd(draft)
  const segment: OutlineSegment =
    tool === 'quadratic'
      ? { type: 'quadratic', control: draft.pending.point, to: point }
      : {
          type: 'arc',
          center: draft.pending.point,
          // 终点吸附到以「圆心到当前端点」为半径的圆上，保证是真正圆弧
          to: projectToCircle(from, draft.pending.point, point),
          clockwise: isClockwise(from, draft.pending.point, point),
        }

  return { ...draft, segments: [...draft.segments, segment], pending: null }
}

/** 撤销：先放弃未完成的手势，再逐段回退；起点不可撤销。 */
export function undoDraft(draft: DraftState): DraftState {
  if (draft.pending) return { ...draft, pending: null }
  if (draft.segments.length === 0) return draft
  return { ...draft, segments: draft.segments.slice(0, -1) }
}

/** 用一条直线把草稿走回起点，得到候选轮廓；未完成的手势被丢弃。 */
export function draftOutline(draft: DraftState): Outline {
  return { start: draft.start, segments: [...draft.segments, { type: 'line', to: draft.start }] }
}

/** 草稿按「补一条回起点的直线」解释成轮廓后的问题；没问题返回 null。 */
export function draftIssue(draft: DraftState): string | null {
  if (draft.segments.length < 2) return '轮廓至少要画两段才能闭合成版片'
  return validateOutline(draftOutline(draft))
}

export type CloseDraftResult =
  | { readonly ok: true; readonly outline: Outline }
  | { readonly ok: false; readonly error: string }

/** 闭合草稿：先校验，通过才给出可收成版片的轮廓。 */
export function closeDraft(draft: DraftState): CloseDraftResult {
  const error = draftIssue(draft)
  if (error) return { ok: false, error }
  return { ok: true, outline: draftOutline(draft) }
}

/** 草稿是否为空：没有段，也没有未完成的手势。 */
export function isEmptyDraft(draft: DraftState): boolean {
  return draft.segments.length === 0 && draft.pending === null
}

/** 校验闭合轮廓；合法返回 null，否则返回给用户看的中文提示。 */
export function validateOutline(outline: Outline): string | null {
  const points = sampleOutline(outline)
  if (points.length < 3) return '轮廓至少要画两段才能闭合成版片'

  const end = outline.segments.length > 0 ? outline.segments[outline.segments.length - 1].to : outline.start
  if (!samePoint(end, outline.start)) return '轮廓未闭合：请回到起点闭合'
  if (selfIntersects(points)) return '轮廓自交：请检查交叉的边'
  if (Math.abs(signedArea(points)) < EPSILON) return '轮廓面积为 0：请至少围出一块区域'

  return null
}

/** 把闭合轮廓收成版片；首版只做衣身槽位。 */
export function draftToPiece(outline: Outline, id: string, name: string): PatternPiece {
  return { id, name, slot: 'body', outline }
}

export interface Viewport {
  /** 每毫米对应的屏幕像素数。 */
  readonly scale: number
  readonly offset: Vec2
}

const MIN_SCALE = 0.1
const MAX_SCALE = 20

export function worldToScreen(point: Vec2, viewport: Viewport): Vec2 {
  return [
    point[0] * viewport.scale + viewport.offset[0],
    point[1] * viewport.scale + viewport.offset[1],
  ]
}

export function screenToWorld(point: Vec2, viewport: Viewport): Vec2 {
  return [
    (point[0] - viewport.offset[0]) / viewport.scale,
    (point[1] - viewport.offset[1]) / viewport.scale,
  ]
}

export function panViewport(viewport: Viewport, delta: Vec2): Viewport {
  return {
    ...viewport,
    offset: [viewport.offset[0] + delta[0], viewport.offset[1] + delta[1]],
  }
}

/** 以屏幕上的 anchor 为锚点缩放，锚点下的世界坐标保持不动。 */
export function zoomViewport(viewport: Viewport, factor: number, anchor: Vec2): Viewport {
  const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, viewport.scale * factor))
  const ratio = scale / viewport.scale
  return {
    scale,
    offset: [
      anchor[0] - (anchor[0] - viewport.offset[0]) * ratio,
      anchor[1] - (anchor[1] - viewport.offset[1]) * ratio,
    ],
  }
}

/** 轮廓上离目标点最近的位置：投影点、距离、所在边法线与采样顶点索引。 */
export interface OutlineHit {
  readonly point: Vec2
  readonly distance: number
  readonly normal: Vec2
  /** 投影点落在采样轮廓的哪一段：该段的起点顶点索引。 */
  readonly vertexIndex: number
}

/** 在闭合轮廓上找离目标点最近的点，用于剪口吸附与结构校验。 */
export function nearestOutlineHit(outline: Outline, target: Vec2): OutlineHit {
  const contour = sampleOutline(outline)
  let best: OutlineHit = {
    point: contour[0],
    distance: Number.POSITIVE_INFINITY,
    normal: [0, 1],
    vertexIndex: 0,
  }

  for (let i = 0; i < contour.length; i += 1) {
    const a = contour[i]
    const b = contour[(i + 1) % contour.length]
    const dx = b[0] - a[0]
    const dy = b[1] - a[1]
    const lengthSquared = dx * dx + dy * dy
    const t =
      lengthSquared === 0
        ? 0
        : Math.max(0, Math.min(1, ((target[0] - a[0]) * dx + (target[1] - a[1]) * dy) / lengthSquared))
    const point: Vec2 = [a[0] + dx * t, a[1] + dy * t]
    const distance = Math.hypot(target[0] - point[0], target[1] - point[1])
    if (distance < best.distance) {
      const length = Math.sqrt(lengthSquared)
      best = {
        point,
        distance,
        normal: length === 0 ? best.normal : [-dy / length, dx / length],
        vertexIndex: i,
      }
    }
  }

  return best
}

/** 把单个坐标吸附到步长为 step 的网格；step 非正时原样返回。 */
export function snapToGrid(value: number, step: number): number {
  if (!(step > 0)) return value
  const snapped = Math.round(value / step) * step
  return snapped === 0 ? 0 : snapped
}

const RULER_STEPS = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000] as const

/** 标尺条厚度（屏幕像素）。 */
export const RULER_SIZE = 18

export interface CanvasSize {
  readonly width: number
  readonly height: number
}

/** 按当前缩放选出能占住约 60 像素的标尺步长（毫米）。 */
export function rulerStep(scale: number): number {
  return RULER_STEPS.find((step) => step * scale >= 60) ?? RULER_STEPS[RULER_STEPS.length - 1]
}

/** 当前可见范围内的网格线屏幕坐标。 */
export function screenGrid(
  size: CanvasSize,
  viewport: Viewport,
  step: number,
): { vertical: number[]; horizontal: number[] } {
  const [minX, minY] = screenToWorld([0, 0], viewport)
  const [maxX, maxY] = screenToWorld([size.width, size.height], viewport)
  return {
    vertical: gridPositions(minX, maxX, step, viewport.scale, viewport.offset[0]),
    horizontal: gridPositions(minY, maxY, step, viewport.scale, viewport.offset[1]),
  }
}

/** 顶部横轴与左侧纵轴的标尺刻度文字位置。 */
export function rulerMarks(
  size: CanvasSize,
  viewport: Viewport,
): Array<{ x: number; y: number; text: string }> {
  const step = rulerStep(viewport.scale)
  const [minX, minY] = screenToWorld([0, 0], viewport)
  const [maxX, maxY] = screenToWorld([size.width, size.height], viewport)
  const marks: Array<{ x: number; y: number; text: string }> = []

  for (const x of gridPositions(minX, maxX, step, viewport.scale, viewport.offset[0])) {
    const world = Math.round((x - viewport.offset[0]) / viewport.scale)
    marks.push({ x: x + 2, y: RULER_SIZE - 5, text: String(world) })
  }
  for (const y of gridPositions(minY, maxY, step, viewport.scale, viewport.offset[1])) {
    const world = Math.round((y - viewport.offset[1]) / viewport.scale)
    marks.push({ x: 2, y: y - 3, text: String(world) })
  }
  return marks
}

function gridPositions(min: number, max: number, step: number, scale: number, offset: number): number[] {
  const result: number[] = []
  const start = Math.ceil(min / step) * step
  for (let value = start; value <= max && result.length < 500; value += step) {
    result.push(value * scale + offset)
  }
  return result
}

function projectToCircle(from: Vec2, center: Vec2, target: Vec2): Vec2 {
  const radius = Math.hypot(from[0] - center[0], from[1] - center[1])
  const dx = target[0] - center[0]
  const dy = target[1] - center[1]
  const length = Math.hypot(dx, dy)
  if (radius < EPSILON || length < EPSILON) return target
  return [center[0] + (dx / length) * radius, center[1] + (dy / length) * radius]
}

/** 从当前端点扫到目标点，按小于半圆的劣弧决定方向。 */
function isClockwise(from: Vec2, center: Vec2, target: Vec2): boolean {
  const startAngle = Math.atan2(from[1] - center[1], from[0] - center[0])
  const endAngle = Math.atan2(target[1] - center[1], target[0] - center[0])
  let delta = endAngle - startAngle
  while (delta <= -Math.PI) delta += Math.PI * 2
  while (delta > Math.PI) delta -= Math.PI * 2
  return delta < 0
}

function selfIntersects(points: readonly Vec2[]): boolean {
  const count = points.length

  for (let i = 0; i < count; i += 1) {
    const a1 = points[i]
    const a2 = points[(i + 1) % count]
    if (samePoint(a1, a2)) continue

    for (let j = i + 1; j < count; j += 1) {
      // 相邻边共享端点，不算自交
      if (j === i + 1 || (i === 0 && j === count - 1)) continue

      const b1 = points[j]
      const b2 = points[(j + 1) % count]
      if (samePoint(b1, b2)) continue
      if (segmentsIntersect(a1, a2, b1, b2)) return true
    }
  }

  return false
}

function segmentsIntersect(a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean {
  const o1 = orientation(a, b, c)
  const o2 = orientation(a, b, d)
  const o3 = orientation(c, d, a)
  const o4 = orientation(c, d, b)

  if (o1 * o2 < 0 && o3 * o4 < 0) return true
  if (o1 === 0 && onSegment(a, b, c)) return true
  if (o2 === 0 && onSegment(a, b, d)) return true
  if (o3 === 0 && onSegment(c, d, a)) return true
  if (o4 === 0 && onSegment(c, d, b)) return true
  return false
}

function orientation(a: Vec2, b: Vec2, p: Vec2): number {
  const cross = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])
  if (Math.abs(cross) < EPSILON) return 0
  return cross > 0 ? 1 : -1
}

/** 已知三点共线时，判断 p 是否落在线段 ab 的包围盒内。 */
function onSegment(a: Vec2, b: Vec2, p: Vec2): boolean {
  return (
    p[0] >= Math.min(a[0], b[0]) - EPSILON &&
    p[0] <= Math.max(a[0], b[0]) + EPSILON &&
    p[1] >= Math.min(a[1], b[1]) - EPSILON &&
    p[1] <= Math.max(a[1], b[1]) + EPSILON
  )
}

function samePoint(a: Vec2, b: Vec2): boolean {
  return Math.abs(a[0] - b[0]) < EPSILON && Math.abs(a[1] - b[1]) < EPSILON
}
