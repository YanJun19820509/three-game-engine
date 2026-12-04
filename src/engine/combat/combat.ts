import type { Attributes } from './attributes'
import { computeDamage } from './attributes'

export interface CombatHitEvent {
  targetId: string
  /** 实际扣除的生命 */
  amount: number
  /** 扣除后的生命 */
  health: number
  /** 本次是否致死 */
  killed: boolean
  /** 命中点（世界坐标），反馈层用来做特效与飘字 */
  position?: [number, number, number]
}

export interface CombatStrikeOptions {
  position?: [number, number, number]
}

export interface CombatService {
  /** 绑定实体的属性；返回取消注册函数 */
  register(targetId: string, attributes: Attributes): () => void
  get(targetId: string): Attributes | null
  /** 攻击结算：统一走攻击减防御，返回命中事件；目标不存在或未造成伤害时为 null */
  strike(targetId: string, attack: number, options?: CombatStrikeOptions): CombatHitEvent | null
  /** 直接施加伤害（环境伤害、坠落等）；目标不存在或未造成伤害时为 null */
  damage(targetId: string, amount: number, options?: CombatStrikeOptions): CombatHitEvent | null
  /** 订阅命中事件（只有实际扣血时才广播），返回取消订阅函数 */
  subscribe(listener: (event: CombatHitEvent) => void): () => void
}

/**
 * 战斗服务（#14）：所有伤害都从这里结算，便于统一接入受击反馈、飘字与掉落。
 * 目标用场景节点 id 或实体 id 标识，属性由调用方持有并注册。
 */
export function createCombatService(): CombatService {
  const targets = new Map<string, Attributes>()
  const listeners = new Set<(event: CombatHitEvent) => void>()

  const emit = (event: CombatHitEvent) => {
    for (const listener of [...listeners]) listener(event)
  }

  const applyDamage = (
    targetId: string,
    amount: number,
    options?: CombatStrikeOptions,
  ): CombatHitEvent | null => {
    const attributes = targets.get(targetId)
    if (!attributes) return null

    const result = attributes.damage(amount)
    // 已死亡或零伤害视为没有命中，避免重复的受击反馈
    if (result.amount <= 0) return null

    const event: CombatHitEvent = {
      targetId,
      amount: result.amount,
      health: result.health,
      killed: result.killed,
      ...(options?.position ? { position: options.position } : {}),
    }
    emit(event)
    return event
  }

  return {
    register(targetId, attributes) {
      targets.set(targetId, attributes)
      return () => {
        if (targets.get(targetId) === attributes) targets.delete(targetId)
      }
    },

    get: (targetId) => targets.get(targetId) ?? null,

    strike(targetId, attack, options) {
      const attributes = targets.get(targetId)
      if (!attributes) return null
      return applyDamage(targetId, computeDamage(attack, attributes.defense), options)
    },

    damage: applyDamage,

    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}
