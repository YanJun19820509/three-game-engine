import type { RootState } from '@react-three/fiber'
import { describe, expect, it } from 'vitest'
import { createEngine } from '../Engine'
import { createWaveSpawner } from './waveSpawner'

/** 引擎系统只读取 timing，不触碰 frame 内容 */
const frame = {} as RootState

describe('WaveSpawner 引擎集成', () => {
  it('由引擎系统每帧驱动，生成全部走对象池', () => {
    const engine = createEngine()
    engine.pool.registerKind('enemy', { create: () => ({}) })

    const spawner = createWaveSpawner(engine, {
      table: { waves: [{ entries: [{ kind: 'enemy', count: 2, interval: 0.05 }] }] },
    })

    expect(engine.systems.get('wave-spawner')).toBeDefined()

    spawner.start()
    expect(engine.pool.activeCount).toBe(1)

    // 固定步长系统：单帧 0.25s 最多追 5 个 1/60 步（约 0.083s）
    engine.update(0.25, frame)
    expect(engine.pool.activeCount).toBe(2)
    expect(spawner.aliveCount).toBe(2)
  })

  it('切换场景后刷怪器重置，不会在新场景继续生成', () => {
    const engine = createEngine()
    engine.scenes.register({ id: 'a', url: '/scenes/a.json' })
    engine.scenes.register({ id: 'b', url: '/scenes/b.json' })
    engine.setScene('a')
    engine.pool.registerKind('enemy', { create: () => ({}) })

    const spawner = createWaveSpawner(engine, {
      table: { waves: [{ entries: [{ kind: 'enemy', count: 2, interval: 0 }] }] },
    })

    spawner.start()
    expect(engine.pool.activeCount).toBe(2)

    engine.setScene('b')

    expect(engine.pool.activeCount).toBe(0)
    expect(spawner.state).toBe('idle')
    expect(spawner.wave).toBe(0)
    expect(spawner.aliveCount).toBe(0)

    spawner.update(10)
    expect(engine.pool.activeCount).toBe(0)
  })

  it('结束后重新开始复用对象池槽位，dispose 移除系统并回收敌人', () => {
    const engine = createEngine()
    engine.pool.registerKind('enemy', { create: () => ({}) })

    const spawner = createWaveSpawner(engine, {
      table: { waves: [{ entries: [{ kind: 'enemy', count: 2, interval: 0 }] }] },
    })

    spawner.start()
    spawner.end()
    spawner.start()

    expect(engine.pool.activeCount).toBe(2)
    expect(engine.pool.totalCount).toBe(2)

    spawner.dispose()
    expect(engine.pool.activeCount).toBe(0)
    expect(engine.pool.totalCount).toBe(2)
    expect(engine.systems.get('wave-spawner')).toBeUndefined()
  })
})
