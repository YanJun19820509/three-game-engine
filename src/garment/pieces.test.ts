import { describe, expect, it } from 'vitest'
import {
  bodyPresets,
  deletePiece,
  duplicatePiece,
  mirrorPiece,
  renamePiece,
  type GarmentDocument,
  type Outline,
  type PatternPiece,
} from './index'

const rectangle: Outline = {
  start: [0, 0],
  segments: [
    { type: 'line', to: [100, 0] },
    { type: 'line', to: [100, 60] },
    { type: 'line', to: [0, 60] },
    { type: 'line', to: [0, 0] },
  ],
}

function pieceOf(id: string, name: string, outline: Outline = rectangle): PatternPiece {
  return { id, name, slot: 'body', outline }
}

function documentOf(
  pieces: readonly PatternPiece[],
  seams: GarmentDocument['seams'] = [],
): GarmentDocument {
  return { version: 5, body: bodyPresets.M, pieces, seams }
}

describe('版片管理：重命名', () => {
  it('改名后其余版片保持同一引用，原文档不变', () => {
    const back = pieceOf('back', '后片')
    const document = documentOf([pieceOf('front', '前片'), back])

    const result = renamePiece(document, 'front', '前片（改）')

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.document.pieces[0].name).toBe('前片（改）')
    expect(result.document.pieces[1]).toBe(back)
    expect(document.pieces[0].name).toBe('前片')
  })

  it('空名称时拒绝', () => {
    expect(renamePiece(documentOf([pieceOf('front', '前片')]), 'front', '  ')).toEqual({
      ok: false,
      error: '版片名称不能为空',
    })
  })

  it('版片不存在时拒绝', () => {
    expect(renamePiece(documentOf([]), 'front', '前片')).toEqual({
      ok: false,
      error: '版片不存在',
    })
  })
})

describe('版片管理：复制', () => {
  it('复制版片并生成不冲突的新编号', () => {
    const document = documentOf([pieceOf('piece-1', '前片'), pieceOf('piece-2', '后片')])

    const result = duplicatePiece(document, 'piece-1')

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.piece.id).toBe('piece-3')
    expect(result.piece.name).toBe('前片 副本')
    expect(result.piece.outline).toEqual(rectangle)
    expect(result.document.pieces).toHaveLength(3)
    expect(document.pieces).toHaveLength(2)
  })

  it('复制不存在的版片时拒绝', () => {
    expect(duplicatePiece(documentOf([]), 'front')).toEqual({
      ok: false,
      error: '版片不存在',
    })
  })
})

describe('版片管理：删除', () => {
  it('删除版片时级联删除引用它的缝合关系', () => {
    const document = documentOf(
      [pieceOf('front', '前片'), pieceOf('back', '后片')],
      [
        {
          id: 'seam-1',
          a: { pieceId: 'front', startVertex: 0, endVertex: 1 },
          b: { pieceId: 'back', startVertex: 0, endVertex: 1 },
          tolerance: 10,
        },
      ],
    )

    const result = deletePiece(document, 'front')

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.document.pieces.map((piece) => piece.id)).toEqual(['back'])
    expect(result.document.seams).toEqual([])
  })

  it('删除不存在的版片时拒绝', () => {
    expect(deletePiece(documentOf([]), 'front')).toEqual({
      ok: false,
      error: '版片不存在',
    })
  })
})

describe('版片管理：镜像', () => {
  it('镜像复制保留结构并翻转坐标', () => {
    const source: PatternPiece = {
      ...pieceOf('front', '前片'),
      darts: [{ apex: [60, 40], left: [50, 10], right: [70, 10] }],
      internalLines: [{ id: 'line-1', from: [20, 20], to: [80, 20] }],
      notches: [{ id: 'notch-1', at: [50, 0] }],
      seamAllowance: { width: 10, visible: true },
    }
    const document = documentOf([source])

    const result = mirrorPiece(document, 'front', 'vertical')

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.piece.id).toBe('piece-2')
    expect(result.piece.name).toBe('前片 镜像')
    expect(result.piece.outline).toEqual({
      start: [100, 0],
      segments: [
        { type: 'line', to: [0, 0] },
        { type: 'line', to: [0, 60] },
        { type: 'line', to: [100, 60] },
        { type: 'line', to: [100, 0] },
      ],
    })
    expect(result.piece.darts?.[0]).toEqual({
      apex: [40, 40],
      left: [50, 10],
      right: [30, 10],
    })
    expect(result.piece.internalLines?.[0]).toEqual({
      id: 'line-1',
      from: [80, 20],
      to: [20, 20],
    })
    expect(result.piece.notches?.[0]).toEqual({ id: 'notch-1', at: [50, 0] })
    expect(result.piece.seamAllowance).toEqual({ width: 10, visible: true })
    expect(source.darts?.[0]?.apex).toEqual([60, 40])
  })

  it('镜像不存在的版片时拒绝', () => {
    expect(mirrorPiece(documentOf([]), 'front', 'vertical')).toEqual({
      ok: false,
      error: '版片不存在',
    })
  })
})
