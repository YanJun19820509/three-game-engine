import { describe, expect, it } from 'vitest'
import {
  addSeam,
  basicTee,
  bodyPresets,
  compileGarment,
  createBodyProxy,
  seamAllowanceOutline,
  type GarmentDocument,
  type Outline,
  type PatternPiece,
} from './index'

const FLAT = { flat: true } as const

function rectangleOutline(width = 100, height = 60): Outline {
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

function documentWith(piece: Partial<PatternPiece> = {}): GarmentDocument {
  return {
    version: 5,
    body: bodyPresets.M,
    pieces: [{ id: 'front', name: '前片', slot: 'body', outline: rectangleOutline(), ...piece }],
  }
}

/** 前片固定 100mm 宽、后片可变宽，用底边（顶点 0→1）建立一条缝合关系。 */
function twoPieceDocument(
  backWidth: number,
  options: { tolerance?: number; reversed?: boolean } = {},
): GarmentDocument {
  return {
    version: 5,
    body: bodyPresets.M,
    pieces: [
      { id: 'front', name: '前片', slot: 'body', outline: rectangleOutline(100, 200) },
      { id: 'back', name: '后片', slot: 'body', outline: rectangleOutline(backWidth, 200) },
    ],
    seams: [
      {
        id: 'side-seam',
        a: { pieceId: 'front', startVertex: 0, endVertex: 1 },
        b: { pieceId: 'back', startVertex: 0, endVertex: 1 },
        reversed: options.reversed,
        tolerance: options.tolerance ?? 10,
      },
    ],
  }
}

/** 左下角用四分之一圆弧倒圆的 100mm × 60mm 版片。 */
function curvedDocument(): GarmentDocument {
  return documentWith({
    outline: {
      start: [20, 0],
      segments: [
        { type: 'arc', center: [20, 20], to: [0, 20], clockwise: true },
        { type: 'line', to: [0, 60] },
        { type: 'line', to: [100, 60] },
        { type: 'line', to: [100, 0] },
        { type: 'line', to: [20, 0] },
      ],
    },
  })
}

function crossZ(a: number[], b: number[], c: number[]): number {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
}

function triangleArea(a: number[], b: number[], c: number[]): number {
  return Math.abs(crossZ(a, b, c)) / 2
}

function meshArea(mesh: ReturnType<typeof compileGarment>): number {
  let area = 0
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const [ia, ib, ic] = [mesh.indices[i], mesh.indices[i + 1], mesh.indices[i + 2]]
    area += triangleArea(
      [mesh.positions[ia * 3], mesh.positions[ia * 3 + 1]],
      [mesh.positions[ib * 3], mesh.positions[ib * 3 + 1]],
      [mesh.positions[ic * 3], mesh.positions[ic * 3 + 1]],
    )
  }
  return area
}

describe('compileGarment', () => {
  it('把矩形版片编译成平面三角网格', () => {
    const mesh = compileGarment(documentWith(), FLAT)

    expect(mesh.positions).toHaveLength(12)
    expect(mesh.indices).toHaveLength(6)
    expect(mesh.normals).toHaveLength(12)

    for (let i = 0; i < mesh.positions.length; i += 3) {
      expect(mesh.positions[i + 2]).toBe(0)
    }
    for (let i = 0; i < mesh.normals.length; i += 3) {
      expect(mesh.normals[i + 2]).toBe(1)
    }

    expect(meshArea(mesh)).toBe(100 * 60)
  })

  it('同一份文档重复编译得到完全一致的结果', () => {
    const first = compileGarment(documentWith(), FLAT)
    const second = compileGarment(documentWith(), FLAT)
    expect(second).toEqual(first)
  })

  it('顺时针轮廓也会被规范化成正向绕序', () => {
    const mesh = compileGarment(
      documentWith({
        outline: {
          start: [0, 0],
          segments: [
            { type: 'line', to: [0, 60] },
            { type: 'line', to: [100, 60] },
            { type: 'line', to: [100, 0] },
            { type: 'line', to: [0, 0] },
          ],
        },
      }),
      FLAT,
    )

    for (let i = 0; i < mesh.indices.length; i += 3) {
      const [ia, ib, ic] = [mesh.indices[i], mesh.indices[i + 1], mesh.indices[i + 2]]
      const winding = crossZ(
        [mesh.positions[ia * 3], mesh.positions[ia * 3 + 1]],
        [mesh.positions[ib * 3], mesh.positions[ib * 3 + 1]],
        [mesh.positions[ic * 3], mesh.positions[ic * 3 + 1]],
      )
      expect(winding).toBeGreaterThan(0)
    }
  })

  it('圆弧参与的轮廓按真实面积三角化', () => {
    // 6000 减去 20×20 的方角，再加上四分之一圆（半径 20）
    const expected = 6000 - 400 + (Math.PI * 20 * 20) / 4
    expect(Math.abs(meshArea(compileGarment(curvedDocument(), FLAT)) - expected)).toBeLessThan(2)
  })

  it('二次贝塞尔参与的轮廓按真实面积三角化', () => {
    // 抛物线拱形：底边 100、矢高 30（0.5 处控制点折半），面积约 2/3 × 100 × 30
    const mesh = compileGarment(
      documentWith({
        outline: {
          start: [0, 0],
          segments: [
            { type: 'quadratic', control: [50, 60], to: [100, 0] },
            { type: 'line', to: [0, 0] },
          ],
        },
      }),
      FLAT,
    )

    expect(Math.abs(meshArea(mesh) - (2 / 3) * 100 * 30)).toBeLessThan(20)
  })

  it('孔洞从版片面积中挖掉', () => {
    const mesh = compileGarment(
      documentWith({
        holes: [
          {
            start: [40, 20],
            segments: [
              { type: 'line', to: [60, 20] },
              { type: 'line', to: [60, 40] },
              { type: 'line', to: [40, 40] },
              { type: 'line', to: [40, 20] },
            ],
          },
        ],
      }),
      FLAT,
    )

    expect(meshArea(mesh)).toBe(6000 - 400)
  })

  it('省道从版片面积中挖掉', () => {
    const mesh = compileGarment(
      documentWith({ darts: [{ apex: [30, 40], left: [20, 20], right: [40, 20] }] }),
      FLAT,
    )

    expect(meshArea(mesh)).toBe(6000 - 200)
    expect(mesh.pieceIds).toHaveLength(mesh.indices.length / 3)
  })

  it('省道与缝份同时生效：面积等于毛样面积减去省道面积', () => {
    // 毛样 120×80；省道三角形底 20、高 30，面积 300
    const mesh = compileGarment(
      documentWith({
        darts: [{ apex: [50, 40], left: [40, 10], right: [60, 10] }],
        seamAllowance: { width: 10, visible: true },
      }),
      FLAT,
    )

    expect(meshArea(mesh)).toBe(120 * 80 - 300)
  })

  it('缝份可见时按宽度向外扩展，隐藏时恢复净样', () => {    const withSeam = compileGarment(
      documentWith({ seamAllowance: { width: 10, visible: true } }),
      FLAT,
    )
    const withoutSeam = compileGarment(
      documentWith({ seamAllowance: { width: 10, visible: false } }),
      FLAT,
    )

    expect(meshArea(withSeam)).toBe(120 * 80)
    expect(meshArea(withoutSeam)).toBe(100 * 60)
  })

  it('缝份轮廓按宽度向外偏移，供 2D 显示', () => {
    expect(seamAllowanceOutline(rectangleOutline(), 10)).toEqual([
      [-10, -10],
      [110, -10],
      [110, 70],
      [-10, 70],
    ])
  })

  it('每个三角面带版片 ID，每个顶点带 2D 坐标', () => {
    const mesh = compileGarment(documentWith(), FLAT)

    expect(mesh.pieceIds).toEqual(['front', 'front'])
    expect(mesh.coordinates).toHaveLength(8)
    for (let i = 0; i < mesh.coordinates.length; i += 1) {
      expect(mesh.coordinates[i]).toBe(mesh.positions[Math.floor(i / 2) * 3 + (i % 2)])
    }
  })

  it('预设档位生成不同尺度的体型代理', () => {
    const small = createBodyProxy(bodyPresets.S)
    const medium = createBodyProxy(bodyPresets.M)
    const large = createBodyProxy(bodyPresets.L)

    expect(small.torso.halfWidth).toBeLessThan(medium.torso.halfWidth)
    expect(medium.torso.halfWidth).toBeLessThan(large.torso.halfWidth)
    expect(small.torso.height).toBeLessThan(medium.torso.height)
    expect(small.skirt.topRadius).toBeLessThan(large.skirt.topRadius)
  })

  it('衣身版片贴附到椭圆柱', () => {
    const proxy = createBodyProxy(bodyPresets.M)
    const mesh = compileGarment(documentWith())

    for (let i = 0; i < mesh.positions.length; i += 3) {
      const x = mesh.positions[i]
      const z = mesh.positions[i + 2]
      const equation =
        (x / proxy.torso.halfWidth) ** 2 + (z / proxy.torso.halfDepth) ** 2
      expect(equation).toBeCloseTo(1, 6)
    }
  })

  it('袖片贴附到袖窿宽、袖口窄的锥面', () => {
    const proxy = createBodyProxy(bodyPresets.M)
    const mesh = compileGarment(
      documentWith({ slot: 'sleeve', outline: rectangleOutline(200, 300) }),
    )
    const topRadius = 200 / (2 * Math.PI)

    for (let i = 0; i < mesh.positions.length; i += 3) {
      const y = mesh.positions[i + 1]
      const distance = Math.hypot(mesh.positions[i] - proxy.sleeveOffsetX, mesh.positions[i + 2])
      if (y === 0) expect(distance).toBeCloseTo(topRadius * 0.6, 6)
      if (y === 300) expect(distance).toBeCloseTo(topRadius, 6)
    }

    for (let i = 0; i < mesh.normals.length; i += 3) {
      const length = Math.hypot(mesh.normals[i], mesh.normals[i + 1], mesh.normals[i + 2])
      expect(length).toBeCloseTo(1, 6)
    }
  })

  it('孔洞与外形使用同一套映射基准', () => {
    const proxy = createBodyProxy(bodyPresets.M)
    const mesh = compileGarment(
      documentWith({
        holes: [
          {
            start: [40, 20],
            segments: [
              { type: 'line', to: [60, 20] },
              { type: 'line', to: [60, 40] },
              { type: 'line', to: [40, 40] },
              { type: 'line', to: [40, 20] },
            ],
          },
        ],
      }),
    )

    for (let i = 0; i < mesh.positions.length; i += 3) {
      const equation =
        (mesh.positions[i] / proxy.torso.halfWidth) ** 2 +
        (mesh.positions[i + 2] / proxy.torso.halfDepth) ** 2
      expect(equation).toBeCloseTo(1, 6)
    }
  })

  it('裙片贴附到随高度收放的锥面', () => {
    const proxy = createBodyProxy(bodyPresets.M)
    const mesh = compileGarment(documentWith({ slot: 'skirt', outline: rectangleOutline(200, 600) }))

    for (let i = 0; i < mesh.positions.length; i += 3) {
      const y = mesh.positions[i + 1]
      const radius = Math.hypot(mesh.positions[i], mesh.positions[i + 2])
      if (y === 0) expect(radius).toBeCloseTo(proxy.skirt.bottomRadius, 6)
      if (y === 600) expect(radius).toBeCloseTo(proxy.skirt.topRadius, 6)
    }
  })

  it('容差内的缝合关系被松弛到完全闭合', () => {
    const mesh = compileGarment(twoPieceDocument(105))

    expect(mesh.seams).toHaveLength(1)
    const [seam] = mesh.seams
    expect(seam.a).toHaveLength(2)
    for (let i = 0; i < seam.a.length; i += 1) {
      for (let axis = 0; axis < 3; axis += 1) {
        expect(mesh.positions[seam.a[i] * 3 + axis]).toBeCloseTo(
          mesh.positions[seam.b[i] * 3 + axis],
          6,
        )
      }
    }
  })

  it('超出容差的缝合关系会报错', () => {
    expect(() => compileGarment(twoPieceDocument(115))).toThrow(/超出容差/)
  })

  it('reversed 会翻转另一侧的配对方向并保持闭合', () => {
    const mesh = compileGarment(twoPieceDocument(100, { reversed: true }))
    const [seam] = mesh.seams

    for (let i = 0; i < seam.a.length; i += 1) {
      for (let axis = 0; axis < 3; axis += 1) {
        expect(mesh.positions[seam.a[i] * 3 + axis]).toBeCloseTo(
          mesh.positions[seam.b[i] * 3 + axis],
          6,
        )
      }
    }
  })

  it('编辑器建立的缝合关系能编译且两侧顶点对齐', () => {
    const document: GarmentDocument = {
      version: 5,
      body: bodyPresets.M,
      pieces: [
        { id: 'front', name: '前片', slot: 'body', outline: rectangleOutline(100, 200) },
        { id: 'back', name: '后片', slot: 'body', outline: rectangleOutline(100, 200) },
      ],
    }
    const added = addSeam(
      document,
      { pieceId: 'front', startVertex: 0, endVertex: 1 },
      { pieceId: 'back', startVertex: 0, endVertex: 1 },
    )

    expect(added.ok).toBe(true)
    if (!added.ok) return

    const mesh = compileGarment(added.document)
    expect(mesh.seams).toHaveLength(1)
    const { a, b } = mesh.seams[0]
    for (let i = 0; i < a.length; i += 1) {
      for (let axis = 0; axis < 3; axis += 1) {
        expect(mesh.positions[a[i] * 3 + axis]).toBeCloseTo(mesh.positions[b[i] * 3 + axis], 6)
      }
    }
  })

  it('顺时针版片的缝合索引仍指向文档中的边', () => {
    const mesh = compileGarment({
      version: 5,
      body: bodyPresets.M,
      pieces: [
        {
          id: 'front',
          name: '前片',
          slot: 'body',
          outline: {
            start: [0, 0],
            segments: [
              { type: 'line', to: [0, 200] },
              { type: 'line', to: [100, 200] },
              { type: 'line', to: [100, 0] },
              { type: 'line', to: [0, 0] },
            ],
          },
        },
        { id: 'back', name: '后片', slot: 'body', outline: rectangleOutline(100, 200) },
      ],
      seams: [
        {
          id: 'hem',
          a: { pieceId: 'front', startVertex: 3, endVertex: 0 },
          b: { pieceId: 'back', startVertex: 0, endVertex: 1 },
          tolerance: 10,
        },
      ],
    })

    const [seam] = mesh.seams
    for (const index of seam.a) {
      expect(mesh.positions[index * 3 + 1]).toBeCloseTo(0, 6)
    }
  })

  it('硬编码 T 恤四片拼成整衣且缝合边闭合', () => {
    const mesh = compileGarment(basicTee())

    expect(new Set(mesh.pieceIds).size).toBe(4)
    expect(mesh.seams).toHaveLength(2)

    let minY = Number.POSITIVE_INFINITY
    let maxY = Number.NEGATIVE_INFINITY
    for (let i = 1; i < mesh.positions.length; i += 3) {
      minY = Math.min(minY, mesh.positions[i])
      maxY = Math.max(maxY, mesh.positions[i])
    }
    expect(maxY - minY).toBeCloseTo(520, 0)

    for (const seam of mesh.seams) {
      for (let i = 0; i < seam.a.length; i += 1) {
        const gap = Math.hypot(
          mesh.positions[seam.a[i] * 3] - mesh.positions[seam.b[i] * 3],
          mesh.positions[seam.a[i] * 3 + 1] - mesh.positions[seam.b[i] * 3 + 1],
          mesh.positions[seam.a[i] * 3 + 2] - mesh.positions[seam.b[i] * 3 + 2],
        )
        expect(gap).toBeLessThan(0.01)
      }
    }
  })

  it('锁定曲线、省道、缝份的平面编译输出', () => {
    expect(compileGarment(curvedDocument(), FLAT)).toMatchSnapshot('curve')
    expect(
      compileGarment(
        documentWith({ darts: [{ apex: [30, 40], left: [20, 20], right: [40, 20] }] }),
        FLAT,
      ),
    ).toMatchSnapshot('dart')
    expect(
      compileGarment(documentWith({ seamAllowance: { width: 10, visible: true } }), FLAT),
    ).toMatchSnapshot('seam')
  })

  it('锁定衣身、袖、裙三类槽位的映射输出', () => {
    expect(compileGarment(documentWith())).toMatchSnapshot('body')
    expect(
      compileGarment(documentWith({ slot: 'sleeve', outline: rectangleOutline(200, 300) })),
    ).toMatchSnapshot('sleeve')
    expect(
      compileGarment(documentWith({ slot: 'skirt', outline: rectangleOutline(200, 600) })),
    ).toMatchSnapshot('skirt')
  })
})
