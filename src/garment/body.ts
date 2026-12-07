import type { BodyMeasurements } from './document'

export type BodyPreset = 'S' | 'M' | 'L'

/** 预设档位，单位为毫米。 */
export const bodyPresets: Record<BodyPreset, BodyMeasurements> = {
  S: { height: 1580, bust: 820, waist: 640, hip: 880, shoulderWidth: 370 },
  M: { height: 1650, bust: 880, waist: 700, hip: 930, shoulderWidth: 390 },
  L: { height: 1720, bust: 960, waist: 780, hip: 1000, shoulderWidth: 410 },
}

export interface BodyProxy {
  /** 躯干椭圆柱的横向/纵向半径与身高。 */
  torso: { halfWidth: number; halfDepth: number; height: number }
  /** 裙摆锥面：下摆按臀围、上口按腰围。 */
  skirt: { topRadius: number; bottomRadius: number }
  /** 袖槽位在躯干两侧的横向偏移。 */
  sleeveOffsetX: number
}

export function createBodyProxy(measurements: BodyMeasurements): BodyProxy {
  return {
    torso: {
      halfWidth: measurements.bust * 0.19,
      halfDepth: measurements.bust * 0.125,
      height: measurements.height,
    },
    skirt: {
      topRadius: measurements.waist / (2 * Math.PI),
      bottomRadius: measurements.hip / (2 * Math.PI),
    },
    sleeveOffsetX: measurements.shoulderWidth / 2,
  }
}
