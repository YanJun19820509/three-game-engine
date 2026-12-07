import { describe, expect, it } from 'vitest'
import {
  bodyPresets,
  compileGarment,
  deleteVertex,
  insertVertex,
  mirrorOutline,
  moveControl,
  moveVertex,
  outlineControls,
  outlineVertices,
  pointInPolygon,
  replacePieceOutline,
  roundCorner,
  unroundCorner,
  type GarmentDocument,
  type Outline,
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

const arch: Outline = {
  start: [0, 0],
  segments: [
    { type: 'quadratic', control: [50, 60], to: [100, 0] },
    { type: 'line', to: [0, 0] },
  ],
}

const quarterArc: Outline = {
  start: [20, 0],
  segments: [
    { type: 'arc', center: [20, 20], to: [0, 20], clockwise: true },
    { type: 'line', to: [0, 60] },
    { type: 'line', to: [100, 60] },
    { type: 'line', to: [100, 0] },
    { type: 'line', to: [20, 0] },
  ],
}

const triangle: Outline = {
  start: [0, 0],
  segments: [
    { type: 'line', to: [100, 0] },
    { type: 'line', to: [0, 60] },
    { type: 'line', to: [0, 0] },
  ],
}

function documentWith(outline: Outline): GarmentDocument {
  return {
    version: 5,
    body: bodyPresets.M,
    pieces: [{ id: 'front', name: '前片', slot: 'body', outline }],
  }
}

function meshArea(outline: Outline): number {
  const mesh = compileGarment(documentWith(outline), { flat: true })
  let area = 0
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const [ia, ib, ic] = [mesh.indices[i], mesh.indices[i + 1], mesh.indices[i + 2]]
    const ax = mesh.positions[ia * 3]
    const ay = mesh.positions[ia * 3 + 1]
    const bx = mesh.positions[ib * 3]
    const by = mesh.positions[ib * 3 + 1]
    const cx = mesh.positions[ic * 3]
    const cy = mesh.positions[ic * 3 + 1]
    area += Math.abs((bx - ax) * (cy - ay) - (by - ay) * (cx - ax)) / 2
  }
  return area
}

function unwrap(result: ReturnType<typeof moveVertex>): Outline {
  if (!result.ok) throw new Error(result.error)
  return result.outline
}

describe('轮廓点', () => {
  it('顶点序列不含重复的闭合点', () => {
    expect(outlineVertices(rectangle)).toEqual([
      [0, 0],
      [100, 0],
      [100, 60],
      [0, 60],
    ])
  })

  it('拖动中间顶点只改前一段终点', () => {
    const moved = unwrap(moveVertex(rectangle, 2, [120, 80]))

    expect(outlineVertices(moved)).toContainEqual([120, 80])
    expect(moved.start).toEqual([0, 0])
    expect(moved.segments[1]).toEqual({ type: 'line', to: [120, 80] })
  })

  it('拖动起点同时更新闭合段终点', () => {
    const moved = unwrap(moveVertex(rectangle, 0, [-10, -10]))

    expect(moved.start).toEqual([-10, -10])
    expect(moved.segments[3]).toEqual({ type: 'line', to: [-10, -10] })
  })

  it('二次贝塞尔的控制点单独作为可拖动手柄', () => {
    expect(outlineControls(rectangle)).toEqual([])
    expect(outlineControls(arch)).toEqual([{ segmentIndex: 0, point: [50, 60] }])

    const moved = unwrap(moveControl(arch, 0, [60, 80]))
    expect(moved.segments[0]).toEqual({ type: 'quadratic', control: [60, 80], to: [100, 0] })
  })

  it('直线段插入点后面积不变', () => {
    const result = insertVertex(rectangle, 0)

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(outlineVertices(result.outline)).toContainEqual([50, 0])
    expect(meshArea(result.outline)).toBeCloseTo(6000, 6)
  })

  it('贝塞尔段插入点保持曲线形状', () => {
    const result = insertVertex(arch, 0)

    expect(result.ok).toBe(true)
    if (!result.ok) return
    // de Casteljau 精确分割：中点与两个控制点都有确定位置
    expect(result.outline.segments).toEqual([
      { type: 'quadratic', control: [25, 30], to: [50, 30] },
      { type: 'quadratic', control: [75, 30], to: [100, 0] },
      { type: 'line', to: [0, 0] },
    ])
    expect(Math.abs(meshArea(result.outline) - meshArea(arch))).toBeLessThan(
      meshArea(arch) * 0.01,
    )
  })

  it('圆弧段插入点保持弧线形状', () => {
    const result = insertVertex(quarterArc, 0)

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.outline.segments).toHaveLength(6)

    const [first] = result.outline.segments
    expect(first.type).toBe('arc')
    if (first.type === 'arc') {
      // 中点仍在原圆弧上
      expect(Math.hypot(first.to[0] - 20, first.to[1] - 20)).toBeCloseTo(20, 6)
    }
    expect(Math.abs(meshArea(result.outline) - meshArea(quarterArc))).toBeLessThan(
      meshArea(quarterArc) * 0.01,
    )
  })

  it('删除顶点把相邻两段并成直线', () => {
    const result = deleteVertex(rectangle, 2)

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(outlineVertices(result.outline)).toHaveLength(3)
    expect(meshArea(result.outline)).toBeCloseTo(3000, 6)
  })

  it('只剩三个点时拒绝删除', () => {
    const result = deleteVertex(triangle, 1)

    expect(result).toEqual({ ok: false, error: '轮廓至少需要三个点' })
  })
})

describe('尖角与圆角', () => {
  it('尖角圆角化后多一个二次贝塞尔段，面积略减', () => {
    const result = roundCorner(rectangle, 1)

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(outlineVertices(result.outline)).toHaveLength(5)
    expect(outlineControls(result.outline)).toEqual([{ segmentIndex: 1, point: [100, 0] }])
    expect(meshArea(result.outline)).toBeLessThan(6000)
    expect(meshArea(result.outline)).toBeGreaterThan(5900)
  })

  it('圆角可以还原成原来的尖角', () => {
    const rounded = roundCorner(rectangle, 1)
    if (!rounded.ok) throw new Error(rounded.error)
    const [handle] = outlineControls(rounded.outline)

    const restored = unroundCorner(rounded.outline, handle.segmentIndex)
    expect(restored.ok).toBe(true)
    if (!restored.ok) return
    expect(outlineVertices(restored.outline)).toEqual(outlineVertices(rectangle))
    expect(meshArea(restored.outline)).toBeCloseTo(6000, 6)
  })

  it('圆弧相邻的角不支持圆角', () => {
    const result = roundCorner(quarterArc, 1)

    expect(result.ok).toBe(false)
  })
})

describe('镜像编辑', () => {
  it('按指定竖轴镜像所有点', () => {
    const mirrored = mirrorOutline(rectangle, 'vertical', 0)

    expect(mirrored.start).toEqual([0, 0])
    expect(mirrored.segments[0]).toEqual({ type: 'line', to: [-100, 0] })
    expect(mirrored.segments[1]).toEqual({ type: 'line', to: [-100, 60] })
  })

  it('镜像会翻转圆弧方向', () => {
    const mirrored = mirrorOutline(quarterArc, 'vertical', 0)
    const arc = mirrored.segments[0]

    expect(arc.type).toBe('arc')
    if (arc.type !== 'arc') return
    expect(arc.clockwise).toBe(false)
  })

  it('未指定轴线时按轮廓包围盒中心镜像', () => {
    const mirrored = mirrorOutline(rectangle, 'horizontal')

    expect(mirrored.segments[1]).toEqual({ type: 'line', to: [100, 0] })
    expect(mirrored.segments[2]).toEqual({ type: 'line', to: [0, 0] })
  })
})

describe('版片辅助', () => {
  it('点是否落在多边形内', () => {
    const points = outlineVertices(rectangle)

    expect(pointInPolygon([50, 30], points)).toBe(true)
    expect(pointInPolygon([150, 30], points)).toBe(false)
  })

  it('替换版片轮廓只影响目标版片', () => {
    const document: GarmentDocument = {
      ...documentWith(rectangle),
      pieces: [
        { id: 'front', name: '前片', slot: 'body', outline: rectangle },
        { id: 'back', name: '后片', slot: 'body', outline: triangle },
      ],
    }

    const replaced = replacePieceOutline(document, 'back', rectangle)
    expect(replaced.pieces[0]).toBe(document.pieces[0])
    expect(replaced.pieces[1].outline).toBe(rectangle)
  })
})
