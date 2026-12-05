import type { SfxPool } from '../audio/sfxPool'
import type { EffectsService } from '../fx/EffectsService'
import type { CombatHitEvent, CombatService } from './combat'

export interface HitFeedbackOptions {
  combat: CombatService
  /** 命中特效；省略则不播特效 */
  fx?: Pick<EffectsService, 'hit'>
  /** 音效池；未注册的音效名自动跳过 */
  sfx?: Pick<SfxPool, 'play' | 'has'>
  /** 同一目标两次反馈的最小间隔（毫秒），默认 100；致死命中不受限 */
  throttleMs?: number
  /** 时钟，默认 performance.now；测试可注入 */
  now?: () => number
  /** 未被节流的命中回调（受击闪白、震屏等） */
  onHit?: (event: CombatHitEvent) => void
}

export interface HitFeedback {
  /** 取消订阅并清空节流记录 */
  dispose(): void
}

const DEFAULT_THROTTLE_MS = 100

/**
 * 命中反馈（#14）：只订阅一次战斗事件，统一触发特效、音效与受击表现。
 * - 同一目标 100ms 内的重复命中只结算一次反馈，避免连击闪烁与爆音
 * - 致死命中绕过节流，保证击杀反馈稳定出现
 * - 音效按名字可选：未注册时静默跳过，接入资源后再定义即可生效
 */
export function createHitFeedback(options: HitFeedbackOptions): HitFeedback {
  const throttleMs = Math.max(0, options.throttleMs ?? DEFAULT_THROTTLE_MS)
  const now = options.now ?? (() => performance.now())
  const lastAt = new Map<string, number>()

  const unsubscribe = options.combat.subscribe((event) => {
    if (event.amount <= 0) return

    const at = now()
    const last = lastAt.get(event.targetId) ?? -Infinity
    // 击杀必须反馈；普通命中按目标节流
    if (!event.killed && at - last < throttleMs) return
    lastAt.set(event.targetId, at)

    options.onHit?.(event)
    if (event.position) options.fx?.hit(event.position)

    const name = event.killed ? 'hit-kill' : 'hit'
    if (options.sfx?.has(name)) options.sfx.play(name)
  })

  return {
    dispose() {
      unsubscribe()
      lastAt.clear()
    },
  }
}
