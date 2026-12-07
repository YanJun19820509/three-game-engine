import { bodyPresets } from './body'
import type { GarmentDocument, Outline } from './document'

function rectangle(width: number, height: number): Outline {
  return {
    start: [0, 0],
    segments: [
      { type: 'line', to: [width, 0] },
      { type: 'line', to: [width, height] },
      { type: 'line', to: [0, height] },
      { type: 'line', to: [0, 0] },
    ],
  }
}

/** M1 验收用的硬编码基础 T 恤：前后片 + 左右袖，两条侧缝。 */
export function basicTee(): GarmentDocument {
  return {
    version: 5,
    body: bodyPresets.M,
    pieces: [
      {
        id: 'front',
        name: '前片',
        slot: 'body',
        placement: { rotate: Math.PI / 2 },
        outline: rectangle(500, 520),
      },
      {
        id: 'back',
        name: '后片',
        slot: 'body',
        placement: { rotate: -Math.PI / 2 },
        outline: rectangle(500, 520),
      },
      {
        id: 'sleeve-right',
        name: '右袖',
        slot: 'sleeve',
        placement: { rotate: 0 },
        outline: rectangle(300, 240),
      },
      {
        id: 'sleeve-left',
        name: '左袖',
        slot: 'sleeve',
        placement: { rotate: Math.PI },
        outline: rectangle(300, 240),
      },
    ],
    seams: [
      {
        id: 'side-right',
        a: { pieceId: 'front', startVertex: 1, endVertex: 2 },
        b: { pieceId: 'back', startVertex: 3, endVertex: 0 },
        reversed: true,
        tolerance: 20,
      },
      {
        id: 'side-left',
        a: { pieceId: 'front', startVertex: 3, endVertex: 0 },
        b: { pieceId: 'back', startVertex: 1, endVertex: 2 },
        reversed: true,
        tolerance: 20,
      },
    ],
  }
}
