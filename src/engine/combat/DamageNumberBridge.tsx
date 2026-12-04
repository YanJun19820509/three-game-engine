import { useThree } from '@react-three/fiber'
import { useEffect } from 'react'
import { Vector3 } from 'three'
import type { CombatService } from './combat'
import type { DamageFeed } from './damageFeed'

/**
 * 伤害飘字投影桥（#14）：命中点的世界坐标只有画布内能投影成屏幕坐标，
 * 这里转成 CSS 像素后写入 DOM 侧的数据源。
 */
export function DamageNumberBridge({
  combat,
  feed,
}: {
  combat: CombatService
  feed: DamageFeed
}) {
  const camera = useThree((state) => state.camera)
  const size = useThree((state) => state.size)

  useEffect(() => {
    const point = new Vector3()
    return combat.subscribe((event) => {
      if (!event.position || event.amount <= 0) return
      point.fromArray(event.position).project(camera)
      // 命中点落在相机背后时不显示
      if (point.z > 1) return
      feed.push({
        x: (point.x * 0.5 + 0.5) * size.width,
        y: (-point.y * 0.5 + 0.5) * size.height,
        amount: event.amount,
        killed: event.killed,
      })
    })
  }, [camera, combat, feed, size])

  return null
}
