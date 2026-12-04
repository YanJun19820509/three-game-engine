export interface AttributesConfig {
  /** 最大生命，至少 1 */
  maxHealth: number
  /** 攻击力，默认 0 */
  attack?: number
  /** 防御力，默认 0 */
  defense?: number
}

export interface DamageResult {
  /** 实际扣除的生命 */
  amount: number
  /** 扣除后的生命 */
  health: number
  /** 本次伤害是否致死（仅第一次归零时为 true） */
  killed: boolean
}

export interface Attributes {
  readonly maxHealth: number
  readonly health: number
  readonly attack: number
  readonly defense: number
  readonly alive: boolean
  /** 扣血：夹紧到 0，死亡只报告一次 */
  damage(amount: number): DamageResult
  /** 治疗：不超过上限，死亡后无效 */
  heal(amount: number): void
  /** 恢复到满血（对象池复用时调用） */
  reset(): void
}

/** 攻击对防御的结算：至少造成 1 点伤害；没有攻击力时为 0 */
export function computeDamage(attack: number, defense: number): number {
  if (!Number.isFinite(attack) || attack <= 0) return 0
  const mitigation = Number.isFinite(defense) ? Math.max(0, defense) : 0
  return Math.max(1, Math.round(attack - mitigation))
}

export function createAttributes(config: AttributesConfig): Attributes {
  const maxHealth = Math.max(1, Math.floor(sanitize(config.maxHealth, 1)))
  const attack = sanitize(config.attack, 0)
  const defense = sanitize(config.defense, 0)
  let health = maxHealth

  return {
    maxHealth,
    get health() {
      return health
    },
    attack,
    defense,
    get alive() {
      return health > 0
    },
    damage(amount) {
      if (!Number.isFinite(amount) || amount <= 0 || health <= 0) {
        return { amount: 0, health, killed: false }
      }
      const applied = Math.min(amount, health)
      health -= applied
      return { amount: applied, health, killed: health === 0 }
    },
    heal(amount) {
      if (!Number.isFinite(amount) || amount <= 0 || health <= 0) return
      health = Math.min(maxHealth, health + amount)
    },
    reset() {
      health = maxHealth
    },
  }
}

/** 非数字或负数统一钳制，避免 NaN 流入属性 */
function sanitize(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback
  return Math.max(0, value)
}
