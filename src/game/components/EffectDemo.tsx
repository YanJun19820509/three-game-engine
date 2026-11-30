import { useGameEvent } from 'react-three-game/viewer'
import { fx } from '../game'

/**
 * G-13 演示：检查点触发时通过命令式特效服务播放
 * 命中火花 + 地面贴花（`fx.hit`），验证粒子与贴花管线。
 */
export function EffectDemo() {
  useGameEvent('checkpoint:enter', () => {
    fx.hit([2, 0.02, 2], { normal: [0, 1, 0], count: 20, decalSize: 1.6 })
  })
  return null
}
