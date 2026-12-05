import { describe, expect, it } from 'vitest'
import { createEntityPool, EntityPoolError } from './entityPool'

interface Enemy {
  hp: number
}

describe('EntityPool', () => {
  it('回收后再次生成复用同一实例与槽位，并触发 reset', () => {
    const pool = createEntityPool()
    let created = 0
    const reset: Enemy[] = []
    pool.registerKind<Enemy>('enemy', {
      create: () => ({ hp: ++created }),
      reset: (enemy) => {
        reset.push(enemy)
        enemy.hp = 100
      },
    })

    const first = pool.spawn<Enemy>('enemy')
    const entity = first.entity
    expect(pool.activeCount).toBe(1)
    expect(pool.totalCount).toBe(1)

    pool.release(first)
    expect(pool.activeCount).toBe(0)
    expect(pool.totalCount).toBe(1)

    const second = pool.spawn<Enemy>('enemy')
    expect(second.id).toBe(first.id)
    expect(second.entity).toBe(entity)
    expect(created).toBe(1)
    expect(reset).toEqual([entity])
  })

  it('已回收句柄不可再访问或重复释放，槽位复用也不会使其复活', () => {
    const pool = createEntityPool()
    pool.registerKind<Enemy>('enemy', { create: () => ({ hp: 100 }) })

    const handle = pool.spawn<Enemy>('enemy')
    handle.release()

    expect(handle.active).toBe(false)
    expect(() => handle.entity).toThrow(EntityPoolError)
    expect(() => pool.release(handle)).toThrow(EntityPoolError)

    const reused = pool.spawn<Enemy>('enemy')
    expect(reused.id).toBe(handle.id)
    expect(handle.active).toBe(false)
    expect(() => handle.entity).toThrow(EntityPoolError)
  })

  it('未注册类型与重复注册给出明确错误', () => {
    const pool = createEntityPool()

    expect(() => pool.spawn('enemy')).toThrow(EntityPoolError)
    expect(() => pool.spawn('enemy')).toThrow('未注册的实体类型: enemy')

    pool.registerKind<Enemy>('enemy', { create: () => ({ hp: 100 }) })
    expect(() => pool.registerKind<Enemy>('enemy', { create: () => ({ hp: 1 }) })).toThrow(
      '实体类型已注册: enemy',
    )
  })

  it('reset 抛错时槽位归还空闲列表，不会丢失', () => {
    const pool = createEntityPool()
    let shouldFail = false
    let created = 0
    pool.registerKind('enemy', {
      create: () => {
        created += 1
        return {}
      },
      reset: () => {
        if (shouldFail) throw new Error('reset failed')
      },
    })

    const first = pool.spawn('enemy')
    pool.release(first)

    shouldFail = true
    expect(() => pool.spawn('enemy')).toThrow('reset failed')
    expect(pool.activeCount).toBe(0)
    expect(pool.totalCount).toBe(1)

    shouldFail = false
    const again = pool.spawn('enemy')
    expect(again.id).toBe(first.id)
    expect(created).toBe(1)
  })

  it('release 钩子在回收时触发，槽位仍可复用', () => {
    const pool = createEntityPool()
    const released: Enemy[] = []
    pool.registerKind<Enemy>('enemy', {
      create: () => ({ hp: 100 }),
      release: (enemy) => released.push(enemy),
    })

    const handle = pool.spawn<Enemy>('enemy')
    const entity = handle.entity
    handle.release()

    expect(released).toEqual([entity])
    expect(pool.totalCount).toBe(1)
    expect(pool.spawn<Enemy>('enemy').entity).toBe(entity)
  })

  it('release 钩子抛错时槽位仍归还空闲列表', () => {
    const pool = createEntityPool()
    pool.registerKind('enemy', {
      create: () => ({}),
      release: () => {
        throw new Error('release failed')
      },
    })

    const handle = pool.spawn('enemy')
    expect(() => handle.release()).toThrow('release failed')
    expect(pool.activeCount).toBe(0)
    expect(pool.totalCount).toBe(1)
    expect(pool.spawn('enemy').id).toBe(handle.id)
  })

  it('activeHandles 按生成顺序返回活跃句柄，回收与清空后移除', () => {
    const pool = createEntityPool()
    pool.registerKind('enemy', { create: () => ({}) })
    pool.registerKind('coin', { create: () => ({}) })

    const first = pool.spawn('enemy')
    const second = pool.spawn('coin')
    expect(pool.activeHandles()).toEqual([first, second])

    pool.release(first)
    expect(pool.activeHandles()).toEqual([second])

    pool.clear()
    expect(pool.activeHandles()).toEqual([])
  })

  it('dispose 抛错时仍清空全部槽位，并抛出第一个错误', () => {
    const pool = createEntityPool()
    let disposed = 0
    pool.registerKind('enemy', {
      create: () => ({}),
      dispose: () => {
        disposed += 1
        if (disposed === 1) throw new Error('dispose failed')
      },
    })

    const first = pool.spawn('enemy')
    pool.spawn('enemy')

    expect(() => pool.clear()).toThrow('dispose failed')
    expect(disposed).toBe(2)
    expect(pool.activeCount).toBe(0)
    expect(pool.totalCount).toBe(0)
    expect(first.active).toBe(false)
  })
})
