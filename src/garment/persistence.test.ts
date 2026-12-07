import { describe, expect, it } from 'vitest'
import {
  basicTee,
  bodyPresets,
  compileGarment,
  deserializeGarment,
  serializeGarment,
  type GarmentDocument,
} from './index'

const FLAT = { flat: true } as const

describe('serializeGarment / deserializeGarment', () => {
  it('序列化后能原样加载回文档', () => {
    const document = basicTee()
    expect(deserializeGarment(serializeGarment(document))).toEqual(document)
  })

  it('重载后编译结果与保存前完全一致', () => {
    const document = basicTee()
    const reloaded = deserializeGarment(serializeGarment(document))
    expect(compileGarment(reloaded)).toEqual(compileGarment(document))
  })

  it('同一份文档重复序列化得到相同文本', () => {
    const text = serializeGarment(basicTee())
    expect(serializeGarment(deserializeGarment(text))).toBe(text)
  })
})

describe('版本迁移', () => {
  it('v1 的折线轮廓迁移到 v5：补齐体型、槽位与段式轮廓', () => {
    const legacy = {
      version: 1,
      pieces: [
        {
          id: 'front',
          name: '前片',
          outline: [
            [0, 0],
            [100, 0],
            [100, 60],
            [0, 60],
          ],
        },
      ],
    }

    const document = deserializeGarment(JSON.stringify(legacy))

    expect(document.version).toBe(5)
    expect(document.body).toEqual(bodyPresets.M)
    expect(document.pieces[0].slot).toBe('body')
    expect(document.pieces[0].outline).toEqual({
      start: [0, 0],
      segments: [
        { type: 'line', to: [100, 0] },
        { type: 'line', to: [100, 60] },
        { type: 'line', to: [0, 60] },
        { type: 'line', to: [0, 0] },
      ],
    })
    expect(compileGarment(document, FLAT).indices).toHaveLength(6)
  })

  it('v2 的段式轮廓补齐体型与槽位，并保留省道与缝份', () => {
    const legacy = {
      version: 2,
      pieces: [
        {
          id: 'front',
          name: '前片',
          outline: {
            start: [0, 0],
            segments: [
              { type: 'line', to: [100, 0] },
              { type: 'line', to: [100, 60] },
              { type: 'line', to: [0, 60] },
              { type: 'line', to: [0, 0] },
            ],
          },
          darts: [{ apex: [50, 40], left: [40, 20], right: [60, 20] }],
          seamAllowance: { width: 5, visible: false },
        },
      ],
    }

    const document = deserializeGarment(JSON.stringify(legacy))

    expect(document.version).toBe(5)
    expect(document.body).toEqual(bodyPresets.M)
    expect(document.pieces[0].slot).toBe('body')
    expect(document.pieces[0].darts).toEqual(legacy.pieces[0].darts)
    expect(document.pieces[0].seamAllowance).toEqual({ width: 5, visible: false })
    expect(() => compileGarment(document, FLAT)).not.toThrow()
  })

  it('v3 文档补上版本号并保留已有字段', () => {
    const legacy = {
      version: 3,
      body: bodyPresets.S,
      pieces: [
        {
          id: 'skirt',
          name: '裙片',
          slot: 'skirt',
          outline: {
            start: [0, 0],
            segments: [
              { type: 'line', to: [200, 0] },
              { type: 'line', to: [200, 600] },
              { type: 'line', to: [0, 600] },
              { type: 'line', to: [0, 0] },
            ],
          },
        },
      ],
    }

    const document = deserializeGarment(JSON.stringify(legacy))

    expect(document.version).toBe(5)
    expect(document.body).toEqual(bodyPresets.S)
    expect(document.pieces[0].slot).toBe('skirt')
    expect(document.seams).toBeUndefined()
  })

  it('v4 文档迁移到 v5：保留内部线、剪口与尺寸标注', () => {
    const legacy = {
      version: 4,
      body: bodyPresets.M,
      pieces: [
        {
          id: 'front',
          name: '前片',
          slot: 'body',
          outline: {
            start: [0, 0],
            segments: [
              { type: 'line', to: [100, 0] },
              { type: 'line', to: [100, 60] },
              { type: 'line', to: [0, 60] },
              { type: 'line', to: [0, 0] },
            ],
          },
          internalLines: [{ id: 'line-1', from: [10, 30], to: [90, 30] }],
          notches: [{ id: 'notch-1', at: [50, 0] }],
        },
      ],
      annotations: [{ id: 'a-1', label: '衣长', from: [0, 0], to: [0, 120] }],
    }

    const document = deserializeGarment(JSON.stringify(legacy))

    expect(document.version).toBe(5)
    expect(document.pieces[0].internalLines).toEqual(legacy.pieces[0].internalLines)
    expect(document.pieces[0].notches).toEqual(legacy.pieces[0].notches)
    expect(document.annotations).toEqual(legacy.annotations)
  })

  it('版本高于当前支持版本时报错', () => {
    expect(() =>
      deserializeGarment(
        JSON.stringify({ version: 99, body: bodyPresets.M, pieces: [] }),
      ),
    ).toThrow(/高于当前支持的版本/)
  })
})

describe('文档校验', () => {
  it('文本不是合法 JSON 时报错', () => {
    expect(() => deserializeGarment('{ 不是 JSON')).toThrow(/JSON/)
  })

  it('缺少合法版本号时报错', () => {
    expect(() => deserializeGarment(JSON.stringify({ pieces: [] }))).toThrow(/版本号/)
  })

  it('缺少体型参数时报错', () => {
    expect(() =>
      deserializeGarment(JSON.stringify({ version: 4, pieces: [] })),
    ).toThrow(/体型参数/)
  })

  it('非法槽位时报错', () => {
    const document = {
      version: 4,
      body: bodyPresets.M,
      pieces: [
        {
          id: 'front',
          name: '前片',
          slot: 'hat',
          outline: { start: [0, 0], segments: [{ type: 'line', to: [1, 0] }] },
        },
      ],
    }

    expect(() => deserializeGarment(JSON.stringify(document))).toThrow(/slot/)
  })

  it('轮廓坐标不是有限数字时报错', () => {
    const document = {
      version: 4,
      body: bodyPresets.M,
      pieces: [
        {
          id: 'front',
          name: '前片',
          slot: 'body',
          outline: { start: [0, 0], segments: [{ type: 'line', to: [null, 0] }] },
        },
      ],
    }

    expect(() => deserializeGarment(JSON.stringify(document))).toThrow(/有限数字/)
  })

  it('轮廓最后一段没有回到起点时报错', () => {
    const document = {
      version: 4,
      body: bodyPresets.M,
      pieces: [
        {
          id: 'front',
          name: '前片',
          slot: 'body',
          outline: {
            start: [0, 0],
            segments: [
              { type: 'line', to: [100, 0] },
              { type: 'line', to: [100, 60] },
            ],
          },
        },
      ],
    }

    expect(() => deserializeGarment(JSON.stringify(document))).toThrow(/闭合/)
  })

  it('缝合关系的顶点索引不是非负整数时报错', () => {
    const document = {
      version: 4,
      body: bodyPresets.M,
      pieces: [
        {
          id: 'front',
          name: '前片',
          slot: 'body',
          outline: {
            start: [0, 0],
            segments: [
              { type: 'line', to: [100, 0] },
              { type: 'line', to: [100, 60] },
              { type: 'line', to: [0, 60] },
              { type: 'line', to: [0, 0] },
            ],
          },
        },
      ],
      seams: [
        {
          id: 'side',
          a: { pieceId: 'front', startVertex: -1, endVertex: 0 },
          b: { pieceId: 'front', startVertex: 0, endVertex: 1 },
          tolerance: 10,
        },
      ],
    }

    expect(() => deserializeGarment(JSON.stringify(document))).toThrow(/索引/)
  })

  it('内部线端点不是坐标时报错', () => {
    const document = {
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
              { type: 'line', to: [100, 0] },
              { type: 'line', to: [100, 60] },
              { type: 'line', to: [0, 60] },
              { type: 'line', to: [0, 0] },
            ],
          },
          internalLines: [{ id: 'line-1', from: [10, 30], to: [null, 30] }],
        },
      ],
    }

    expect(() => deserializeGarment(JSON.stringify(document))).toThrow(/内部线/)
  })

  it('剪口位置不是坐标时报错', () => {
    const document = {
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
              { type: 'line', to: [100, 0] },
              { type: 'line', to: [100, 60] },
              { type: 'line', to: [0, 60] },
              { type: 'line', to: [0, 0] },
            ],
          },
          notches: [{ id: 'notch-1', at: [50] }],
        },
      ],
    }

    expect(() => deserializeGarment(JSON.stringify(document))).toThrow(/剪口/)
  })

  it('标注名称为空时报错', () => {
    const document = {
      version: 5,
      body: bodyPresets.M,
      pieces: [],
      annotations: [{ id: 'a-1', label: '  ', from: [0, 0], to: [0, 120] }],
    }

    expect(() => deserializeGarment(JSON.stringify(document))).toThrow(/标注名称/)
  })

  it('序列化非法文档时报错', () => {
    const invalid = {
      version: 5,
      body: bodyPresets.M,
      pieces: [{ id: 'front', name: '前片', slot: 'body' }],
    } as unknown as GarmentDocument

    expect(() => serializeGarment(invalid)).toThrow(/轮廓/)
  })
})
