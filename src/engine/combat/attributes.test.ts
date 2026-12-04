import { describe, expect, it } from 'vitest'
import { computeDamage, createAttributes } from './attributes'

describe('属性与伤害结算', () => {
  it('伤害扣血并夹紧到 0，死亡只报告一次', () => {
    const attributes = createAttributes({ maxHealth: 30 })

    expect(attributes.damage(12)).toEqual({ amount: 12, health: 18, killed: false })
    expect(attributes.damage(50)).toEqual({ amount: 18, health: 0, killed: true })
    expect(attributes.damage(10)).toEqual({ amount: 0, health: 0, killed: false })
    expect(attributes.alive).toBe(false)
  })

  it('非法或负伤害不扣血', () => {
    const attributes = createAttributes({ maxHealth: 20 })

    expect(attributes.damage(-5).amount).toBe(0)
    expect(attributes.damage(Number.NaN).amount).toBe(0)
    expect(attributes.health).toBe(20)
  })

  it('治疗不超过上限，死亡后不可治疗', () => {
    const attributes = createAttributes({ maxHealth: 20 })

    attributes.damage(5)
    attributes.heal(100)
    expect(attributes.health).toBe(20)

    attributes.damage(30)
    attributes.heal(5)
    expect(attributes.health).toBe(0)
  })

  it('reset 恢复满血并复活', () => {
    const attributes = createAttributes({ maxHealth: 20 })
    attributes.damage(30)

    attributes.reset()

    expect(attributes.health).toBe(20)
    expect(attributes.alive).toBe(true)
  })

  it('伤害按攻击减防御计算，最低 1，无攻击时为 0', () => {
    expect(computeDamage(10, 3)).toBe(7)
    expect(computeDamage(3, 10)).toBe(1)
    expect(computeDamage(0, 5)).toBe(0)
  })
})
