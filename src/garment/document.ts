/** 版片文档：编辑态的纯数据，和渲染态的 Prefab 分离。 */

/** 版片文档：编辑态的纯数据，和渲染态的 Prefab 分离。 */

export type Vec2 = readonly [number, number]

/** 版片在体型代理上的槽位，决定解析映射使用的曲面。 */
export type PieceSlot = 'body' | 'sleeve' | 'skirt'

export interface BodyMeasurements {
  height: number
  bust: number
  waist: number
  hip: number
  shoulderWidth: number
}

/** 轮廓段：从上一段的终点出发。 */
export type OutlineSegment =
  | { type: 'line'; to: Vec2 }
  | { type: 'quadratic'; control: Vec2; to: Vec2 }
  | { type: 'arc'; center: Vec2; to: Vec2; clockwise?: boolean }

/** 闭合轮廓：从 start 出发，逐段走回 start。 */
export interface Outline {
  start: Vec2
  segments: readonly OutlineSegment[]
}

/** 省道：从版片内部挖掉的楔形。 */
export interface Dart {
  apex: Vec2
  left: Vec2
  right: Vec2
}

export interface SeamAllowance {
  width: number
  visible: boolean
}

/** 内部线：版片内部的对位线，只参与 2D 显示与导出。 */
export interface InternalLine {
  id: string
  from: Vec2
  to: Vec2
}

/** 对位剪口：落在轮廓上的标记点，渲染时按相邻边法线画短刻度。 */
export interface Notch {
  id: string
  at: Vec2
}

/** 版片在槽位上的摆放：绕槽位轴旋转（弧度），用于区分前后片、左右袖。 */
export interface Placement {
  rotate?: number
}

/** 版片：一块封闭的平面样板，单位为毫米。 */
export interface PatternPiece {
  id: string
  name: string
  slot: PieceSlot
  placement?: Placement
  outline: Outline
  holes?: readonly Outline[]
  darts?: readonly Dart[]
  seamAllowance?: SeamAllowance
  internalLines?: readonly InternalLine[]
  notches?: readonly Notch[]
}

/** 缝合边：引用版片采样轮廓上的顶点索引区间（首尾含端点，可跨 0 环绕）。 */
export interface SeamEdge {
  pieceId: string
  startVertex: number
  endVertex: number
}

/** 缝合关系：两条边的配对，方向由顶点区间决定，可用 reversed 翻转另一侧。 */
export interface Seam {
  id: string
  a: SeamEdge
  b: SeamEdge
  reversed?: boolean
  /** 允许的两侧长度差，单位毫米。 */
  tolerance: number
}

/** 尺寸标注：文档级的两端点标注，长度由坐标算出。 */
export interface Annotation {
  id: string
  label: string
  from: Vec2
  to: Vec2
}

/** 当前版片文档 schema 版本；迁移与校验都以它为准。 */
export const GARMENT_SCHEMA_VERSION = 5

export interface GarmentDocument {
  version: typeof GARMENT_SCHEMA_VERSION
  body: BodyMeasurements
  pieces: readonly PatternPiece[]
  seams?: readonly Seam[]
  annotations?: readonly Annotation[]
}

/** 文档级编辑结果：成功给出新引用，失败给出给用户看的中文提示。 */
export type DocumentEditResult =
  | { readonly ok: true; readonly document: GarmentDocument }
  | { readonly ok: false; readonly error: string }
