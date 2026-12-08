import { describe, expect, it } from 'vitest'
import { bodyPresets, buildSvg, type GarmentDocument, type Outline } from './index'

/** 以 [x, y] 为左上角、宽高为正的矩形轮廓（单位毫米）。 */
function rectangle(x: number, y: number, width: number, height: number): Outline {
  return {
    start: [x, y],
    segments: [
      { type: 'line', to: [x + width, y] },
      { type: 'line', to: [x + width, y + height] },
      { type: 'line', to: [x, y + height] },
      { type: 'line', to: [x, y] },
    ],
  }
}

function documentWith(outline: Outline): GarmentDocument {
  return {
    version: 5,
    body: bodyPresets.M,
    pieces: [{ id: 'piece-1', name: '前片', slot: 'body', outline }],
  }
}

describe('SVG 导出：1:1 尺寸', () => {
  it('宽高按包围盒加 20mm 边距，并写成毫米单位', () => {
    const result = buildSvg(documentWith(rectangle(0, 0, 500, 520)))

    expect(result.width).toBe(540)
    expect(result.height).toBe(560)
    expect(result.svg).toContain('width="540mm"')
    expect(result.svg).toContain('height="560mm"')
    expect(result.svg).toContain('viewBox="-20 -20 540 560"')
  })
})

describe('SVG 导出：图层结构', () => {
  it('按用途分层，版片轮廓进 layer-pieces', () => {
    const result = buildSvg(documentWith(rectangle(0, 0, 500, 520)))

    expect(result.svg).toContain('<g id="layer-pieces">')
    expect(result.svg).toContain('<g id="layer-seam-allowance">')
    expect(result.svg).toContain('<g id="layer-internal-lines">')
    expect(result.svg).toContain('<g id="layer-notches">')
    expect(result.svg).toContain('<g id="layer-annotations">')
    expect(result.svg).toContain('points="0,0 500,0 500,520 0,520"')
  })
})

describe('SVG 导出：缝份', () => {
  it('可见缝份进独立图层，并计入页面包围盒', () => {
    const document = documentWith(rectangle(0, 0, 500, 520))
    const piece = { ...document.pieces[0], seamAllowance: { width: 10, visible: true } }

    const result = buildSvg({ ...document, pieces: [piece] })

    expect(result.width).toBe(560)
    expect(result.svg).toContain(
      '<g id="layer-seam-allowance"><polygon points="-10,-10 510,-10 510,530 -10,530" fill="none" stroke="#888"',
    )
  })

  it('缝份不可见时不输出缝份图层内容', () => {
    const document = documentWith(rectangle(0, 0, 500, 520))
    const piece = { ...document.pieces[0], seamAllowance: { width: 10, visible: false } }

    const result = buildSvg({ ...document, pieces: [piece] })

    expect(result.width).toBe(540)
    expect(result.svg).toContain('<g id="layer-seam-allowance"></g>')
  })
})

describe('SVG 导出：内部线、剪口与省道', () => {
  it('内部线、剪口、省道分别写入对应图层', () => {
    const document = documentWith(rectangle(0, 0, 500, 520))
    const piece = {
      ...document.pieces[0],
      internalLines: [{ id: 'line-1', from: [0, 260] as const, to: [500, 260] as const }],
      notches: [{ id: 'notch-1', at: [250, 0] as const }],
      darts: [{ apex: [450, 260] as const, left: [400, 240] as const, right: [400, 280] as const }],
    }

    const result = buildSvg({ ...document, pieces: [piece] })

    expect(result.svg).toContain(
      '<g id="layer-internal-lines"><line x1="0" y1="260" x2="500" y2="260" stroke="#555"',
    )
    expect(result.svg).toContain('points="400,240 400,280 450,260"')

    const notchLayer = /<g id="layer-notches">(.*?)<\/g>/.exec(result.svg)?.[1] ?? ''
    const tick = /<line x1="([-\d.]+)" y1="([-\d.]+)" x2="([-\d.]+)" y2="([-\d.]+)"[^/]*\/>/.exec(
      notchLayer,
    )
    expect(tick).not.toBeNull()
    if (!tick) return
    expect((Number(tick[1]) + Number(tick[3])) / 2).toBeCloseTo(250, 6)
    expect((Number(tick[2]) + Number(tick[4])) / 2).toBeCloseTo(0, 6)
  })
})

describe('SVG 导出：尺寸标注', () => {
  it('标注线与文字进 layer-annotations，文字含名称与毫米长度', () => {
    const document = {
      ...documentWith(rectangle(0, 0, 500, 520)),
      annotations: [{ id: 'a-1', label: '衣长', from: [0, 0] as const, to: [0, 120] as const }],
    }

    const result = buildSvg(document)

    expect(result.svg).toContain('<g id="layer-annotations">')
    expect(result.svg).toContain('<line x1="0" y1="0" x2="0" y2="120" stroke="#0f766e"')
    expect(result.svg).toMatch(/<text[^>]*>衣长 120mm<\/text>/)
  })

  it('标注超出版片包围盒时计入页面范围', () => {
    const document = {
      ...documentWith(rectangle(0, 0, 500, 520)),
      annotations: [
        { id: 'a-1', label: '门襟', from: [0, 0] as const, to: [-100, 0] as const },
      ],
    }

    const result = buildSvg(document)

    expect(result.width).toBe(640)
    expect(result.svg).toContain('viewBox="-120 -20 640 560"')
  })

  it('标注名称里的 XML 特殊字符被转义', () => {
    const document = {
      ...documentWith(rectangle(0, 0, 500, 520)),
      annotations: [
        { id: 'a-1', label: '领口<1>&2', from: [0, 0] as const, to: [100, 0] as const },
      ],
    }

    const result = buildSvg(document)

    expect(result.svg).toContain('领口&lt;1&gt;&amp;2 100mm')
  })
})

describe('SVG 导出：打印样式', () => {
  it('轮廓以描边输出，不用默认黑色填充', () => {
    const result = buildSvg(documentWith(rectangle(0, 0, 500, 520)))

    expect(result.svg).toContain(
      '<polygon points="0,0 500,0 500,520 0,520" fill="none" stroke="#111" stroke-width="0.5"/>',
    )
  })

  it('内部线带描边，打印可见', () => {
    const document = documentWith(rectangle(0, 0, 500, 520))
    const piece = {
      ...document.pieces[0],
      internalLines: [{ id: 'line-1', from: [0, 260] as const, to: [500, 260] as const }],
    }

    const result = buildSvg({ ...document, pieces: [piece] })

    expect(result.svg).toContain('<line x1="0" y1="260" x2="500" y2="260" stroke="#555"')
  })

  it('版片孔洞随轮廓一起导出', () => {
    const document = documentWith(rectangle(0, 0, 500, 520))
    const piece = { ...document.pieces[0], holes: [rectangle(100, 100, 200, 200)] }

    const result = buildSvg({ ...document, pieces: [piece] })

    expect(result.svg).toContain('points="100,100 300,100 300,300 100,300"')
  })
})
