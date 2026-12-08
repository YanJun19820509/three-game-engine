import { describe, expect, it } from 'vitest'
import {
  bodyPresets,
  buildPieceGroups,
  compareMeasurements,
  compileGarment,
  measureGarment,
  pieceAtTriangle,
  type GarmentDocument,
  type Outline,
  type PatternPiece,
  type PieceSlot,
} from './index'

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

function pieceOf(
  id: string,
  name: string,
  outline: Outline,
  slot: PieceSlot = 'body',
): PatternPiece {
  return { id, name, slot, outline }
}

function documentOf(pieces: readonly PatternPiece[]): GarmentDocument {
  return { version: 5, body: bodyPresets.M, pieces }
}

describe('验版：分色分组', () => {
  const document = documentOf([
    pieceOf('front', '前片', rectangle(100, 200)),
    pieceOf('back', '后片', rectangle(100, 200)),
  ])

  it('按版片把三角面切成连续分组并覆盖全部索引', () => {
    const mesh = compileGarment(document, { flat: true })

    const groups = buildPieceGroups(mesh)

    expect(groups.map((group) => group.pieceId)).toEqual(['front', 'back'])
    expect(groups[0].start).toBe(0)
    expect(groups[0].count).toBe(6)
    expect(groups.reduce((sum, group) => sum + group.count, 0)).toBe(mesh.indices.length)
  })
})

describe('验版：面片溯源', () => {
  const document = documentOf([
    pieceOf('front', '前片', rectangle(100, 200)),
    pieceOf('back', '后片', rectangle(100, 200)),
  ])
  const mesh = compileGarment(document, { flat: true })

  it('三角面索引可反查版片 ID', () => {
    expect(pieceAtTriangle(mesh, 0)).toBe('front')
    expect(pieceAtTriangle(mesh, mesh.pieceIds.length - 1)).toBe('back')
  })

  it('越界三角面返回 null', () => {
    expect(pieceAtTriangle(mesh, mesh.pieceIds.length)).toBeNull()
  })
})

describe('验版：实测尺寸', () => {
  const document = documentOf([
    pieceOf('body', '衣身', rectangle(100, 200), 'body'),
    pieceOf('sleeve', '袖片', rectangle(60, 40), 'sleeve'),
  ])
  const mesh = compileGarment(document, { flat: true })

  it('衣长取 body 片高度，袖长取 sleeve 片长轴', () => {
    const measurements = measureGarment(mesh, document)

    expect(measurements.length).toBeCloseTo(200)
    expect(measurements.sleeve).toBeCloseTo(60)
  })

  it('胸围与摆围按截面凸包周长测量', () => {
    const measurements = measureGarment(mesh, document)

    expect(measurements.bust).toBeCloseTo(200)
    expect(measurements.hem).toBeCloseTo(200)
  })

  it('裙片计入衣长与摆围', () => {
    const skirtDocument = documentOf([
      pieceOf('skirt', '裙片', rectangle(100, 150), 'skirt'),
    ])
    const skirtMesh = compileGarment(skirtDocument, { flat: true })

    const measurements = measureGarment(skirtMesh, skirtDocument)

    expect(measurements.length).toBeCloseTo(150)
    expect(measurements.hem).toBeCloseTo(200)
  })
})

describe('验版：标注对比', () => {
  it('只对比能识别的标注，并给出差值', () => {
    const rows = compareMeasurements(
      { length: 200, bust: 210, sleeve: 60, hem: 220 },
      [
        { id: 'a-1', label: '衣长', from: [0, 0], to: [0, 200] },
        { id: 'a-2', label: '胸围', from: [0, 0], to: [0, 204] },
        { id: 'a-3', label: '领围', from: [0, 0], to: [50, 0] },
      ],
    )

    expect(rows).toEqual([
      { label: '衣长', measured: 200, annotated: 200, delta: 0 },
      { label: '胸围', measured: 210, annotated: 204, delta: 6 },
    ])
  })
})
