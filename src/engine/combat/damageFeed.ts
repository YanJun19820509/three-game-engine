export interface ScreenDamage {
  id: number
  /** 屏幕坐标（CSS 像素） */
  x: number
  y: number
  amount: number
  killed: boolean
}

export interface DamageFeed {
  readonly items: readonly ScreenDamage[]
  push(item: Omit<ScreenDamage, 'id'>): ScreenDamage
  remove(id: number): void
  subscribe(listener: () => void): () => void
}

export interface DamageFeedOptions {
  /** 同时存在的上限，默认 24，防止刷屏拖慢 DOM */
  max?: number
}

/**
 * 飘字数据源（#14）：画布内的投影桥接写入，DOM 层订阅渲染。
 * 不放在 React state 里，避免每条伤害都触发整个应用重渲染。
 */
export function createDamageFeed(options: DamageFeedOptions = {}): DamageFeed {
  const max = Math.max(1, options.max ?? 24)
  const listeners = new Set<() => void>()
  let items: ScreenDamage[] = []
  let nextId = 1

  const notify = () => {
    for (const listener of [...listeners]) listener()
  }

  return {
    get items() {
      return items
    },

    push(item) {
      const entry: ScreenDamage = { ...item, id: nextId }
      nextId += 1
      items = [...items, entry].slice(-max)
      notify()
      return entry
    },

    remove(id) {
      const next = items.filter((item) => item.id !== id)
      if (next.length === items.length) return
      items = next
      notify()
    },

    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}
