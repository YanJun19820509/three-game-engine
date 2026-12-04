import type { PrefabInstanceStatus } from 'react-three-game/viewer'

/** idle 表示还没有预制体实例上报过状态 */
export type SceneLoadPhase = PrefabInstanceStatus['phase'] | 'idle'

export interface SceneLoadState {
  /** 当前加载的场景 id；用于判断是否复用已就绪的结果 */
  sceneId: string | null
  /** 尝试计数：SceneHost 用它做 PrefabInstance 的 key，自增即强制重新加载 */
  attempt: number
  phase: SceneLoadPhase
  error: string | null
}

export interface SceneLoadGate {
  readonly state: SceneLoadState
  subscribe(listener: (state: SceneLoadState) => void): () => void
  /**
   * 准备加载指定场景：场景变化、上一轮失败或尚未开始时开启新一轮（attempt 自增）。
   * 场景已就绪或正在加载时保持不变，避免重复挂载。返回是否开始了新一轮。
   */
  prepare(sceneId: string): boolean
  /** 等待本轮场景就绪；已报错时立即拒绝 */
  wait(): Promise<void>
  /** SceneHost 转交 PrefabInstance 的 onStatus；过期 attempt 的上报会被忽略 */
  report(status: PrefabInstanceStatus, attempt?: number): void
  /** 场景卸载（回主菜单）：结束等待并回到 idle，下次进入会重新开始 */
  reset(): void
}

/**
 * 场景加载门（#13）：把画布内 `PrefabInstance` 的 loading → compiling → ready 阶段
 * 桥接给加载流水线。画布外无法直接访问 PrefabInstance，所以状态收敛到这里，
 * 加载阶段等待它，加载页通过流水线拿到进度。
 */
export function createSceneLoadGate(): SceneLoadGate {
  let state: SceneLoadState = { sceneId: null, attempt: 0, phase: 'idle', error: null }
  const listeners = new Set<(state: SceneLoadState) => void>()
  let waiters: Array<{ resolve: () => void; reject: (error: Error) => void }> = []

  const setState = (patch: Partial<SceneLoadState>) => {
    state = { ...state, ...patch }
    for (const listener of [...listeners]) listener(state)
  }

  const settle = (action: 'resolve' | 'reject', error?: Error) => {
    const pending = waiters
    waiters = []
    for (const waiter of pending) {
      if (action === 'resolve') waiter.resolve()
      else waiter.reject(error ?? new Error('场景加载失败'))
    }
  }

  return {
    get state() {
      return state
    },

    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },

    prepare(sceneId) {
      if (state.sceneId === sceneId && state.phase !== 'error' && state.phase !== 'idle') {
        return false
      }
      // 旧等待已被新的尝试取代：直接放行，调用方用流水线令牌判断是否继续
      settle('resolve')
      setState({ sceneId, attempt: state.attempt + 1, phase: 'loading', error: null })
      return true
    },

    wait() {
      if (state.phase === 'ready') return Promise.resolve()
      if (state.phase === 'error') {
        return Promise.reject(new Error(state.error ?? '场景加载失败'))
      }
      return new Promise<void>((resolve, reject) => {
        waiters.push({ resolve, reject })
      })
    },

    report(status, attempt = state.attempt) {
      // 旧实例卸载前可能还有排队中的上报，丢弃以免新场景被提前判定就绪
      if (attempt !== state.attempt) return
      if (status.phase === 'error') {
        const message =
          status.error instanceof Error
            ? status.error.message
            : String(status.error ?? '场景加载失败')
        setState({ phase: 'error', error: message })
        settle('reject', new Error(message))
        return
      }
      if (status.phase === 'ready' || status.phase === 'active') {
        setState({ phase: 'ready', error: null })
        settle('resolve')
        return
      }
      setState({ phase: status.phase })
    },

    reset() {
      settle('reject', new Error('场景加载已取消'))
      setState({ sceneId: null, phase: 'idle', error: null })
    },
  }
}
