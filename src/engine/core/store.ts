import { useSyncExternalStore } from 'react'

/** 极简外部状态容器：不引入额外状态库，渲染层与游戏逻辑共用同一份状态。 */
export interface Store<T extends object> {
  getState(): T
  setState(patch: Partial<T> | ((state: T) => Partial<T>)): void
  subscribe(listener: () => void): () => void
}

export function createStore<T extends object>(initialState: T): Store<T> {
  let state = initialState
  const listeners = new Set<() => void>()

  return {
    getState: () => state,
    setState(patch) {
      const partial = typeof patch === 'function' ? patch(state) : patch
      const keys = Object.keys(partial) as (keyof T)[]
      const changed = keys.some((key) => !Object.is(state[key], partial[key]))
      if (!changed) return
      state = { ...state, ...partial }
      for (const listener of listeners) listener()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

/**
 * 订阅状态切片。选择器应返回原始值或稳定引用，
 * 返回新对象/数组会导致无限重渲染。
 */
export function useStoreSelector<T extends object, S>(
  store: Store<T>,
  selector: (state: T) => S,
): S {
  const getSnapshot = () => selector(store.getState())
  return useSyncExternalStore(store.subscribe, getSnapshot, getSnapshot)
}
