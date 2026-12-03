import type { GameFlow, System } from '../../engine'

/** Esc / 手柄 Start 切换暂停：暂停时切换到 ui 上下文，屏蔽游戏动作。 */
export function createPauseSystem(flow: GameFlow): System {
  return {
    name: 'pause-on-escape',
    runWhilePaused: true,
    update({ engine }) {
      if (!engine.input.wasPressed('pause')) return
      if (flow.state === 'play') flow.pause()
      else if (flow.state === 'pause') flow.resume()
    },
  }
}
