/** 通用撤销重做历史：past + present + future 三段式纯数据。 */
export interface History<T> {
  readonly past: readonly T[]
  readonly present: T
  readonly future: readonly T[]
}

export function createHistory<T>(present: T): History<T> {
  return { past: [], present, future: [] }
}

/** 压入新状态；撤销后再压入会丢弃重做分支，超出上限时丢最旧状态。 */
export function pushHistory<T>(history: History<T>, present: T, limit = 50): History<T> {
  const past = [...history.past, history.present]
  return {
    past: past.slice(Math.max(0, past.length - limit)),
    present,
    future: [],
  }
}

export function undoHistory<T>(history: History<T>): History<T> {
  if (history.past.length === 0) return history
  const previous = history.past[history.past.length - 1]
  return {
    past: history.past.slice(0, -1),
    present: previous,
    future: [history.present, ...history.future],
  }
}

export function redoHistory<T>(history: History<T>): History<T> {
  if (history.future.length === 0) return history
  const [next, ...rest] = history.future
  return {
    past: [...history.past, history.present],
    present: next,
    future: rest,
  }
}

export function canUndo<T>(history: History<T>): boolean {
  return history.past.length > 0
}

export function canRedo<T>(history: History<T>): boolean {
  return history.future.length > 0
}
