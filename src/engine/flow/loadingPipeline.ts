export interface LoadingStage {
  /** 阶段标识，UI 用 `loading.stage.<id>` 取文案 */
  id: string
  /** 进度权重，默认 1 */
  weight?: number
  /** 加载任务；通过 report(0-1) 汇报本阶段进度 */
  load: (report: (fraction: number) => void) => Promise<void> | void
}

export type LoadingStatus = 'idle' | 'running' | 'error' | 'done'

export interface LoadingState {
  status: LoadingStatus
  /** 当前阶段 id；idle / done 时为 null */
  stageId: string | null
  /** 0-1 的总进度（按阶段权重归一化） */
  progress: number
  /** 失败信息，成功时为 null */
  error: string | null
}

export interface LoadingPipeline {
  readonly state: LoadingState
  subscribe(listener: (state: LoadingState) => void): () => void
  /** 从头运行全部阶段；返回是否全部成功 */
  run(): Promise<boolean>
  /** 从失败阶段继续；非失败状态直接返回是否已完成 */
  retry(): Promise<boolean>
  /** 取消当前运行：后续阶段与进度回调不再写状态 */
  cancel(): void
}

/**
 * 加载流水线（#11）：
 * - 阶段逐个执行，总进度按权重归一化，阶段内用 report 汇报真实进度
 * - 失败即停，记录失败阶段；重试只重跑失败阶段及其后续，已完成的阶段不重复
 * - 状态通过 subscribe 推给流程与加载页，避免轮询
 */
export function createLoadingPipeline(stages: readonly LoadingStage[]): LoadingPipeline {
  const weights = stages.map((stage) => Math.max(0, stage.weight ?? 1))
  const total = weights.reduce((sum, weight) => sum + weight, 0)
  let state: LoadingState = { status: 'idle', stageId: null, progress: 0, error: null }
  const listeners = new Set<(state: LoadingState) => void>()
  /** 运行令牌：新一轮运行让旧运行的阶段回调失效 */
  let token = 0
  let failedIndex = 0

  const setState = (patch: Partial<LoadingState>) => {
    state = { ...state, ...patch }
    for (const listener of [...listeners]) listener(state)
  }

  const runFrom = async (startIndex: number): Promise<boolean> => {
    const id = ++token
    let completed = weights.slice(0, startIndex).reduce((sum, weight) => sum + weight, 0)

    setState({
      status: 'running',
      stageId: stages[startIndex]?.id ?? null,
      progress: total === 0 ? 1 : completed / total,
      error: null,
    })

    for (let index = startIndex; index < stages.length; index += 1) {
      const stage = stages[index]
      const weight = weights[index]
      setState({ stageId: stage.id, progress: total === 0 ? 1 : completed / total })

      try {
        await stage.load((fraction) => {
          if (id !== token) return
          const clamped = Number.isFinite(fraction) ? Math.max(0, Math.min(1, fraction)) : 0
          setState({ progress: total === 0 ? 1 : (completed + weight * clamped) / total })
        })
      } catch (error) {
        if (id !== token) return false
        failedIndex = index
        setState({
          status: 'error',
          stageId: stage.id,
          progress: total === 0 ? 0 : completed / total,
          error: error instanceof Error ? error.message : String(error),
        })
        return false
      }

      if (id !== token) return false
      completed += weight
      setState({ progress: total === 0 ? 1 : completed / total })
    }

    failedIndex = 0
    setState({ status: 'done', stageId: null, progress: 1 })
    return true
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

    run: () => runFrom(0),

    retry() {
      if (state.status !== 'error') return Promise.resolve(state.status === 'done')
      return runFrom(failedIndex)
    },

    cancel() {
      token += 1
      if (state.status !== 'running') return
      setState({ status: 'idle', stageId: null, progress: 0, error: null })
    },
  }
}
