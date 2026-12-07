import { bodyPresets } from './body'
import {
  GARMENT_SCHEMA_VERSION,
  type BodyMeasurements,
  type GarmentDocument,
  type Outline,
  type PieceSlot,
  type Vec2,
} from './document'

/** 体型参数的必填字段，类型上必须与 BodyMeasurements 一致。 */
const BODY_FIELDS = [
  'height',
  'bust',
  'waist',
  'hip',
  'shoulderWidth',
] as const satisfies readonly (keyof BodyMeasurements)[]

/** 合法的版片槽位；新增槽位时编译器会要求同步这里。 */
const PIECE_SLOTS: Record<PieceSlot, true> = { body: true, sleeve: true, skirt: true }

/** 把版片文档序列化成可持久化的 JSON 文本；先校验再输出。 */
export function serializeGarment(document: GarmentDocument): string {
  return JSON.stringify(validateGarment(document))
}

/** 从持久化文本加载版片文档：解析、迁移到当前版本并校验。 */
export function deserializeGarment(text: string): GarmentDocument {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (error) {
    throw new Error(`版片文档不是合法的 JSON：${(error as Error).message}`)
  }
  return migrateGarment(raw)
}

/** 把任意版本的原始版片数据迁移到当前版本并校验。 */
function migrateGarment(raw: unknown): GarmentDocument {
  let document = asRecord(raw, '版片文档')
  let version = readVersion(document)

  if (version > GARMENT_SCHEMA_VERSION) {
    throw new Error(`版片文档版本 ${version} 高于当前支持的版本 ${GARMENT_SCHEMA_VERSION}`)
  }

  while (version < GARMENT_SCHEMA_VERSION) {
    document = MIGRATIONS[version](document)
    version = readVersion(document)
  }

  return validateGarment(document)
}

type RawDocument = Record<string, unknown>
type Migration = (document: RawDocument) => RawDocument

/** 逐版本迁移，每步只处理相邻两个版本之间的差异。 */
const MIGRATIONS: Record<number, Migration> = {
  1: migrateV1ToV2,
  2: migrateV2ToV3,
  3: migrateV3ToV4,
  4: migrateV4ToV5,
}

/** v1：折线点列轮廓 → v2：段式轮廓。 */
function migrateV1ToV2(document: RawDocument): RawDocument {
  const pieces = readArray(document.pieces, 'pieces', '版片文档').map((piece) => {
    const record = asRecord(piece, '版片')
    return { ...record, outline: pointsToOutline(record.outline) }
  })
  return { ...document, version: 2, pieces }
}

/** v2 → v3：补默认体型代理与版片槽位。 */
function migrateV2ToV3(document: RawDocument): RawDocument {
  const pieces = readArray(document.pieces, 'pieces', '版片文档').map((piece) => ({
    ...asRecord(piece, '版片'),
    slot: 'body' satisfies PieceSlot,
  }))
  const body = document.body ?? { ...bodyPresets.M }
  return { ...document, version: 3, body, pieces }
}

/** v3 → v4：补缝合关系字段（可选，缺省即无缝合）。 */
function migrateV3ToV4(document: RawDocument): RawDocument {
  return { ...document, version: 4 }
}

/** v4 → v5：内部线、剪口与尺寸标注都是可选字段，旧文档原样升级。 */
function migrateV4ToV5(document: RawDocument): RawDocument {
  return { ...document, version: 5 }
}

/** 把 v1 的闭合点列转成从首点出发、走回首点的段式轮廓。 */
function pointsToOutline(value: unknown): Outline {
  if (!Array.isArray(value)) {
    throw new Error('版片轮廓必须是点数组')
  }

  const points = value.map((point, index) => readVec2(point, `轮廓第 ${index} 个点`))
  const deduped = samePoint(points[0], points[points.length - 1]) ? points.slice(0, -1) : points
  if (deduped.length < 3) {
    throw new Error('版片轮廓至少需要 3 个点')
  }

  const start = deduped[0]

  return {
    start,
    segments: [
      ...deduped.slice(1).map((to) => ({ type: 'line' as const, to })),
      { type: 'line' as const, to: start },
    ],
  }
}

function samePoint(a: Vec2, b: Vec2): boolean {
  return a[0] === b[0] && a[1] === b[1]
}

/** 校验并原样返回当前版本的版片文档。 */
function validateGarment(value: unknown): GarmentDocument {
  const document = asRecord(value, '版片文档')
  const version = readVersion(document)
  if (version !== GARMENT_SCHEMA_VERSION) {
    throw new Error(`版片文档版本 ${version} 无法直接加载`)
  }

  validateBody(document.body)
  readArray(document.pieces, 'pieces', '版片文档').forEach(validatePiece)
  if (document.seams !== undefined) {
    readArray(document.seams, 'seams', '版片文档').forEach(validateSeam)
  }
  if (document.annotations !== undefined) {
    readArray(document.annotations, 'annotations', '版片文档').forEach(validateAnnotation)
  }

  return document as unknown as GarmentDocument
}

function validateBody(value: unknown): void {
  const body = asRecord(value, '版片文档的体型参数')
  for (const key of BODY_FIELDS) {
    readNumber(body[key], `体型参数 ${key}`)
  }
}

function validatePiece(value: unknown): void {
  const piece = asRecord(value, '版片')
  const id = readId(piece.id, '版片')
  if (typeof piece.name !== 'string') throw new Error(`版片 ${id} 缺少 name`)
  if (!isPieceSlot(piece.slot)) {
    throw new Error(`版片 ${id} 的 slot 非法：${String(piece.slot)}`)
  }

  validateOutline(piece.outline, `版片 ${id} 的轮廓`)

  if (piece.holes !== undefined) {
    readArray(piece.holes, 'holes', `版片 ${id}`).forEach((hole, index) =>
      validateOutline(hole, `版片 ${id} 的第 ${index} 个孔洞`),
    )
  }
  if (piece.darts !== undefined) {
    readArray(piece.darts, 'darts', `版片 ${id}`).forEach((dart, index) => {
      const record = asRecord(dart, `版片 ${id} 的第 ${index} 个省道`)
      readVec2(record.apex, `版片 ${id} 的第 ${index} 个省道顶点`)
      readVec2(record.left, `版片 ${id} 的第 ${index} 个省道左端`)
      readVec2(record.right, `版片 ${id} 的第 ${index} 个省道右端`)
    })
  }
  if (piece.seamAllowance !== undefined) {
    const allowance = asRecord(piece.seamAllowance, `版片 ${id} 的缝份`)
    if (readNumber(allowance.width, `版片 ${id} 的缝份宽度`) < 0) {
      throw new Error(`版片 ${id} 的缝份宽度不能为负`)
    }
    if (typeof allowance.visible !== 'boolean') {
      throw new Error(`版片 ${id} 的缝份可见性必须是布尔值`)
    }
  }
  if (piece.placement !== undefined) {
    const placement = asRecord(piece.placement, `版片 ${id} 的摆放`)
    if (placement.rotate !== undefined) readNumber(placement.rotate, `版片 ${id} 的摆放旋转量`)
  }
  if (piece.internalLines !== undefined) {
    readArray(piece.internalLines, 'internalLines', `版片 ${id}`).forEach((line, index) => {
      const record = asRecord(line, `版片 ${id} 的第 ${index} 条内部线`)
      readId(record.id, `版片 ${id} 的第 ${index} 条内部线`)
      readVec2(record.from, `版片 ${id} 的第 ${index} 条内部线起点`)
      readVec2(record.to, `版片 ${id} 的第 ${index} 条内部线终点`)
    })
  }
  if (piece.notches !== undefined) {
    readArray(piece.notches, 'notches', `版片 ${id}`).forEach((notch, index) => {
      const record = asRecord(notch, `版片 ${id} 的第 ${index} 个剪口`)
      readId(record.id, `版片 ${id} 的第 ${index} 个剪口`)
      readVec2(record.at, `版片 ${id} 的第 ${index} 个剪口位置`)
    })
  }
}

function validateAnnotation(value: unknown): void {
  const annotation = asRecord(value, '标注')
  const id = readId(annotation.id, '标注')
  if (typeof annotation.label !== 'string' || annotation.label.trim() === '') {
    throw new Error('标注名称不能为空')
  }
  readVec2(annotation.from, `标注 ${id} 的起点`)
  readVec2(annotation.to, `标注 ${id} 的终点`)
}

function validateOutline(value: unknown, label: string): void {
  const outline = asRecord(value, label)
  const start = readVec2(outline.start, `${label}的起点`)
  const segments = readArray(outline.segments, 'segments', label)
  if (segments.length === 0) throw new Error(`${label}至少要有一段`)

  let end: Vec2 | undefined
  segments.forEach((segment, index) => {
    const record = asRecord(segment, `${label}的第 ${index} 段`)
    const toLabel = `${label}的第 ${index} 段终点`
    switch (record.type) {
      case 'line':
        end = readVec2(record.to, toLabel)
        break
      case 'quadratic':
        readVec2(record.control, `${label}的第 ${index} 段控制点`)
        end = readVec2(record.to, toLabel)
        break
      case 'arc':
        readVec2(record.center, `${label}的第 ${index} 段圆心`)
        end = readVec2(record.to, toLabel)
        if (record.clockwise !== undefined && typeof record.clockwise !== 'boolean') {
          throw new Error(`${label}的第 ${index} 段方向必须是布尔值`)
        }
        break
      default:
        throw new Error(`${label}的第 ${index} 段类型非法：${String(record.type)}`)
    }
  })

  if (!end || !samePoint(start, end)) {
    throw new Error(`${label}必须闭合：最后一段没有回到起点`)
  }
}

function validateSeam(value: unknown): void {
  const seam = asRecord(value, '缝合关系')
  const id = readId(seam.id, '缝合关系')

  validateSeamEdge(seam.a, `缝合 ${id} 的 a 侧`)
  validateSeamEdge(seam.b, `缝合 ${id} 的 b 侧`)
  if (seam.reversed !== undefined && typeof seam.reversed !== 'boolean') {
    throw new Error(`缝合 ${id} 的方向标记必须是布尔值`)
  }
  if (readNumber(seam.tolerance, `缝合 ${id} 的容差`) < 0) {
    throw new Error(`缝合 ${id} 的容差不能为负`)
  }
}

function validateSeamEdge(value: unknown, label: string): void {
  const edge = asRecord(value, label)
  if (typeof edge.pieceId !== 'string' || edge.pieceId === '') {
    throw new Error(`${label}缺少版片引用`)
  }
  for (const key of ['startVertex', 'endVertex'] as const) {
    const index = readNumber(edge[key], `${label}的${key === 'startVertex' ? '起点' : '终点'}索引`)
    if (!Number.isInteger(index) || index < 0) {
      throw new Error(`${label}的${key === 'startVertex' ? '起点' : '终点'}索引必须是非负整数`)
    }
  }
}

function isPieceSlot(value: unknown): value is PieceSlot {
  return typeof value === 'string' && PIECE_SLOTS[value as PieceSlot] === true
}

function asRecord(value: unknown, label: string): RawDocument {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`${label}必须是对象`)
  }
  return value as RawDocument
}

function readArray(value: unknown, key: string, label: string): unknown[] {
  if (!Array.isArray(value)) throw new Error(`${label}的 ${key} 必须是数组`)
  return value
}

function readId(value: unknown, label: string): string {
  if (typeof value !== 'string' || value === '') throw new Error(`${label}缺少 id`)
  return value
}

function readVersion(value: RawDocument): number {
  const version = value.version
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
    throw new Error(`版片文档缺少合法的 schema 版本号：${String(version)}`)
  }
  return version
}

function readNumber(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`${label}必须是有限数字：${String(value)}`)
  }
  return value
}

function readVec2(value: unknown, label: string): Vec2 {
  if (!Array.isArray(value) || value.length !== 2) {
    throw new Error(`${label}必须是两个数字组成的坐标`)
  }
  return [readNumber(value[0], label), readNumber(value[1], label)]
}
