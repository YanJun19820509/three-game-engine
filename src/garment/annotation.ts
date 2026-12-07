import type { Annotation, DocumentEditResult, GarmentDocument, Vec2 } from './document'

/** 标注最小长度，低于它视为两端点重合。 */
const MIN_LENGTH = 1e-6

/** 两端点之间的实测长度，单位与版片坐标一致（毫米）。 */
export function annotationLength(from: Vec2, to: Vec2): number {
  return Math.hypot(to[0] - from[0], to[1] - from[1])
}

/** 添加尺寸标注。 */
export function addAnnotation(
  document: GarmentDocument,
  annotation: Annotation,
): DocumentEditResult {
  if (annotation.label.trim() === '') return { ok: false, error: '标注名称不能为空' }
  if (annotationLength(annotation.from, annotation.to) < MIN_LENGTH) {
    return { ok: false, error: '标注长度必须大于 0' }
  }

  return { ok: true, document: { ...document, annotations: [...(document.annotations ?? []), annotation] } }
}

/** 拖动标注的某一端。 */
export function moveAnnotationPoint(
  document: GarmentDocument,
  id: string,
  end: 'from' | 'to',
  to: Vec2,
): DocumentEditResult {
  const annotations = document.annotations ?? []
  const index = annotations.findIndex((annotation) => annotation.id === id)
  if (index < 0) return { ok: false, error: '标注不存在' }

  const next = { ...annotations[index], [end]: to }
  if (annotationLength(next.from, next.to) < MIN_LENGTH) {
    return { ok: false, error: '标注长度必须大于 0' }
  }

  const updated = [...annotations]
  updated[index] = next
  return { ok: true, document: { ...document, annotations: updated } }
}

/** 按 id 删除标注。 */
export function removeAnnotation(document: GarmentDocument, id: string): DocumentEditResult {
  const annotations = document.annotations ?? []
  if (!annotations.some((annotation) => annotation.id === id)) {
    return { ok: false, error: '标注不存在' }
  }

  return {
    ok: true,
    document: { ...document, annotations: annotations.filter((annotation) => annotation.id !== id) },
  }
}
