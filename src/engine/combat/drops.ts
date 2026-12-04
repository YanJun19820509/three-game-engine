export interface DropEntry {
  /** 掉落物 id（物品或实体 kind） */
  id: string
  /** 掉落几率 0-1，默认 1 */
  chance?: number
  /** 数量，默认 1 */
  count?: number
}

export interface DropStack {
  id: string
  count: number
}

/**
 * 掉落表（#14）：纯函数，rng 可注入便于测试。
 * 几率 0 必不掉、1 必掉，数量至少 1。
 */
export function rollDrops(
  table: readonly DropEntry[],
  rng: () => number = Math.random,
): DropStack[] {
  const stacks: DropStack[] = []
  for (const entry of table) {
    const chance = Math.min(1, Math.max(0, entry.chance ?? 1))
    if (chance <= 0) continue
    if (chance < 1 && rng() >= chance) continue
    stacks.push({ id: entry.id, count: Math.max(1, Math.floor(entry.count ?? 1)) })
  }
  return stacks
}
