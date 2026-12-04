// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDamageFeed } from '../engine/combat/damageFeed'
import { DamageNumbers } from './DamageNumbers'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('伤害飘字层', () => {
  it('展示推送的伤害并标出击杀', () => {
    const feed = createDamageFeed()
    render(<DamageNumbers feed={feed} />)

    act(() => {
      feed.push({ x: 10, y: 20, amount: 7.6, killed: false })
    })
    expect(screen.getByText('8')).toBeTruthy()

    act(() => {
      feed.push({ x: 30, y: 40, amount: 12, killed: true })
    })
    expect(screen.getByText('12').className).toContain('is-kill')
  })

  it('飘字在生命周期结束后自动移除', () => {
    vi.useFakeTimers()
    const feed = createDamageFeed()
    render(<DamageNumbers feed={feed} />)

    act(() => {
      feed.push({ x: 0, y: 0, amount: 5, killed: false })
    })
    expect(screen.getByText('5')).toBeTruthy()

    act(() => {
      vi.advanceTimersByTime(900)
    })
    expect(screen.queryByText('5')).toBeNull()
  })

  it('后续推入的飘字不会延长已有飘字的寿命', () => {
    vi.useFakeTimers()
    const feed = createDamageFeed()
    render(<DamageNumbers feed={feed} />)

    act(() => {
      feed.push({ x: 0, y: 0, amount: 1, killed: false })
    })
    act(() => {
      vi.advanceTimersByTime(400)
    })
    act(() => {
      feed.push({ x: 0, y: 0, amount: 2, killed: false })
    })

    act(() => {
      vi.advanceTimersByTime(500)
    })
    expect(screen.queryByText('1')).toBeNull()
    expect(screen.getByText('2')).toBeTruthy()

    act(() => {
      vi.advanceTimersByTime(400)
    })
    expect(screen.queryByText('2')).toBeNull()
  })
})
