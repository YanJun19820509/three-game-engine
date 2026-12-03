import { useSyncExternalStore, type ReactNode } from 'react'
import type { GameFlow, GameFlowState } from '../engine/flow/gameFlow'

export interface GameSceneEntry {
  id: string
  label: string
}

export interface GameUiProps {
  flow: GameFlow
  /** 主菜单除默认场景外可进入的场景 */
  scenes?: readonly GameSceneEntry[]
}

/** 只订阅离散流程状态，逐帧数据不进 React 树 */
export function useGameFlowState(flow: GameFlow): GameFlowState {
  return useSyncExternalStore(
    flow.subscribe,
    () => flow.state,
    () => flow.state,
  )
}

/** 覆盖层容器：菜单期间接管指针与焦点 */
function Overlay({ children }: { children: ReactNode }) {
  return <div className="ui-layer is-modal">{children}</div>
}

/** DOM UI 覆盖层：主菜单、加载页与暂停菜单 */
export function GameUi({ flow, scenes = [] }: GameUiProps) {
  const state = useGameFlowState(flow)

  if (state === 'boot') {
    return (
      <Overlay>
        <section className="menu-panel" aria-label="主菜单">
          <h1>Three Game Engine</h1>
          <p className="menu-subtitle">基于 react-three-game 的引擎骨架</p>
          <div className="menu-actions">
            <button type="button" className="menu-button" autoFocus onClick={() => void flow.start()}>
              开始游戏
            </button>
            {scenes.map((scene) => (
              <button
                key={scene.id}
                type="button"
                className="menu-button is-secondary"
                onClick={() => void flow.start(scene.id)}
              >
                {scene.label}
              </button>
            ))}
          </div>
        </section>
      </Overlay>
    )
  }

  if (state === 'loading') {
    return (
      <Overlay>
        <section className="menu-panel" aria-live="polite">
          <h1>正在加载…</h1>
        </section>
      </Overlay>
    )
  }

  if (state === 'pause') {
    return (
      <Overlay>
        <section className="menu-panel" aria-label="暂停菜单">
          <h1>已暂停</h1>
          <div className="menu-actions">
            <button type="button" className="menu-button" autoFocus onClick={() => flow.resume()}>
              继续游戏
            </button>
            <button type="button" className="menu-button is-secondary" onClick={() => flow.returnToMenu()}>
              返回主菜单
            </button>
          </div>
        </section>
      </Overlay>
    )
  }

  return null
}

