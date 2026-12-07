import { sampleOutline } from './compile'
import type { Dart, InternalLine, Notch, Outline, PatternPiece, Vec2 } from './document'
import { nearestOutlineHit } from './editor'
import { pointInPolygon } from './edit'

/** 判定「落在轮廓上」的距离容差，单位毫米。 */
const OUTLINE_TOLERANCE = 1e-6
/** 省道三角形的最小面积，低于它视为退化。 */
const MIN_DART_AREA = 1e-6
/** 内部线的最小长度，低于它视为两端点重合。 */
const MIN_LINE_LENGTH = 1e-6

/** 版片级结构编辑结果：成功给出新引用，失败给出给用户看的中文提示。 */
export type PieceEditResult =
  | { readonly ok: true; readonly piece: PatternPiece }
  | { readonly ok: false; readonly error: string }

/** 设置缝份宽度与是否参与 3D 渲染；不改动原版片。 */
export function setSeamAllowance(
  piece: PatternPiece,
  width: number,
  visible: boolean,
): PieceEditResult {
  if (!Number.isFinite(width)) return { ok: false, error: '缝份宽度必须是有限数字' }
  if (width < 0) return { ok: false, error: '缝份宽度不能为负' }
  return { ok: true, piece: { ...piece, seamAllowance: { width, visible } } }
}

/** 添加省道：三个点必须在版片内部或轮廓上，且围出非零面积。 */
export function addDart(piece: PatternPiece, dart: Dart): PieceEditResult {
  const error = dartIssue(piece, dart)
  if (error) return { ok: false, error }
  return { ok: true, piece: { ...piece, darts: [...(piece.darts ?? []), dart] } }
}

/** 拖动省道的某个端点：顶点、左端或右端。 */
export function moveDartPoint(
  piece: PatternPiece,
  index: number,
  part: keyof Dart,
  to: Vec2,
): PieceEditResult {
  const darts = piece.darts ?? []
  const dart = darts[index]
  if (!dart) return { ok: false, error: '省道不存在' }

  const next: Dart = { ...dart, [part]: to }
  const error = dartIssue(piece, next)
  if (error) return { ok: false, error }

  const updated = [...darts]
  updated[index] = next
  return { ok: true, piece: { ...piece, darts: updated } }
}

/** 删除指定省道。 */
export function removeDart(piece: PatternPiece, index: number): PieceEditResult {
  const darts = piece.darts ?? []
  if (!darts[index]) return { ok: false, error: '省道不存在' }
  return { ok: true, piece: { ...piece, darts: darts.filter((_, i) => i !== index) } }
}

/** 省道的合法性；合法返回 null。 */
function dartIssue(piece: PatternPiece, dart: Dart): string | null {
  const inside =
    insideOrOn(piece.outline, dart.apex) &&
    insideOrOn(piece.outline, dart.left) &&
    insideOrOn(piece.outline, dart.right)
  if (!inside) return '省道必须落在版片内部'
  if (dartArea(dart) < MIN_DART_AREA) return '省道三点不能共线'
  return null
}

/** 添加内部线：两端点都必须落在版片内部或轮廓上。 */
export function addInternalLine(piece: PatternPiece, line: InternalLine): PieceEditResult {
  const error = internalLineIssue(piece, line)
  if (error) return { ok: false, error }

  return { ok: true, piece: { ...piece, internalLines: [...(piece.internalLines ?? []), line] } }
}

/** 拖动内部线的某一端。 */
export function moveInternalLinePoint(
  piece: PatternPiece,
  id: string,
  end: 'from' | 'to',
  to: Vec2,
): PieceEditResult {
  const lines = piece.internalLines ?? []
  const index = lines.findIndex((line) => line.id === id)
  if (index < 0) return { ok: false, error: '内部线不存在' }

  const next = { ...lines[index], [end]: to }
  const error = internalLineIssue(piece, next)
  if (error) return { ok: false, error }

  const updated = [...lines]
  updated[index] = next
  return { ok: true, piece: { ...piece, internalLines: updated } }
}

/** 内部线的合法性；合法返回 null。 */
function internalLineIssue(piece: PatternPiece, line: InternalLine): string | null {
  if (!insideOrOn(piece.outline, line.from) || !insideOrOn(piece.outline, line.to)) {
    return '内部线必须落在版片内部'
  }
  if (Math.hypot(line.to[0] - line.from[0], line.to[1] - line.from[1]) < MIN_LINE_LENGTH) {
    return '内部线长度必须大于 0'
  }
  return null
}

/** 按 id 删除内部线。 */
export function removeInternalLine(piece: PatternPiece, id: string): PieceEditResult {
  const lines = piece.internalLines ?? []
  if (!lines.some((line) => line.id === id)) return { ok: false, error: '内部线不存在' }
  return { ok: true, piece: { ...piece, internalLines: lines.filter((line) => line.id !== id) } }
}

/** 在轮廓上添加对位剪口。 */
export function addNotch(piece: PatternPiece, notch: Notch): PieceEditResult {
  if (nearestOutlineHit(piece.outline, notch.at).distance > OUTLINE_TOLERANCE) {
    return { ok: false, error: '剪口必须落在轮廓上' }
  }
  return { ok: true, piece: { ...piece, notches: [...(piece.notches ?? []), notch] } }
}

/** 按 id 删除剪口。 */
export function removeNotch(piece: PatternPiece, id: string): PieceEditResult {
  const notches = piece.notches ?? []
  if (!notches.some((notch) => notch.id === id)) return { ok: false, error: '剪口不存在' }
  return { ok: true, piece: { ...piece, notches: notches.filter((notch) => notch.id !== id) } }
}

function dartArea(dart: Dart): number {
  return Math.abs(
    (dart.right[0] - dart.left[0]) * (dart.apex[1] - dart.left[1]) -
      (dart.right[1] - dart.left[1]) * (dart.apex[0] - dart.left[0]),
  ) / 2
}

/** 点是否在轮廓内部或边上。 */
function insideOrOn(outline: Outline, point: Vec2): boolean {
  if (pointInPolygon(point, sampleOutline(outline))) return true
  return nearestOutlineHit(outline, point).distance <= OUTLINE_TOLERANCE
}
