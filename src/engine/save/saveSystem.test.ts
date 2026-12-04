import { describe, expect, it } from 'vitest'
import { createEngine } from '../Engine'
import { createSaveSystem, type SaveStorage } from './saveSystem'

/** 内存存档，模拟 localStorage */
function createMemoryStorage(): SaveStorage & { dump(): string | null } {
  let value: string | null = null
  return {
    getItem: () => value,
    setItem: (_key, next) => {
      value = next
    },
    dump: () => value,
  }
}

function createGame() {
  const engine = createEngine()
  engine.pool.registerKind('enemy', { create: () => ({}) })
  engine.pool.registerKind('coin', { create: () => ({}) })
  engine.scenes.register({ id: 'level-1', url: '/scenes/level-1.json' })
  engine.scenes.register({ id: 'level-2', url: '/scenes/level-2.json' })
  engine.setScene('level-1')
  return engine
}

describe('存档系统：序列化与读档', () => {
  it('保存版本、场景、实体与应用层状态，并在读档时恢复', () => {
    const engine = createGame()
    const storage = createMemoryStorage()
    let player = { position: [1, 2, 3] as [number, number, number] }

    const save = createSaveSystem(engine, {
      version: 2,
      storage,
      capture: () => ({ player }),
      restore: (state) => {
        player = state.player as typeof player
      },
    })

    engine.pool.spawn('enemy')
    engine.pool.spawn('enemy')
    engine.pool.spawn('coin')

    expect(save.save().ok).toBe(true)
    const raw = JSON.parse(storage.dump()!)
    expect(raw.version).toBe(2)
    expect(raw.sceneId).toBe('level-1')
    expect(raw.entities).toEqual(['enemy', 'enemy', 'coin'])

    // 模拟退出后重新进入：清空池、切换场景、打乱状态
    engine.pool.clear()
    engine.setScene(null)
    player = { position: [0, 0, 0] }

    const result = save.load()
    expect(result.ok).toBe(true)
    expect(engine.state.sceneId).toBe('level-1')
    expect(engine.pool.activeCount).toBe(3)
    expect(player.position).toEqual([1, 2, 3])
  })

  it('存档缺失时返回 missing，且不改动当前会话', () => {
    const engine = createGame()
    const save = createSaveSystem(engine, { version: 1, storage: createMemoryStorage() })

    const result = save.load()
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.reason).toBe('missing')
    expect(engine.state.sceneId).toBe('level-1')
  })
})

describe('存档系统：版本迁移', () => {
  it('旧版本经迁移后读档，迁移函数按顺序执行', () => {
    const engine = createGame()
    const storage = createMemoryStorage()
    storage.setItem(
      'save',
      JSON.stringify({ version: 1, savedAt: 1, sceneId: 'level-1', entities: [], state: { coins: 0 } }),
    )

    let restored: Record<string, unknown> | null = null
    const save = createSaveSystem(engine, {
      version: 3,
      storage,
      migrations: [
        {
          from: 1,
          migrate: (data) => ({
            ...data,
            state: { ...(data.state as Record<string, unknown>), coins: 10, hp: 100 },
          }),
        },
        {
          from: 2,
          migrate: (data) => ({
            ...data,
            state: { ...(data.state as Record<string, unknown>), hp: 120 },
          }),
        },
      ],
      restore: (state) => {
        restored = state
      },
    })

    const result = save.load()
    expect(result.ok).toBe(true)
    expect(restored).toEqual({ coins: 10, hp: 120 })
  })

  it('缺少迁移链时给出不兼容提示，且不清空当前进度', () => {
    const engine = createGame()
    const storage = createMemoryStorage()
    storage.setItem(
      'save',
      JSON.stringify({ version: 1, savedAt: 1, sceneId: 'level-2', entities: ['enemy'], state: {} }),
    )

    let restoreCalls = 0
    const save = createSaveSystem(engine, {
      version: 3,
      storage,
      migrations: [],
      restore: () => {
        restoreCalls += 1
      },
    })

    engine.pool.spawn('enemy')

    const result = save.load()
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.reason).toBe('incompatible')
    expect(result.message).toContain('1')
    expect(result.message).toContain('3')
    expect(engine.state.sceneId).toBe('level-1')
    expect(engine.pool.activeCount).toBe(1)
    expect(restoreCalls).toBe(0)
  })

  it('存档版本高于当前支持版本时拒绝读档', () => {
    const engine = createGame()
    const storage = createMemoryStorage()
    storage.setItem('save', JSON.stringify({ version: 99, sceneId: null, entities: [], state: {} }))

    const save = createSaveSystem(engine, { version: 2, storage })
    const result = save.load()
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.reason).toBe('incompatible')
  })

  it('损坏的存档返回 corrupt 而非抛错', () => {
    const engine = createGame()
    const storage = createMemoryStorage()
    storage.setItem('save', '{ not json')

    const save = createSaveSystem(engine, { version: 1, storage })
    const result = save.load()
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.reason).toBe('corrupt')
  })
})
