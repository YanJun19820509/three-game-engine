import { describe, expect, it } from 'vitest'
import { createEngine } from '../Engine'

describe('EntityPool 场景集成', () => {
  it('切换场景时清空池并释放全部实体，旧句柄失效', () => {
    const engine = createEngine()
    engine.scenes.register({ id: 'a', url: '/scenes/a.json' })
    engine.scenes.register({ id: 'b', url: '/scenes/b.json' })
    engine.setScene('a')

    const disposed: object[] = []
    engine.pool.registerKind('enemy', {
      create: () => ({}),
      dispose: (entity) => disposed.push(entity),
    })
    const first = engine.pool.spawn('enemy')
    engine.pool.spawn('enemy')
    expect(engine.pool.activeCount).toBe(2)

    engine.setScene('b')

    expect(engine.pool.activeCount).toBe(0)
    expect(engine.pool.totalCount).toBe(0)
    expect(disposed).toHaveLength(2)
    expect(first.active).toBe(false)
    expect(() => first.entity).toThrow()
  })

  it('重复设置同一个场景不会清空池', () => {
    const engine = createEngine()
    engine.scenes.register({ id: 'a', url: '/scenes/a.json' })
    engine.setScene('a')

    engine.pool.registerKind('enemy', { create: () => ({}) })
    engine.pool.spawn('enemy')

    engine.setScene('a')
    expect(engine.pool.activeCount).toBe(1)
  })

  it('直接修改 store 的 sceneId 也会清空池', () => {
    const engine = createEngine()
    engine.scenes.register({ id: 'a', url: '/scenes/a.json' })
    engine.setScene('a')

    engine.pool.registerKind('enemy', { create: () => ({}) })
    engine.pool.spawn('enemy')

    engine.store.setState({ sceneId: null })

    expect(engine.pool.activeCount).toBe(0)
    expect(engine.pool.totalCount).toBe(0)
  })
})
