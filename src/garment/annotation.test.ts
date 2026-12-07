import { describe, expect, it } from 'vitest'
import {
  addAnnotation,
  annotationLength,
  bodyPresets,
  moveAnnotationPoint,
  removeAnnotation,
  type GarmentDocument,
} from './index'

function emptyDocument(): GarmentDocument {
  return { version: 5, body: bodyPresets.M, pieces: [] }
}

describe('结构工具：尺寸标注', () => {
  const annotation = { id: 'a-1', label: '衣长', from: [0, 0] as const, to: [0, 120] as const }

  it('标注长度按两端点坐标计算', () => {
    expect(annotationLength([0, 0], [30, 40])).toBe(50)
  })

  it('添加标注后追加到文档，且不改动原文档', () => {
    const document = emptyDocument()

    const result = addAnnotation(document, annotation)

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.document.annotations).toEqual([annotation])
    expect(document.annotations).toBeUndefined()
  })

  it('名称为空时拒绝', () => {
    expect(addAnnotation(emptyDocument(), { ...annotation, label: '  ' })).toEqual({
      ok: false,
      error: '标注名称不能为空',
    })
  })

  it('两端点重合时拒绝', () => {
    expect(addAnnotation(emptyDocument(), { ...annotation, to: [0, 0] })).toEqual({
      ok: false,
      error: '标注长度必须大于 0',
    })
  })

  it('移动标注端点', () => {
    const added = addAnnotation(emptyDocument(), annotation)
    expect(added.ok).toBe(true)
    if (!added.ok) return

    const moved = moveAnnotationPoint(added.document, 'a-1', 'to', [0, 150])

    expect(moved.ok).toBe(true)
    if (!moved.ok) return
    expect(moved.document.annotations?.[0]).toEqual({ ...annotation, to: [0, 150] })
  })

  it('按 id 删除标注', () => {
    const added = addAnnotation(emptyDocument(), annotation)
    expect(added.ok).toBe(true)
    if (!added.ok) return

    const removed = removeAnnotation(added.document, 'a-1')

    expect(removed.ok).toBe(true)
    if (!removed.ok) return
    expect(removed.document.annotations).toEqual([])
  })

  it('操作不存在的标注时拒绝', () => {
    expect(moveAnnotationPoint(emptyDocument(), 'a-9', 'to', [0, 1])).toEqual({
      ok: false,
      error: '标注不存在',
    })
    expect(removeAnnotation(emptyDocument(), 'a-9')).toEqual({ ok: false, error: '标注不存在' })
  })
})
