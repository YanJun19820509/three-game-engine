import type { BodyProxy } from './body'
import type { PieceSlot, Vec2 } from './document'

export type Vec3 = [number, number, number]

export interface MappedVertex {
  position: Vec3
  normal: Vec3
}

/** 版片在平面上的位置基准，保证外形与孔洞/省道使用同一套映射。 */
export interface SlotFrame {
  centerX: number
  width: number
  minY: number
  height: number
}

/** 袖口收窄比例：以袖窿处周长为基准，袖口为其 60%。 */
const SLEEVE_TAPER = 0.6

export function createSlotFrame(points: readonly Vec2[]): SlotFrame {
  const xs = points.map(([x]) => x)
  const ys = points.map(([, y]) => y)
  return {
    centerX: (Math.min(...xs) + Math.max(...xs)) / 2,
    width: Math.max(Math.max(...xs) - Math.min(...xs), 1),
    minY: Math.min(...ys),
    height: Math.max(Math.max(...ys) - Math.min(...ys), 1),
  }
}

/** 按版片槽位把平面点解析映射到体型代理表面。 */
export function mapPieceToSlot(
  points: readonly Vec2[],
  slot: PieceSlot,
  proxy: BodyProxy,
  frame: SlotFrame = createSlotFrame(points),
  rotation = 0,
): MappedVertex[] {
  const rotate = (vertex: MappedVertex): MappedVertex =>
    rotation === 0
      ? vertex
      : {
          position: rotateAroundY(vertex.position, rotation),
          normal: normalize(rotateAroundY(vertex.normal, rotation)),
        }

  return points.map(([x, y]) => rotate(mapVertex(x, y, slot, proxy, frame)))
}

function mapVertex(
  x: number,
  y: number,
  slot: PieceSlot,
  proxy: BodyProxy,
  frame: SlotFrame,
): MappedVertex {
  if (slot === 'body') {
    const { halfWidth, halfDepth } = proxy.torso
    const angle = (x - frame.centerX) / halfWidth
    return {
      position: [halfWidth * Math.cos(angle), y, halfDepth * Math.sin(angle)],
      normal: normalize([Math.cos(angle) / halfWidth, 0, Math.sin(angle) / halfDepth]),
    }
  }

  if (slot === 'sleeve') {
    const topRadius = frame.width / (2 * Math.PI)
    const ratio = (y - frame.minY) / frame.height
    const radius = topRadius * (SLEEVE_TAPER + (1 - SLEEVE_TAPER) * ratio)
    const slope = (topRadius * (1 - SLEEVE_TAPER)) / frame.height
    const angle = (x - frame.centerX) / topRadius
    return {
      position: [proxy.sleeveOffsetX + radius * Math.cos(angle), y, radius * Math.sin(angle)],
      normal: normalize([Math.cos(angle), -slope, Math.sin(angle)]),
    }
  }

  const { topRadius, bottomRadius } = proxy.skirt
  const ratio = (y - frame.minY) / frame.height
  const radius = bottomRadius + (topRadius - bottomRadius) * ratio
  const slope = (topRadius - bottomRadius) / frame.height
  const angle = (x - frame.centerX) / radius
  return {
    position: [radius * Math.cos(angle), y, radius * Math.sin(angle)],
    normal: normalize([Math.cos(angle), -slope, Math.sin(angle)]),
  }
}

function rotateAroundY([x, y, z]: Vec3, angle: number): Vec3 {
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  return [x * cos + z * sin, y, -x * sin + z * cos]
}

function normalize(vector: Vec3): Vec3 {
  const length = Math.hypot(vector[0], vector[1], vector[2])
  if (length === 0) return [0, 0, 1]
  return [vector[0] / length, vector[1] / length, vector[2] / length]
}
