import { describe, expect, it } from 'vitest'
import {
  addDart,
  addInternalLine,
  addNotch,
  moveDartPoint,
  moveInternalLinePoint,
  removeDart,
  removeInternalLine,
  removeNotch,
  setSeamAllowance,
  type PatternPiece,
} from './index'

const rectangle = {
  start: [0, 0] as const,
  segments: [
    { type: 'line' as const, to: [100, 0] as const },
    { type: 'line' as const, to: [100, 60] as const },
    { type: 'line' as const, to: [0, 60] as const },
    { type: 'line' as const, to: [0, 0] as const },
  ],
}

function squarePiece(): PatternPiece {
  return { id: 'front', name: '前片', slot: 'body', outline: rectangle }
}

describe('结构工具：缝份', () => {
  it('设置缝份宽度与显示开关，且不改动原版片', () => {
    const piece = squarePiece()

    const result = setSeamAllowance(piece, 12, false)

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.piece.seamAllowance).toEqual({ width: 12, visible: false })
    expect(piece.seamAllowance).toBeUndefined()
  })

  it('缝份宽度为负时拒绝并给出提示', () => {
    expect(setSeamAllowance(squarePiece(), -1, true)).toEqual({
      ok: false,
      error: '缝份宽度不能为负',
    })
  })

  it('缝份宽度不是有限数字时拒绝并给出提示', () => {
    expect(setSeamAllowance(squarePiece(), Number.NaN, true)).toEqual({
      ok: false,
      error: '缝份宽度必须是有限数字',
    })
  })
})

describe('结构工具：省道', () => {
  const dart = { apex: [50, 40] as const, left: [40, 10] as const, right: [60, 10] as const }

  it('添加省道后追加到版片，且不改动原版片', () => {
    const piece = squarePiece()

    const result = addDart(piece, dart)

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.piece.darts).toEqual([dart])
    expect(piece.darts).toBeUndefined()
  })

  it('连续添加两个省道会累积', () => {
    const first = addDart(squarePiece(), dart)
    expect(first.ok).toBe(true)
    if (!first.ok) return

    const second = addDart(first.piece, { apex: [20, 30], left: [10, 20], right: [30, 20] })

    expect(second.ok).toBe(true)
    if (!second.ok) return
    expect(second.piece.darts).toHaveLength(2)
  })

  it('省道顶点跑出版片时拒绝并给出提示', () => {
    const result = addDart(squarePiece(), { apex: [200, 200], left: [40, 10], right: [60, 10] })

    expect(result).toEqual({ ok: false, error: '省道必须落在版片内部' })
  })

  it('三个点共线时拒绝并给出提示', () => {
    const result = addDart(squarePiece(), {
      apex: [50, 30],
      left: [40, 30],
      right: [60, 30],
    })

    expect(result).toEqual({ ok: false, error: '省道三点不能共线' })
  })

  it('移动省道顶点，且不改动原版片', () => {
    const added = addDart(squarePiece(), dart)
    expect(added.ok).toBe(true)
    if (!added.ok) return

    const moved = moveDartPoint(added.piece, 0, 'apex', [55, 45])

    expect(moved.ok).toBe(true)
    if (!moved.ok) return
    expect(moved.piece.darts?.[0]).toEqual({ ...dart, apex: [55, 45] })
    expect(added.piece.darts?.[0]).toEqual(dart)
  })

  it('移动省道顶点到版片外时拒绝', () => {
    const added = addDart(squarePiece(), dart)
    expect(added.ok).toBe(true)
    if (!added.ok) return

    expect(moveDartPoint(added.piece, 0, 'apex', [200, 200])).toEqual({
      ok: false,
      error: '省道必须落在版片内部',
    })
  })

  it('移动不存在的省道时拒绝', () => {
    expect(moveDartPoint(squarePiece(), 3, 'apex', [50, 40])).toEqual({
      ok: false,
      error: '省道不存在',
    })
  })

  it('删除省道后版片不再含该省道', () => {
    const added = addDart(squarePiece(), dart)
    expect(added.ok).toBe(true)
    if (!added.ok) return

    const removed = removeDart(added.piece, 0)

    expect(removed.ok).toBe(true)
    if (!removed.ok) return
    expect(removed.piece.darts).toEqual([])
  })

  it('删除不存在的省道时拒绝', () => {
    expect(removeDart(squarePiece(), 0)).toEqual({ ok: false, error: '省道不存在' })
  })
})

describe('结构工具：内部线', () => {
  const line = { id: 'line-1', from: [20, 20] as const, to: [80, 20] as const }

  it('添加内部线后追加到版片，且不改动原版片', () => {
    const piece = squarePiece()

    const result = addInternalLine(piece, line)

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.piece.internalLines).toEqual([line])
    expect(piece.internalLines).toBeUndefined()
  })

  it('内部线端点跑出版片时拒绝', () => {
    expect(addInternalLine(squarePiece(), { id: 'line-2', from: [20, 20], to: [200, 20] })).toEqual({
      ok: false,
      error: '内部线必须落在版片内部',
    })
  })

  it('两端点重合时拒绝', () => {
    expect(addInternalLine(squarePiece(), { id: 'line-3', from: [20, 20], to: [20, 20] })).toEqual({
      ok: false,
      error: '内部线长度必须大于 0',
    })
  })

  it('按 id 删除内部线', () => {
    const added = addInternalLine(squarePiece(), line)
    expect(added.ok).toBe(true)
    if (!added.ok) return

    const removed = removeInternalLine(added.piece, 'line-1')

    expect(removed.ok).toBe(true)
    if (!removed.ok) return
    expect(removed.piece.internalLines).toEqual([])
  })

  it('删除不存在的内部线时拒绝', () => {
    expect(removeInternalLine(squarePiece(), 'line-9')).toEqual({
      ok: false,
      error: '内部线不存在',
    })
  })

  it('拖动内部线端点，且不改动原版片', () => {
    const added = addInternalLine(squarePiece(), line)
    expect(added.ok).toBe(true)
    if (!added.ok) return

    const moved = moveInternalLinePoint(added.piece, 'line-1', 'to', [80, 50])

    expect(moved.ok).toBe(true)
    if (!moved.ok) return
    expect(moved.piece.internalLines?.[0]).toEqual({ ...line, to: [80, 50] })
    expect(added.piece.internalLines?.[0]).toEqual(line)
  })

  it('拖动内部线端点出版片时拒绝', () => {
    const added = addInternalLine(squarePiece(), line)
    expect(added.ok).toBe(true)
    if (!added.ok) return

    expect(moveInternalLinePoint(added.piece, 'line-1', 'to', [200, 50])).toEqual({
      ok: false,
      error: '内部线必须落在版片内部',
    })
  })

  it('拖动不存在的内部线时拒绝', () => {
    expect(moveInternalLinePoint(squarePiece(), 'line-9', 'to', [10, 10])).toEqual({
      ok: false,
      error: '内部线不存在',
    })
  })
})

describe('结构工具：剪口', () => {
  it('在轮廓上添加剪口，且不改动原版片', () => {
    const piece = squarePiece()

    const result = addNotch(piece, { id: 'notch-1', at: [50, 0] })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.piece.notches).toEqual([{ id: 'notch-1', at: [50, 0] }])
    expect(piece.notches).toBeUndefined()
  })

  it('剪口不在轮廓上时拒绝', () => {
    expect(addNotch(squarePiece(), { id: 'notch-2', at: [50, 30] })).toEqual({
      ok: false,
      error: '剪口必须落在轮廓上',
    })
  })

  it('按 id 删除剪口', () => {
    const added = addNotch(squarePiece(), { id: 'notch-3', at: [50, 0] })
    expect(added.ok).toBe(true)
    if (!added.ok) return

    const removed = removeNotch(added.piece, 'notch-3')

    expect(removed.ok).toBe(true)
    if (!removed.ok) return
    expect(removed.piece.notches).toEqual([])
  })

  it('删除不存在的剪口时拒绝', () => {
    expect(removeNotch(squarePiece(), 'notch-9')).toEqual({ ok: false, error: '剪口不存在' })
  })
})
