import { annotationLength } from './annotation'
import { sampleOutline, seamAllowanceOutline } from './compile'
import type { GarmentDocument, PatternPiece, Vec2 } from './document'
import { nearestOutlineHit } from './editor'

/** 导出页四周留白，单位毫米。 */
const MARGIN = 20

/** 剪口刻度半长，单位毫米。 */
const NOTCH_HALF = 4

/** 标注文字字号，单位毫米（约 11pt）。 */
const TEXT_SIZE = 4

/** 打印样式：一律描边、不填充，保证纸样线条清晰且不糊成黑块。 */
const OUTLINE_STYLE = 'fill="none" stroke="#111" stroke-width="0.5"'
const DART_STYLE = 'fill="none" stroke="#111" stroke-width="0.4"'
const ALLOWANCE_STYLE = 'fill="none" stroke="#888" stroke-width="0.3" stroke-dasharray="2 1"'
const INTERNAL_LINE_STYLE = 'stroke="#555" stroke-width="0.3" stroke-dasharray="2 1"'
const NOTCH_STYLE = 'stroke="#111" stroke-width="0.4"'
const ANNOTATION_STYLE = 'stroke="#0f766e" stroke-width="0.3"'

export interface SvgExportResult {
  svg: string
  /** 页面宽度，单位毫米（与文档坐标一致，保证 1:1 打印）。 */
  width: number
  height: number
}

interface Bounds {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

/** 把版片文档导出为 1:1 毫米尺寸的 SVG，可直接在浏览器打开打印。 */
export function buildSvg(document: GarmentDocument): SvgExportResult {
  const allowances = document.pieces.map((piece) => {
    const width = visibleSeamAllowanceWidth(piece)
    return width === null ? null : seamAllowanceOutline(piece.outline, width)
  })
  const points = [
    ...document.pieces.flatMap((piece) => [
      ...sampleOutline(piece.outline),
      ...(piece.holes ?? []).flatMap((hole) => sampleOutline(hole)),
    ]),
    ...allowances.flatMap((outline) => outline ?? []),
    ...(document.annotations ?? []).flatMap((annotation) => [annotation.from, annotation.to]),
  ]
  const bounds = boundsOf(points)

  const width = bounds.maxX - bounds.minX + MARGIN * 2
  const height = bounds.maxY - bounds.minY + MARGIN * 2
  const minX = bounds.minX - MARGIN
  const minY = bounds.minY - MARGIN

  const pieces = joinMarkup([
    ...document.pieces.map(
      (piece) =>
        `<polygon points="${polygonPoints(sampleOutline(piece.outline))}" ${OUTLINE_STYLE}/>`,
    ),
    ...document.pieces.flatMap((piece) =>
      (piece.holes ?? []).map(
        (hole) => `<polygon points="${polygonPoints(sampleOutline(hole))}" ${OUTLINE_STYLE}/>`,
      ),
    ),
    ...document.pieces.flatMap((piece) =>
      (piece.darts ?? []).map(
        (dart) =>
          `<polygon points="${polygonPoints([dart.left, dart.right, dart.apex])}" ${DART_STYLE}/>`,
      ),
    ),
  ])
  const seamAllowance = joinMarkup(
    allowances.map(
      (outline) => outline && `<polygon points="${polygonPoints(outline)}" ${ALLOWANCE_STYLE}/>`,
    ),
  )
  const internalLines = joinMarkup(
    document.pieces.flatMap((piece) =>
      (piece.internalLines ?? []).map(
        (line) =>
          `<line x1="${formatMm(line.from[0])}" y1="${formatMm(line.from[1])}" x2="${formatMm(line.to[0])}" y2="${formatMm(line.to[1])}" ${INTERNAL_LINE_STYLE}/>`,
      ),
    ),
  )
  const notches = joinMarkup(
    document.pieces.flatMap((piece) =>
      (piece.notches ?? []).map((notch) => {
        const { normal } = nearestOutlineHit(piece.outline, notch.at)
        return `<line x1="${formatMm(notch.at[0] - normal[0] * NOTCH_HALF)}" y1="${formatMm(notch.at[1] - normal[1] * NOTCH_HALF)}" x2="${formatMm(notch.at[0] + normal[0] * NOTCH_HALF)}" y2="${formatMm(notch.at[1] + normal[1] * NOTCH_HALF)}" ${NOTCH_STYLE}/>`
      }),
    ),
  )
  const annotations = joinMarkup(
    (document.annotations ?? []).map((annotation) => {
      const midX = (annotation.from[0] + annotation.to[0]) / 2
      const midY = (annotation.from[1] + annotation.to[1]) / 2
      const length = Math.round(annotationLength(annotation.from, annotation.to))
      return [
        `<line x1="${formatMm(annotation.from[0])}" y1="${formatMm(annotation.from[1])}" x2="${formatMm(annotation.to[0])}" y2="${formatMm(annotation.to[1])}" ${ANNOTATION_STYLE}/>`,
        `<text x="${formatMm(midX)}" y="${formatMm(midY - TEXT_SIZE / 2)}" font-size="${TEXT_SIZE}" fill="#0f766e" text-anchor="middle">${escapeXml(annotation.label)} ${length}mm</text>`,
      ].join('\n')
    }),
  )

  const layers: Array<{ id: string; content: string }> = [
    { id: 'layer-pieces', content: pieces },
    { id: 'layer-seam-allowance', content: seamAllowance },
    { id: 'layer-internal-lines', content: internalLines },
    { id: 'layer-notches', content: notches },
    { id: 'layer-annotations', content: annotations },
  ]

  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${formatMm(width)}mm" height="${formatMm(height)}mm" viewBox="${formatMm(minX)} ${formatMm(minY)} ${formatMm(width)} ${formatMm(height)}">`,
    ...layers.map((layer) => `<g id="${layer.id}">${layer.content}</g>`),
    '</svg>',
  ].join('\n')

  return { svg, width, height }
}

/** 版片可见缝份的宽度；不可见或宽度非正时返回 null。 */
function visibleSeamAllowanceWidth(piece: PatternPiece): number | null {
  const allowance = piece.seamAllowance
  if (!allowance || !allowance.visible || allowance.width <= 0) return null
  return allowance.width
}

function boundsOf(points: readonly Vec2[]): Bounds {
  if (points.length === 0) return { minX: 0, minY: 0, maxX: 0, maxY: 0 }

  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const [x, y] of points) {
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (y < minY) minY = y
    if (y > maxY) maxY = y
  }
  return { minX, minY, maxX, maxY }
}

function joinMarkup(parts: readonly (string | null | false)[]): string {
  return parts.filter((part): part is string => typeof part === 'string' && part !== '').join('\n')
}

/** 毫米数值输出固定保留到 0.001mm，避免浮点尾数进 SVG。 */
function formatMm(value: number): string {
  return String(Math.round(value * 1000) / 1000)
}

function polygonPoints(points: readonly Vec2[]): string {
  return points.map(([x, y]) => `${formatMm(x)},${formatMm(y)}`).join(' ')
}

function escapeXml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}
