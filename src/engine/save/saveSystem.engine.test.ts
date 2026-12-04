import { describe, expect, it } from 'vitest'
import { createEngine } from '../Engine'
import { createSaveSystem, type SaveStorage } from './saveSystem'

function createMemoryStorage(): SaveStorage {
  let value: string | null = null
  return {
    getItem: () => value,
    setItem: (_key, next) => {
      value = next
    },
  }
}

describe('存档系统：引擎集成', () => {
  it('读档时切换场景并重建活跃实体', () => {
    const engine = createEngine()
    engine.pool.registerKind('enemy', { create: () => ({}) })
    engine.scenes.register({ id: 'level-1', url: '/scenes/level-1.json' })
    engine.scenes.register({ id: 'level-2', url: '/scenes/level-2.json' })
    engine.setScene('level-2')

    const storage = createMemoryStorage()
    const save = createSaveSystem(engine, { version: 1, storage })

    engine.pool.spawn('enemy')
    engine.pool.spawn('enemy')
    save.save()

    // 模拟退出：换场景会清空对象池
    engine.setScene('level-1')
    expect(engine.pool.activeCount).toBe(0)

    expect(save.load().ok).toBe(true)
    expect(engine.state.sceneId).toBe('level-2')
    expect(engine.pool.activeCount).toBe(2)
  })

  it('应用层恢复抛错时回滚到读档前的场景与实体', () => {
    const engine = createEngine()
    engine.pool.registerKind('enemy', { create: () => ({}) })
    engine.scenes.register({ id: 'level-1', url: '/scenes/level-1.json' })
    engine.scenes.register({ id: 'level-2', url: '/scenes/level-2.json' })
    engine.setScene('level-1')

    const storage = createMemoryStorage()
    let player = { zone: 'start', broken: false }

    const save = createSaveSystem(engine, {
      version: 1,
      storage,
      capture: () => ({ player }),
      restore: (state) => {
        const next = state.player as typeof player
        if (next.broken) throw new Error('玩家节点尚未就绪')
        player = next
      },
    })

    engine.pool.spawn('enemy')
    // 存档里的玩家状态会在读档时触发恢复失败
    player = { zone: 'saved', broken: true }
    save.save()

    engine.pool.spawn('enemy')
    engine.pool.spawn('enemy')
    player = { zone: 'start', broken: false }
    const beforeScenes = engine.state.sceneId
    const beforeCount = engine.pool.activeCount

    const result = save.load()

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.reason).toBe('failed')
    expect(engine.state.sceneId).toBe(beforeScenes)
    expect(engine.pool.activeCount).toBe(beforeCount)
    expect(player).toEqual({ zone: 'start', broken: false })
  })
})
