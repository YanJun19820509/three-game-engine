import { describe, expect, it, vi } from 'vitest'
import { createDamageFeed } from './damageFeed'

describe('伤害飘字数据源', () => {
  it('push 生成自增 id', () => {
    const feed = createDamageFeed()

    const first = feed.push({ x: 10, y: 20, amount: 5, killed: false })
    const second = feed.push({ x: 1, y: 2, amount: 7, killed: true })

    expect(first.id).toBeLessThan(second.id)
    expect(feed.items).toEqual([first, second])
  })

  it('超出上限时丢弃最旧的伤害', () => {
    const feed = createDamageFeed({ max: 2 })

    feed.push({ x: 0, y: 0, amount: 1, killed: false })
    feed.push({ x: 0, y: 0, amount: 2, killed: false })
    feed.push({ x: 0, y: 0, amount: 3, killed: false })

    expect(feed.items.map((item) => item.amount)).toEqual([2, 3])
  })

  it('remove 删除并通知订阅者', () => {
    const feed = createDamageFeed()
    const listener = vi.fn()
    feed.subscribe(listener)
    const item = feed.push({ x: 0, y: 0, amount: 9, killed: false })

    feed.remove(item.id)

    expect(feed.items).toEqual([])
    expect(listener).toHaveBeenCalled()
  })
})
