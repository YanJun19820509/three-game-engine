import type { Engine } from '../Engine'
import { createLoadingPipeline, type LoadingPipeline, type LoadingState } from './loadingPipeline'

/** 游戏流程状态：启动 → 加载 → 游玩 ↔ 暂停，以及结束 */
export type GameFlowState = 'boot' | 'loading' | 'play' | 'pause' | 'gameover'

export interface GameFlowOptions {
  /** 进入游戏时切换到的场景 id */
  sceneId?: string
  /** 加载流水线；默认空管线（立即完成） */
  pipeline?: LoadingPipeline
}

export interface GameFlow {
  readonly state: GameFlowState
  /** 当前加载状态（进度、当前阶段、错误） */
  readonly loading: LoadingState
  /** 订阅加载状态变化，返回取消订阅函数 */
  subscribeLoading(listener: (state: LoadingState) => void): () => void
  /** 订阅状态变化，返回取消订阅函数 */
  subscribe(listener: (state: GameFlowState) => void): () => void
  /** boot / gameover → loading → play；加载任务完成后自动进入 play。传入 sceneId 可覆盖默认场景 */
  start(sceneId?: string): Promise<void>
  /** 加载失败后重试；成功后自动进入 play */
  retry(): Promise<void>
  pause(): void
  resume(): void
  gameOver(): void
  /** 回到主菜单：清空场景、冻结引擎并回到 boot */
  returnToMenu(): void
}

export function createGameFlow(engine: Engine, options: GameFlowOptions = {}): GameFlow {
  let state: GameFlowState = 'boot'
  const listeners = new Set<(state: GameFlowState) => void>()
  const pipeline = options.pipeline ?? createLoadingPipeline([])
  /** 加载令牌：返回主菜单或重新开始时让过期加载失效 */
  let loadToken = 0

  const setState = (next: GameFlowState) => {
    if (state === next) return
    state = next
    for (const listener of listeners) listener(next)
  }

  /** 跨 await 读取状态，避免 TS 把变量收窄成进入异步前的字面量类型 */
  const getState = (): GameFlowState => state

  /** 冻结引擎并切到菜单输入上下文 */
  const enterUi = () => {
    engine.pause()
    engine.input.setContext('ui')
  }

  /** 恢复引擎并交还游戏输入 */
  const enterGame = () => {
    engine.resume()
    engine.input.setContext('game')
  }

  // boot 期间（主菜单）保持冻结，直到开始游戏
  enterUi()

  return {
    get state() {
      return getState()
    },

    get loading() {
      return pipeline.state
    },

    subscribeLoading(listener) {
      return pipeline.subscribe(listener)
    },

    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },

    async start(sceneId) {
      if (state !== 'boot' && state !== 'gameover') return

      const targetScene = sceneId ?? options.sceneId
      if (targetScene) engine.setScene(targetScene)
      enterUi()
      setState('loading')

      const token = ++loadToken
      const ok = await pipeline.run()
      // 加载期间可能被要求返回主菜单或重新开始
      if (token !== loadToken || getState() !== 'loading') return
      // 失败时停在加载页，由 UI 展示错误并调用 retry
      if (!ok) return

      enterGame()
      setState('play')
    },

    async retry() {
      if (getState() !== 'loading') return
      const ok = await pipeline.retry()
      if (!ok || getState() !== 'loading') return
      enterGame()
      setState('play')
    },

    pause() {
      if (state !== 'play') return
      enterUi()
      setState('pause')
    },

    resume() {
      if (state !== 'pause') return
      enterGame()
      setState('play')
    },

    gameOver() {
      if (state !== 'play' && state !== 'pause') return
      enterUi()
      setState('gameover')
    },

    returnToMenu() {
      if (state === 'boot') return
      // 让仍在进行的加载失效，避免其完成后把流程带回 play
      loadToken += 1
      pipeline.cancel()
      enterUi()
      engine.setScene(null)
      engine.tweens.clear()
      setState('boot')
    },
  }
}
