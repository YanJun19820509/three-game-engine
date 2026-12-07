import { sampleOutline } from './compile'
import type { DocumentEditResult, GarmentDocument, PatternPiece, Vec2 } from './document'
import { mirrorOutline } from './edit'

/** 复制版片的结果：成功时额外返回新生成的版片，便于编辑器直接选中。 */
export type DuplicatePieceResult =
  | { readonly ok: true; readonly document: GarmentDocument; readonly piece: PatternPiece }
  | { readonly ok: false; readonly error: string }

/** 重命名版片。 */
export function renamePiece(
  document: GarmentDocument,
  pieceId: string,
  name: string,
): DocumentEditResult {
  const trimmed = name.trim()
  if (trimmed === '') return { ok: false, error: '版片名称不能为空' }
  if (!findPiece(document, pieceId)) return { ok: false, error: '版片不存在' }

  return {
    ok: true,
    document: {
      ...document,
      pieces: document.pieces.map((piece) =>
        piece.id === pieceId ? { ...piece, name: trimmed } : piece,
      ),
    },
  }
}

/** 复制版片：新编号不与现有版片冲突，名字加「副本」。 */
export function duplicatePiece(
  document: GarmentDocument,
  pieceId: string,
): DuplicatePieceResult {
  const source = findPiece(document, pieceId)
  if (!source) return { ok: false, error: '版片不存在' }

  const piece: PatternPiece = {
    ...source,
    id: nextPieceId(document),
    name: `${source.name} 副本`,
  }
  return {
    ok: true,
    document: { ...document, pieces: [...document.pieces, piece] },
    piece,
  }
}

/** 删除版片，并级联删除引用它的缝合关系。 */
export function deletePiece(document: GarmentDocument, pieceId: string): DocumentEditResult {
  if (!findPiece(document, pieceId)) return { ok: false, error: '版片不存在' }

  return {
    ok: true,
    document: {
      ...document,
      pieces: document.pieces.filter((piece) => piece.id !== pieceId),
      seams: (document.seams ?? []).filter(
        (seam) => seam.a.pieceId !== pieceId && seam.b.pieceId !== pieceId,
      ),
    },
  }
}

/** 镜像复制版片：轮廓、省道、内部线、剪口一起翻转，缝份等设置原样保留。 */
export function mirrorPiece(
  document: GarmentDocument,
  pieceId: string,
  axis: 'horizontal' | 'vertical',
): DuplicatePieceResult {
  const source = findPiece(document, pieceId)
  if (!source) return { ok: false, error: '版片不存在' }

  const contour = sampleOutline(source.outline)
  const values = contour.map((point) => (axis === 'vertical' ? point[0] : point[1]))
  const line = (Math.min(...values) + Math.max(...values)) / 2
  const reflect = (point: Vec2): Vec2 =>
    axis === 'vertical' ? [line * 2 - point[0], point[1]] : [point[0], line * 2 - point[1]]

  const piece: PatternPiece = {
    ...source,
    id: nextPieceId(document),
    name: `${source.name} 镜像`,
    outline: mirrorOutline(source.outline, axis, line),
    holes: source.holes?.map((hole) => mirrorOutline(hole, axis, line)),
    darts: source.darts?.map((dart) => ({
      apex: reflect(dart.apex),
      left: reflect(dart.left),
      right: reflect(dart.right),
    })),
    internalLines: source.internalLines?.map((line) => ({
      ...line,
      from: reflect(line.from),
      to: reflect(line.to),
    })),
    notches: source.notches?.map((notch) => ({ ...notch, at: reflect(notch.at) })),
  }

  return {
    ok: true,
    document: { ...document, pieces: [...document.pieces, piece] },
    piece,
  }
}

function findPiece(document: GarmentDocument, id: string): PatternPiece | undefined {
  return document.pieces.find((piece) => piece.id === id)
}

/** 生成不与现有版片冲突的编号，供新建与复制共用。 */
export function nextPieceId(document: GarmentDocument): string {
  const taken = new Set(document.pieces.map((piece) => piece.id))
  let index = document.pieces.length + 1
  while (taken.has(`piece-${index}`)) index += 1
  return `piece-${index}`
}
