import { describe, expect, it } from 'vitest'
import {
  bodyPresets,
  closeDraft,
  compileGarment,
  createDraft,
  draftClick,
  draftIssue,
  draftOutline,
  draftToPiece,
  isEmptyDraft,
  nearestOutlineHit,
  panViewport,
  rulerMarks,
  rulerStep,
  screenGrid,
  screenToWorld,
  snapToGrid,
  undoDraft,
  validateOutline,
  worldToScreen,
  zoomViewport,
  type DraftState,
  type Outline,
} from './index'

const FLAT = { flat: true } as const

/** 从 [0,0] 起画两条直线到 [100,60] 的草稿。 */
function twoSegmentDraft(): DraftState {
  const first = draftClick(createDraft([0, 0]), 'line', [100, 0])
  return draftClick(first, 'line', [100, 60])
}

const closedRectangle: Outline = {
  start: [0, 0],
  segments: [
    { type: 'line', to: [100, 0] },
    { type: 'line', to: [100, 60] },
    { type: 'line', to: [0, 60] },
    { type: 'line', to: [0, 0] },
  ],
}

describe('轮廓最近点', () => {
  it('给出投影点、距离与所在边法线', () => {
    const hit = nearestOutlineHit(closedRectangle, [50, -10])

    expect(hit.point).toEqual([50, 0])
    expect(hit.distance).toBeCloseTo(10)
    expect(hit.normal[0]).toBeCloseTo(0)
    expect(hit.normal[1]).toBe(1)
  })

  it('目标点在轮廓上时距离为 0', () => {
    const hit = nearestOutlineHit(closedRectangle, [100, 30])

    expect(hit.distance).toBeCloseTo(0)
    expect(hit.point).toEqual([100, 30])
  })
})

describe('草稿绘制', () => {
  it('直线工具每次点击追加一段', () => {
    const draft = twoSegmentDraft()

    expect(draft.segments).toEqual([
      { type: 'line', to: [100, 0] },
      { type: 'line', to: [100, 60] },
    ])
    expect(draft.pending).toBeNull()
  })

  it('二次贝塞尔先点控制点，再点终点', () => {
    const picking = draftClick(createDraft([0, 0]), 'quadratic', [50, 60])
    expect(picking.pending).toEqual({ tool: 'quadratic', point: [50, 60] })
    expect(picking.segments).toEqual([])

    const placed = draftClick(picking, 'quadratic', [100, 0])
    expect(placed.segments).toEqual([{ type: 'quadratic', control: [50, 60], to: [100, 0] }])
    expect(placed.pending).toBeNull()
  })

  it('圆弧先点圆心，再点终点：终点吸附到半径圆上并取劣弧方向', () => {
    const picking = draftClick(createDraft([100, 0]), 'arc', [0, 0])
    expect(picking.pending).toEqual({ tool: 'arc', point: [0, 0] })

    const placed = draftClick(picking, 'arc', [0, 50])
    const [segment] = placed.segments
    expect(segment).toEqual({ type: 'arc', center: [0, 0], to: [0, 100], clockwise: false })

    const clockwise = draftClick(draftClick(createDraft([100, 0]), 'arc', [0, 0]), 'arc', [0, -50])
    expect(clockwise.segments[0]).toEqual({
      type: 'arc',
      center: [0, 0],
      to: [0, -100],
      clockwise: true,
    })
  })

  it('切换工具会放弃未完成的控制点/圆心', () => {
    const picking = draftClick(createDraft([0, 0]), 'quadratic', [50, 60])
    const switched = draftClick(picking, 'line', [100, 0])

    expect(switched.pending).toBeNull()
    expect(switched.segments).toEqual([{ type: 'line', to: [100, 0] }])
  })

  it('闭合时用直线走回起点并丢弃未完成的控制点', () => {
    const picking = draftClick(twoSegmentDraft(), 'arc', [50, 30])
    const outline = draftOutline(picking)

    expect(picking.pending).not.toBeNull()
    expect(outline.start).toEqual([0, 0])
    expect(outline.segments).toHaveLength(3)
    expect(outline.segments[2]).toEqual({ type: 'line', to: [0, 0] })
  })

  it('撤销先清控制点，再逐段回退', () => {
    const picking = draftClick(twoSegmentDraft(), 'quadratic', [50, 30])

    expect(undoDraft(picking).pending).toBeNull()
    expect(undoDraft(undoDraft(picking)).segments).toHaveLength(1)
  })
})

describe('轮廓校验', () => {
  it('合法闭合轮廓通过校验', () => {
    expect(validateOutline(closedRectangle)).toBeNull()
    expect(validateOutline(draftOutline(twoSegmentDraft()))).toBeNull()
  })

  it('最后一段没有回到起点时报未闭合', () => {
    const open: Outline = {
      start: [0, 0],
      segments: [
        { type: 'line', to: [100, 0] },
        { type: 'line', to: [100, 60] },
      ],
    }

    expect(validateOutline(open)).toMatch(/未闭合/)
  })

  it('轮廓自交时报错', () => {
    const bowtie: Outline = {
      start: [0, 0],
      segments: [
        { type: 'line', to: [100, 100] },
        { type: 'line', to: [100, 0] },
        { type: 'line', to: [0, 100] },
        { type: 'line', to: [0, 0] },
      ],
    }

    expect(validateOutline(bowtie)).toMatch(/自交/)
  })

  it('共线退化轮廓被判为没有面积', () => {
    const line: Outline = {
      start: [0, 0],
      segments: [
        { type: 'line', to: [100, 0] },
        { type: 'line', to: [200, 0] },
        { type: 'line', to: [0, 0] },
      ],
    }

    expect(validateOutline(line)).toMatch(/面积/)
  })
})

describe('闭合入口', () => {
  it('不足两段时不能闭合', () => {
    const one = draftClick(createDraft([0, 0]), 'line', [100, 0])

    expect(closeDraft(one)).toEqual({ ok: false, error: '轮廓至少要画两段才能闭合成版片' })
  })

  it('合法草稿闭合后给出可收成版片的轮廓', () => {
    const result = closeDraft(twoSegmentDraft())

    expect(result.ok).toBe(true)
    if (result.ok) expect(result.outline.segments).toHaveLength(3)
  })

  it('自交草稿在闭合入口就报错', () => {
    const bowtie = draftClick(
      draftClick(
        draftClick(createDraft([0, 0]), 'line', [100, 100]),
        'line',
        [100, 0],
      ),
      'line',
      [0, 100],
    )

    expect(draftIssue(bowtie)).toMatch(/自交/)
    expect(closeDraft(bowtie).ok).toBe(false)
  })

  it('草稿为空当且仅当没有段也没有未完成手势', () => {
    expect(isEmptyDraft(createDraft([0, 0]))).toBe(true)
    expect(isEmptyDraft(draftClick(createDraft([0, 0]), 'arc', [10, 10]))).toBe(false)
  })
})

describe('闭合的草稿生成版片', () => {
  it('生成的版片能直接编译成网格', () => {
    const piece = draftToPiece(closedRectangle, 'front', '前片')

    expect(piece).toMatchObject({ id: 'front', name: '前片', slot: 'body' })
    const mesh = compileGarment(
      { version: 5, body: bodyPresets.M, pieces: [piece] },
      FLAT,
    )
    expect(mesh.indices).toHaveLength(6)
  })
})

describe('视口缩放与平移', () => {
  const viewport = { scale: 2, offset: [100, 50] as const }

  it('世界坐标与屏幕坐标可往返换算', () => {
    const screen = worldToScreen([10, 20], viewport)

    expect(screen).toEqual([120, 90])
    expect(screenToWorld(screen, viewport)).toEqual([10, 20])
  })

  it('平移只改变偏移量', () => {
    expect(panViewport(viewport, [10, -5]).offset).toEqual([110, 45])
  })

  it('以光标为锚点缩放时锚点屏幕位置不变', () => {
    const anchor: readonly [number, number] = [120, 90]
    const zoomed = zoomViewport(viewport, 2, anchor)

    expect(worldToScreen([10, 20], zoomed)).toEqual(anchor)
    expect(zoomed.scale).toBe(4)
  })

  it('缩放比例被限制在可用范围内', () => {
    expect(zoomViewport(viewport, 1000, [0, 0]).scale).toBe(20)
    expect(zoomViewport(viewport, 0.0001, [0, 0]).scale).toBe(0.1)
  })
})

describe('吸附与标尺', () => {
  it('坐标按网格步长吸附', () => {
    expect(snapToGrid(12, 10)).toBe(10)
    expect(snapToGrid(16, 10)).toBe(20)
    expect(snapToGrid(-4, 10)).toBe(0)
    expect(snapToGrid(5, 0)).toBe(5)
  })

  it('标尺刻度随缩放选择合适步长', () => {
    expect(rulerStep(10)).toBe(10)
    expect(rulerStep(1)).toBe(100)
    expect(rulerStep(0.1)).toBe(1000)
  })

  it('可见网格换算成屏幕坐标', () => {
    const grid = screenGrid({ width: 200, height: 200 }, { scale: 1, offset: [0, 0] }, 100)

    expect(grid.vertical).toEqual([0, 100, 200])
    expect(grid.horizontal).toEqual([0, 100, 200])
  })

  it('标尺刻度按世界坐标标注', () => {
    const marks = rulerMarks({ width: 200, height: 200 }, { scale: 1, offset: [0, 0] })

    expect(marks.some((mark) => mark.text === '100')).toBe(true)
  })
})
