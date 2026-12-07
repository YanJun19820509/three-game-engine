import { describe, expect, it } from 'vitest'
import {
  addSeam,
  bodyPresets,
  edgePoints,
  nearestPieceEdge,
  outlineEdges,
  removeSeam,
  unpairedEdges,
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

const arch: Outline = {
  start: [0, 0],
  segments: [
    { type: 'quadratic', control: [50, 60], to: [100, 0] },
    { type: 'line', to: [0, 0] },
  ],
}

function pieceOf(id: string, outline: Outline): PatternPiece {
  return { id, name: id, slot: 'body', outline }
}

function documentOf(
  pieces: readonly PatternPiece[],
  seams: GarmentDocument['seams'] = [],
): GarmentDocument {
  return { version: 5, body: bodyPresets.M, pieces, seams }
}

/** 与 rectangle 同形但绕序相反，用来测试方向自动翻转。 */
const reversedRectangle: Outline = {
  start: [0, 0],
  segments: [
    { type: 'line', to: [0, 60] },
    { type: 'line', to: [100, 60] },
    { type: 'line', to: [100, 0] },
    { type: 'line', to: [0, 0] },
  ],
}

describe('缝合：轮廓边', () => {
  it('直线轮廓每段对应一条边，记录采样顶点区间', () => {
    const edges = outlineEdges(rectangle)

    expect(edges).toHaveLength(4)
    expect(edges[0]).toMatchObject({ index: 0, startVertex: 0, endVertex: 1, from: [0, 0], to: [100, 0] })
    expect(edges[3]).toMatchObject({ index: 3, startVertex: 3, endVertex: 0, from: [0, 60], to: [0, 0] })
  })

  it('曲线段按采样段数占多个顶点', () => {
    const edges = outlineEdges(arch)

    expect(edges).toHaveLength(2)
    expect(edges[0].startVertex).toBe(0)
    expect(edges[0].endVertex).toBe(12)
    expect(edges[1]).toMatchObject({ startVertex: 12, endVertex: 0 })
  })

  it('取出边的采样点，按缝合方向排列', () => {
    expect(edgePoints(rectangle, { pieceId: 'front', startVertex: 0, endVertex: 1 })).toEqual([
      [0, 0],
      [100, 0],
    ])
  })
})

describe('缝合：点选边', () => {
  it('点击靠近某条边时命中最近的边', () => {
    const hit = nearestPieceEdge([pieceOf('front', rectangle)], [110, 30])

    expect(hit?.pieceId).toBe('front')
    expect(hit?.edgeIndex).toBe(1)
    expect(hit?.distance).toBeCloseTo(10)
  })

  it('在多块版片之间取最近的一条边', () => {
    const farOutline: Outline = {
      start: [200, 0],
      segments: [
        { type: 'line', to: [300, 0] },
        { type: 'line', to: [300, 60] },
        { type: 'line', to: [200, 60] },
        { type: 'line', to: [200, 0] },
      ],
    }
    const hit = nearestPieceEdge(
      [pieceOf('front', rectangle), pieceOf('back', farOutline)],
      [50, -10],
    )

    expect(hit?.pieceId).toBe('front')
    expect(hit?.edgeIndex).toBe(0)
  })
})

describe('缝合：建立与解除', () => {
  const frontEdge = { pieceId: 'front', startVertex: 0, endVertex: 1 } as const
  const backEdge = { pieceId: 'back', startVertex: 0, endVertex: 1 } as const

  function twoPieces(): GarmentDocument {
    return documentOf([pieceOf('front', rectangle), pieceOf('back', rectangle)])
  }

  it('同向配对建立缝合关系，且不改动原文档', () => {
    const document = twoPieces()

    const result = addSeam(document, frontEdge, backEdge)

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.flipped).toBe(false)
    expect(result.seam).toMatchObject({ a: frontEdge, b: backEdge, tolerance: 10 })
    expect(result.document.seams).toHaveLength(1)
    expect(document.seams).toHaveLength(0)
  })

  it('两侧方向相反时自动翻转并标记 flipped', () => {
    const document = documentOf([pieceOf('front', rectangle), pieceOf('back', reversedRectangle)])
    const reversedBackEdge = { pieceId: 'back', startVertex: 3, endVertex: 0 } as const

    const result = addSeam(document, frontEdge, reversedBackEdge)

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.flipped).toBe(true)
    expect(result.seam.reversed).toBe(true)
  })

  it('边已被占用时拒绝', () => {
    const first = addSeam(twoPieces(), frontEdge, backEdge)
    expect(first.ok).toBe(true)
    if (!first.ok) return

    const second = addSeam(first.document, frontEdge, {
      pieceId: 'back',
      startVertex: 2,
      endVertex: 3,
    })

    expect(second).toEqual({
      ok: false,
      error: '边已被占用：front 的这条边已经建立缝合关系',
    })
  })

  it('不能把同一条边缝到自己', () => {
    expect(addSeam(twoPieces(), frontEdge, frontEdge)).toEqual({
      ok: false,
      error: '不能把同一条边缝到自己',
    })
  })

  it('两侧采样点数不一致时提示起止点可能反了', () => {
    const document = documentOf([pieceOf('front', rectangle), pieceOf('back', arch)])

    expect(addSeam(document, frontEdge, { pieceId: 'back', startVertex: 0, endVertex: 12 })).toEqual(
      {
        ok: false,
        error: '两侧采样点数不一致：起止点可能反了或选错边',
      },
    )
  })

  it('两侧长度差超出容差时拒绝', () => {
    const narrow: Outline = {
      start: [0, 0],
      segments: [
        { type: 'line', to: [80, 0] },
        { type: 'line', to: [80, 60] },
        { type: 'line', to: [0, 60] },
        { type: 'line', to: [0, 0] },
      ],
    }
    const document = documentOf([pieceOf('front', rectangle), pieceOf('back', narrow)])

    expect(addSeam(document, frontEdge, backEdge)).toEqual({
      ok: false,
      error: '两侧长度差 20.00mm 超出容差 10mm',
    })
  })

  it('删除缝合关系', () => {
    const added = addSeam(twoPieces(), frontEdge, backEdge)
    expect(added.ok).toBe(true)
    if (!added.ok) return

    const removed = removeSeam(added.document, added.seam.id)

    expect(removed.ok).toBe(true)
    if (!removed.ok) return
    expect(removed.document.seams).toEqual([])
  })

  it('删除不存在的缝合关系时拒绝', () => {
    expect(removeSeam(twoPieces(), 'seam-9')).toEqual({ ok: false, error: '缝合关系不存在' })
  })

  it('未配对边清单排除已配对的边', () => {
    const added = addSeam(twoPieces(), frontEdge, backEdge)
    expect(added.ok).toBe(true)
    if (!added.ok) return

    const unpaired = unpairedEdges(added.document)

    expect(unpaired).toHaveLength(6)
    expect(unpaired.some((item) => item.pieceId === 'front' && item.edge.index === 0)).toBe(false)
    expect(unpaired.some((item) => item.pieceId === 'back' && item.edge.index === 0)).toBe(false)
    expect(unpaired.every((item) => item.pieceName.length > 0)).toBe(true)
  })
})
