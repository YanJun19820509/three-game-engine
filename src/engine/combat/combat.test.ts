import { describe, expect, it, vi } from 'vitest'
import { createAttributes } from './attributes'
import { createCombatService, type CombatHitEvent } from './combat'

describe('战斗服务：统一伤害入口与命中事件', () => {
  it('strike 按防御结算并广播命中事件', () => {
    const combat = createCombatService()
    combat.register('enemy-1', createAttributes({ maxHealth: 40, defense: 5 }))
    const events: CombatHitEvent[] = []
    combat.subscribe((event) => events.push(event))

    const hit = combat.strike('enemy-1', 12, { position: [1, 2, 3] })

    expect(hit).toEqual({
      targetId: 'enemy-1',
      amount: 7,
      health: 33,
      killed: false,
      position: [1, 2, 3],
    })
    expect(events).toHaveLength(1)
  })

  it('未知目标返回 null 且不广播', () => {
    const combat = createCombatService()
    const listener = vi.fn()
    combat.subscribe(listener)

    expect(combat.strike('nobody', 10)).toBe(null)
    expect(listener).not.toHaveBeenCalled()
  })

  it('击杀事件只广播一次，后续攻击不再扣血', () => {
    const combat = createCombatService()
    combat.register('enemy-1', createAttributes({ maxHealth: 10 }))
    const killed: boolean[] = []
    combat.subscribe((event) => killed.push(event.killed))

    combat.strike('enemy-1', 50)
    combat.strike('enemy-1', 50)

    expect(killed).toEqual([true])
    expect(combat.get('enemy-1')?.health).toBe(0)
  })

  it('register 返回取消注册函数', () => {
    const combat = createCombatService()
    combat.register('enemy-1', createAttributes({ maxHealth: 10 }))

    const unregister = combat.register('enemy-2', createAttributes({ maxHealth: 10 }))
    unregister()

    expect(combat.get('enemy-2')).toBe(null)
    expect(combat.get('enemy-1')).not.toBe(null)
  })

  it('damage 直接施加环境伤害并广播', () => {
    const combat = createCombatService()
    combat.register('player', createAttributes({ maxHealth: 100 }))
    const amounts: number[] = []
    combat.subscribe((event) => amounts.push(event.amount))

    combat.damage('player', 25)

    expect(amounts).toEqual([25])
    expect(combat.get('player')?.health).toBe(75)
  })

  it('取消订阅后不再收到事件', () => {
    const combat = createCombatService()
    combat.register('player', createAttributes({ maxHealth: 100 }))
    const listener = vi.fn()
    const unsubscribe = combat.subscribe(listener)
    unsubscribe()

    combat.damage('player', 10)

    expect(listener).not.toHaveBeenCalled()
  })
})
