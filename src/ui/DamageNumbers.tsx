import { useEffect, useRef, useState } from 'react'
import type { DamageFeed, ScreenDamage } from '../engine/combat/damageFeed'

/** 单条飘字的生命周期（毫秒），与 styles.css 的动画时长保持一致 */
const LIFETIME_MS = 900

/** 伤害飘字 DOM 层（#14）：订阅数据源渲染，按条目各自计时后移除。 */
export function DamageNumbers({ feed }: { feed: DamageFeed }) {
  const [items, setItems] = useState<readonly ScreenDamage[]>(() => feed.items)
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>())

  useEffect(() => {
    const sync = () => setItems(feed.items)
    const unsubscribe = feed.subscribe(sync)
    sync()
    return unsubscribe
  }, [feed])

  // 每条飘字只在首次出现时计时，避免后续 push 把老飘字的寿命一起重置
  useEffect(() => {
    for (const item of items) {
      if (timers.current.has(item.id)) continue
      const timer = setTimeout(() => {
        timers.current.delete(item.id)
        feed.remove(item.id)
      }, LIFETIME_MS)
      timers.current.set(item.id, timer)
    }
  }, [feed, items])

  // 卸载时清掉未触发的计时器
  useEffect(() => {
    const pending = timers.current
    return () => {
      for (const timer of pending.values()) clearTimeout(timer)
      pending.clear()
    }
  }, [])

  return (
    <div className="damage-layer" aria-live="off">
      {items.map((item) => (
        <span
          key={item.id}
          className={`damage-number${item.killed ? ' is-kill' : ''}`}
          style={{ left: `${item.x}px`, top: `${item.y}px` }}
        >
          {Math.round(item.amount)}
        </span>
      ))}
    </div>
  )
}
