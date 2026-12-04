import { useEffect } from 'react'
import { useSceneComponents } from 'react-three-game/viewer'
import {
  CHARACTER_CONTROLLER_COMPONENT,
  type CharacterControllerHandle,
} from '../../engine'
import { registerPlayerSaveAdapter } from '../game'

/**
 * 玩家位置存档桥（issue #8）：
 * 把画布内的第一个角色句柄注册给 game.ts 的存档系统，不渲染任何 DOM。
 */
export function PlayerSaveBridge() {
  const characters = useSceneComponents(CHARACTER_CONTROLLER_COMPONENT)
  const handle = characters[0]?.value as CharacterControllerHandle | undefined

  useEffect(() => {
    if (!handle) return
    registerPlayerSaveAdapter({
      capture() {
        const position = handle.position
        if (!position) return null
        return { position: [position[0], position[1], position[2]], yaw: handle.yaw }
      },
      restore(state) {
        const position = state.position
        if (
          !Array.isArray(position) ||
          position.length !== 3 ||
          position.some((value) => typeof value !== 'number')
        ) {
          throw new Error('存档中的玩家位置非法')
        }
        const yaw = typeof state.yaw === 'number' ? state.yaw : undefined
        // 角色尚未就绪时抛错：让存档系统回滚并提示，避免静默丢失位置
        if (!handle.teleport(position as [number, number, number], yaw)) {
          throw new Error('角色尚未就绪，无法恢复玩家位置')
        }
      },
    })
    return () => registerPlayerSaveAdapter(null)
  }, [handle])

  return null
}
