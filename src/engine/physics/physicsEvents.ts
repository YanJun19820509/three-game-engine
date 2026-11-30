/** 物理事件类型，与 react-three-game 的 GameEvents 对齐 */
export type PhysicsEventType = 'collision:enter' | 'collision:exit' | 'sensor:enter' | 'sensor:exit'

export interface PhysicsEvent {
  readonly type: PhysicsEventType
  /** 触发事件的节点运行时 id */
  readonly sourceNodeId: string | null
  /** 对方节点运行时 id */
  readonly targetNodeId: string | null
  /** 碰撞法线（世界坐标，指向 source） */
  readonly normal: readonly [number, number, number] | null
}

export type PhysicsEventHandler = (event: PhysicsEvent) => void

export interface PhysicsEventBus {
  emit(event: PhysicsEvent): void
  /** 订阅单类事件，返回取消函数 */
  on(type: PhysicsEventType, handler: PhysicsEventHandler): () => void
  /** 订阅全部物理事件 */
  onAny(handler: PhysicsEventHandler): () => void
}

/**
 * 引擎级物理事件总线（G-05）：
 * 把 react-three-game 的 GameEvents 归一化为与渲染层无关的载荷，
 * 供游戏系统、AI、音效等逻辑订阅，避免直接依赖官方事件结构。
 */
export function createPhysicsEventBus(): PhysicsEventBus {
  const listeners = new Map<PhysicsEventType, Set<PhysicsEventHandler>>()
  const anyListeners = new Set<PhysicsEventHandler>()

  return {
    emit(event) {
      listeners.get(event.type)?.forEach((handler) => handler(event))
      anyListeners.forEach((handler) => handler(event))
    },
    on(type, handler) {
      let set = listeners.get(type)
      if (!set) {
        set = new Set()
        listeners.set(type, set)
      }
      set.add(handler)
      return () => {
        set.delete(handler)
        if (set.size === 0) listeners.delete(type)
      }
    },
    onAny(handler) {
      anyListeners.add(handler)
      return () => {
        anyListeners.delete(handler)
      }
    },
  }
}
