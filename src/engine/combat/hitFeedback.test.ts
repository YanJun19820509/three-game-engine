import { describe, expect, it, vi } from 'vitest'
import { createAttributes } from './attributes'
import { createCombatService } from './combat'
import { createHitFeedback } from './hitFeedback'

function setup() {
  const combat = createCombatService()
  combat.register('enemy-1', createAttributes({ maxHealth: 30 }))
  combat.register('enemy-2', createAttributes({ maxHealth: 30 }))
  return combat
}

describe('命中反馈：特效、音效与节流', () => {
  it('命中时播放火花与已注册音效，致死换成击杀音效', () => {
    const combat = setup()
    const hit = vi.fn()
    const play = vi.fn()
    const sfx = { has: () => true, play }

    createHitFeedback({ combat, fx: { hit }, sfx, now: () => 0 })
    combat.strike('enemy-1', 5, { position: [1, 2, 3] })
    combat.strike('enemy-1', 99, { position: [1, 2, 3] })

    expect(hit).toHaveBeenCalledTimes(2)
    expect(hit).toHaveBeenLastCalledWith([1, 2, 3])
    expect(play.mock.calls.map((call) => String(call[0]))).toEqual(['hit', 'hit-kill'])
  })

  it('同一目标 100ms 内的重复命中被节流，致死命中不受限', () => {
    const combat = setup()
    let clock = 0
    const hit = vi.fn()
    const onHit = vi.fn()

    createHitFeedback({ combat, fx: { hit }, onHit, now: () => clock })
    combat.strike('enemy-1', 5, { position: [0, 0, 0] })
    clock = 40
    combat.strike('enemy-1', 5, { position: [0, 0, 0] })
    expect(hit).toHaveBeenCalledTimes(1)
    expect(onHit).toHaveBeenCalledTimes(1)

    // 不同目标各自计时
    combat.strike('enemy-2', 5, { position: [0, 0, 0] })
    expect(hit).toHaveBeenCalledTimes(2)

    clock = 60
    combat.strike('enemy-1', 99, { position: [0, 0, 0] })
    expect(hit).toHaveBeenCalledTimes(3)
    expect(onHit).toHaveBeenCalledTimes(3)
  })

  it('没有命中点时不播特效，未注册音效时静默跳过', () => {
    const combat = setup()
    const hit = vi.fn()
    const play = vi.fn()

    createHitFeedback({ combat, fx: { hit }, sfx: { has: () => false, play } })
    combat.damage('enemy-1', 5)

    expect(hit).not.toHaveBeenCalled()
    expect(play).not.toHaveBeenCalled()
  })

  it('dispose 后不再消费命中事件', () => {
    const combat = setup()
    const hit = vi.fn()
    const feedback = createHitFeedback({ combat, fx: { hit } })

    feedback.dispose()
    combat.strike('enemy-1', 5, { position: [0, 0, 0] })

    expect(hit).not.toHaveBeenCalled()
  })
})
