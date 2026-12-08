import { describe, expect, it } from 'vitest'
import {
  COMPILE_BUDGET,
  bodyPresets,
  budgetWarnings,
  compileGarment,
  compileIncremental,
  type GarmentDocument,
  type Outline,
  type PatternPiece,
} from './index'

const rectangle: Outline = {
  start: [0, 0],
  segments: [
    { type: 'line', to: [100, 0] },
    { type: 'line', to: [100, 60] },
    { type: 'line', to: [0, 60] },
    { type: 'line', to: [0, 0] },
  ],
}

const narrow: Outline = {
  start: [0, 0],
  segments: [
    { type: 'line', to: [80, 0] },
    { type: 'line', to: [80, 60] },
    { type: 'line', to: [0, 60] },
    { type: 'line', to: [0, 0] },
  ],
}

function pieceOf(id: string, name: string, outline: Outline = rectangle): PatternPiece {
  return { id, name, slot: 'body', outline }
}

function documentOf(pieces: readonly PatternPiece[]): GarmentDocument {
  return { version: 5, body: bodyPresets.M, pieces }
}

/** 只比较对渲染有影响的四个数组与缝合索引。 */
function expectSameMesh(actual: ReturnType<typeof compileGarment>, expected: ReturnType<typeof compileGarment>) {
  expect(actual.positions).toEqual(expected.positions)
  expect(actual.indices).toEqual(expected.indices)
  expect(actual.normals).toEqual(expected.normals)
  expect(actual.coordinates).toEqual(expected.coordinates)
  expect(actual.pieceIds).toEqual(expected.pieceIds)
  expect(actual.seams).toEqual(expected.seams)
}

describe('增量重建：等价性', () => {
  it('改一个版片后只重建该片，其余块复用且网格与整体重建一致', () => {
    const pieces = [pieceOf('a', 'A'), pieceOf('b', 'B'), pieceOf('c', 'C')]
    const first = compileIncremental(documentOf(pieces))
    const blocksBefore = first.cache.blocks

    const nextPieces = [pieces[0], pieceOf('b', 'B', narrow), pieces[2]]
    const nextDocument = documentOf(nextPieces)
    const second = compileIncremental(nextDocument, first.cache)

    expect(second.rebuilt).toEqual(['b'])
    expect(second.cache.blocks.get('a')).toBe(blocksBefore.get('a'))
    expect(second.cache.blocks.get('c')).toBe(blocksBefore.get('c'))
    expect(second.cache.blocks.get('b')).not.toBe(blocksBefore.get('b'))
    expectSameMesh(second.mesh, compileGarment(nextDocument))
  })

  it('只改缝合关系时不重建任何版片', () => {
    const document = documentOf([pieceOf('a', 'A'), pieceOf('b', 'B')])
    const first = compileIncremental(document)

    const seamed: GarmentDocument = {
      ...document,
      seams: [
        {
          id: 'seam-1',
          a: { pieceId: 'a', startVertex: 0, endVertex: 1 },
          b: { pieceId: 'b', startVertex: 0, endVertex: 1 },
          tolerance: 10,
        },
      ],
    }
    const second = compileIncremental(seamed, first.cache)

    expect(second.rebuilt).toEqual([])
    expect(second.mesh.seams).toHaveLength(1)
    expectSameMesh(second.mesh, compileGarment(seamed))
  })

  it('改动与缝合相连的版片时只重建该片且网格一致', () => {
    const [a, b, c] = [pieceOf('a', 'A'), pieceOf('b', 'B'), pieceOf('c', 'C')]
    const base: GarmentDocument = {
      ...documentOf([a, b, c]),
      seams: [
        {
          id: 'seam-1',
          a: { pieceId: 'a', startVertex: 0, endVertex: 1 },
          b: { pieceId: 'b', startVertex: 0, endVertex: 1 },
          tolerance: 30,
        },
      ],
    }
    const first = compileIncremental(base)

    const changed: GarmentDocument = {
      ...base,
      pieces: [pieceOf('a', 'A', narrow), b, c],
    }
    const second = compileIncremental(changed, first.cache)

    expect(second.rebuilt).toEqual(['a'])
    expect(second.mesh.seams).toHaveLength(1)
    expectSameMesh(second.mesh, compileGarment(changed))
  })

  it('30 版片规模内整体与局部重建都在预算内', () => {
    const pieces = Array.from({ length: 30 }, (_, index) =>
      pieceOf(`piece-${index + 1}`, `P${index + 1}`),
    )
    const document = documentOf(pieces)

    const fullStart = performance.now()
    const full = compileIncremental(document)
    const fullMs = performance.now() - fullStart

    const changed = documentOf([pieceOf('piece-1', 'P1', narrow), ...pieces.slice(1)])
    const localStart = performance.now()
    const local = compileIncremental(changed, full.cache)
    const localMs = performance.now() - localStart

    expect(local.rebuilt).toEqual(['piece-1'])
    expect(fullMs).toBeLessThan(COMPILE_BUDGET.fullMs)
    expect(localMs).toBeLessThan(COMPILE_BUDGET.localMs)
    expect(
      budgetWarnings({
        pieceCount: 30,
        triangleCount: local.mesh.indices.length / 3,
        rebuiltPieces: local.rebuilt.length,
        elapsedMs: localMs,
      }),
    ).toEqual([])
  })

  it('交换版片顺序时复用块但网格仍与整体重建一致', () => {
    const [a, b] = [pieceOf('a', 'A'), pieceOf('b', 'B')]
    const first = compileIncremental(documentOf([a, b]))

    const swapped = documentOf([b, a])
    const second = compileIncremental(swapped, first.cache)

    expect(second.rebuilt).toEqual([])
    expectSameMesh(second.mesh, compileGarment(swapped))
  })

  it('体型变化时整体重建', () => {
    const document = documentOf([pieceOf('a', 'A'), pieceOf('b', 'B')])
    const first = compileIncremental(document)

    const chubbier = { ...document, body: bodyPresets.L }
    const second = compileIncremental(chubbier, first.cache)

    expect(second.rebuilt).toEqual(['a', 'b'])
    expectSameMesh(second.mesh, compileGarment(chubbier))
  })

  it('删除版片后缓存不再保留它', () => {
    const [a, b] = [pieceOf('a', 'A'), pieceOf('b', 'B')]
    const first = compileIncremental(documentOf([a, b]))

    const second = compileIncremental(documentOf([a]), first.cache)

    expect([...second.cache.blocks.keys()]).toEqual(['a'])
    expect(second.rebuilt).toEqual([])
  })

  it('flat 选项变化时整体重建', () => {
    const document = documentOf([pieceOf('a', 'A')])
    const first = compileIncremental(document)

    const flat = compileIncremental(document, first.cache, { flat: true })

    expect(flat.rebuilt).toEqual(['a'])
    expectSameMesh(flat.mesh, compileGarment(document, { flat: true }))
  })
})

describe('增量重建：预算告警', () => {
  const base = { pieceCount: 2, triangleCount: 100, rebuiltPieces: 1, elapsedMs: 10 }

  it('未超预算时没有告警', () => {
    expect(budgetWarnings(base)).toEqual([])
  })

  it('版片数量超限时告警', () => {
    expect(budgetWarnings({ ...base, pieceCount: 31 })).toEqual([
      '版片数量 31 超过预算 30',
    ])
  })

  it('三角面数超限时告警', () => {
    expect(budgetWarnings({ ...base, triangleCount: 50001 })).toEqual([
      '三角面 50001 超过预算 50000',
    ])
  })

  it('局部重建超时告警', () => {
    expect(budgetWarnings({ ...base, elapsedMs: 150 })).toEqual([
      '局部重建 150ms 超过预算 100ms',
    ])
  })

  it('整体重建超时告警', () => {
    expect(
      budgetWarnings({ pieceCount: 2, triangleCount: 100, rebuiltPieces: 2, elapsedMs: 1200 }),
    ).toEqual(['整体重建 1200ms 超过预算 1000ms'])
  })
})
