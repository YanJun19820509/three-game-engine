import type { RootState } from '@react-three/fiber'
import { describe, expect, it } from 'vitest'
import { createEngine } from './Engine'

const frame = {} as RootState

describe('引擎调试指标', () => {
  it('初始指标为零值', () => {
    const engine = createEngine()

    expect(engine.metrics).toEqual({
      frameMs: 0,
      fps: 0,
      systemMs: {},
      drawCalls: 0,
      bodyCount: 0,
    })
  })

  it('每帧记录间隔、FPS 与各系统耗时', () => {
    const engine = createEngine()
    let ticks = 0
    engine.addSystem({
      name: 'probe',
      update: () => {
        ticks += 1
      },
    })

    engine.update(0.02, frame)

    expect(ticks).toBe(1)
    expect(engine.metrics.frameMs).toBeCloseTo(20)
    expect(engine.metrics.fps).toBeCloseTo(50)
    expect(engine.metrics.systemMs.probe).toBeGreaterThanOrEqual(0)
  })

  it('暂停时仍记录帧间隔，面板能反映停帧', () => {
    const engine = createEngine()
    engine.pause()

    engine.update(0.016, frame)

    expect(engine.metrics.frameMs).toBeCloseTo(16)
    expect(engine.metrics.fps).toBeCloseTo(62.5)
  })

  it('零间隔时 FPS 为 0 而不是 Infinity', () => {
    const engine = createEngine()

    engine.update(0, frame)

    expect(engine.metrics.fps).toBe(0)
  })

  it('长卡顿时指标用原始间隔，物理仍按钳制后的 delta 推进', () => {
    const engine = createEngine()

    engine.update(0.5, frame)

    expect(engine.metrics.frameMs).toBeCloseTo(500)
    expect(engine.metrics.fps).toBeCloseTo(2)
    expect(engine.time.delta).toBeCloseTo(0.25)
  })

  it('暂停后不残留上一帧的系统耗时', () => {
    const engine = createEngine()
    engine.addSystem({ name: 'probe', update: () => {} })
    engine.update(0.016, frame)
    expect(engine.metrics.systemMs.probe).toBeDefined()

    engine.pause()
    engine.update(0.016, frame)

    expect(engine.metrics.systemMs.probe).toBeUndefined()
  })
})
