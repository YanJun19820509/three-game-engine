import { describe, expect, it } from 'vitest'
import { createEngine } from '../Engine'
import type { EntityHandle } from '../pool/entityPool'
import { createWaveSpawner } from './waveSpawner'

describe('WaveSpawner 生成节奏', () => {
  it('按条目间隔生成敌人并统计存活数', () => {
    const engine = createEngine()
    engine.pool.registerKind('enemy', { create: () => ({}) })

    const spawned: string[] = []
    const spawner = createWaveSpawner(engine, {
      table: { waves: [{ entries: [{ kind: 'enemy', count: 3, interval: 1 }] }] },
      onSpawn: (handle) => spawned.push(handle.kind),
    })

    spawner.start()
    expect(spawned).toHaveLength(1)
    expect(spawner.aliveCount).toBe(1)

    spawner.update(0.5)
    expect(spawned).toHaveLength(1)

    spawner.update(0.5)
    expect(spawned).toHaveLength(2)
    expect(spawner.aliveCount).toBe(2)
    expect(engine.pool.activeCount).toBe(2)

    spawner.update(1)
    expect(spawned).toHaveLength(3)
    expect(engine.pool.activeCount).toBe(3)
  })
})

describe('WaveSpawner 波次推进', () => {
  it('清空当前波后自动进入下一波，所有波次结束触发关卡完成', () => {
    const engine = createEngine()
    engine.pool.registerKind('enemy', { create: () => ({}) })

    const handles: EntityHandle[] = []
    const spawner = createWaveSpawner(engine, {
      table: {
        waves: [
          { entries: [{ kind: 'enemy', count: 2, interval: 0 }], nextWaveDelay: 3 },
          { entries: [{ kind: 'enemy', count: 1, interval: 0 }] },
        ],
      },
      onSpawn: (handle) => handles.push(handle),
    })

    const events: string[] = []
    spawner.on('waveStart', (event) => events.push(`start:${event.wave}`))
    spawner.on('waveCleared', (event) => events.push(`cleared:${event.wave}`))
    spawner.on('levelComplete', (event) => events.push(`complete:${event.wave}`))

    spawner.start()
    expect(events).toEqual(['start:1'])
    expect(spawner.aliveCount).toBe(2)

    for (const handle of handles) handle.release()
    spawner.update(0)
    expect(events).toEqual(['start:1', 'cleared:1'])
    expect(spawner.wave).toBe(1)
    expect(spawner.state).toBe('waiting')

    spawner.update(2)
    expect(spawner.wave).toBe(1)
    spawner.update(1)
    expect(events).toEqual(['start:1', 'cleared:1', 'start:2'])
    expect(spawner.wave).toBe(2)
    expect(spawner.aliveCount).toBe(1)

    handles[2]?.release()
    spawner.update(0)
    expect(events).toEqual(['start:1', 'cleared:1', 'start:2', 'cleared:2', 'complete:2'])
    expect(spawner.state).toBe('complete')
  })
})

describe('WaveSpawner 数据表与复用', () => {
  it('条目之间不额外等待：上一条目最后一次生成后立即开始下一条目', () => {
    const engine = createEngine()
    engine.pool.registerKind('enemy', { create: () => ({}) })
    engine.pool.registerKind('brute', { create: () => ({}) })

    const kinds: string[] = []
    const spawner = createWaveSpawner(engine, {
      table: {
        waves: [
          {
            entries: [
              { kind: 'enemy', count: 1, interval: 1 },
              { kind: 'brute', count: 1, interval: 1 },
            ],
          },
        ],
      },
      onSpawn: (handle) => kinds.push(handle.kind),
    })

    spawner.start()
    expect(kinds).toEqual(['enemy', 'brute'])
    expect(spawner.aliveCount).toBe(2)
  })

  it('生成失败不会跳过该条目，注册后继续生成', () => {
    const engine = createEngine()

    const spawner = createWaveSpawner(engine, {
      table: { waves: [{ entries: [{ kind: 'enemy', count: 1, interval: 0 }] }] },
    })

    expect(() => spawner.start()).toThrow()
    expect(spawner.state).toBe('spawning')

    engine.pool.registerKind('enemy', { create: () => ({}) })
    spawner.update(0)

    expect(spawner.aliveCount).toBe(1)
    expect(spawner.state).toBe('spawning')
  })

  it('自定义名称让多个刷怪器共存', () => {
    const engine = createEngine()
    engine.pool.registerKind('enemy', { create: () => ({}) })

    const table = { waves: [{ entries: [{ kind: 'enemy', count: 1, interval: 0 }] }] }
    createWaveSpawner(engine, { name: 'wave-a', table })
    createWaveSpawner(engine, { name: 'wave-b', table })

    expect(engine.systems.get('wave-a')).toBeDefined()
    expect(engine.systems.get('wave-b')).toBeDefined()
  })
})

describe('WaveSpawner 结束关卡', () => {
  it('随时结束回收全部敌人，结束后不再生成', () => {
    const engine = createEngine()
    engine.pool.registerKind('enemy', { create: () => ({}) })

    const spawner = createWaveSpawner(engine, {
      table: { waves: [{ entries: [{ kind: 'enemy', count: 2, interval: 0 }] }] },
    })

    spawner.start()
    expect(engine.pool.activeCount).toBe(2)

    let ended = 0
    spawner.on('ended', () => {
      ended += 1
    })

    spawner.end()
    expect(engine.pool.activeCount).toBe(0)
    expect(spawner.aliveCount).toBe(0)
    expect(spawner.state).toBe('ended')
    expect(ended).toBe(1)

    spawner.end()
    expect(ended).toBe(1)

    spawner.update(10)
    expect(engine.pool.activeCount).toBe(0)
  })
})
