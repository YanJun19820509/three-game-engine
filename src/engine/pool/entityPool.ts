/** 对象池错误：未注册类型、重复注册、句柄失效等。 */
export class EntityPoolError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'EntityPoolError'
  }
}

/** 实体类型的创建与生命周期钩子。 */
export interface EntityKindDefinition<E extends object> {
  /** 创建实体实例；每个槽位只调用一次，回收后复用同一实例 */
  create: () => E
  /** 槽位被再次生成时重置实例状态（位置、可见性、生命值等） */
  reset?: (entity: E) => void
  /**
   * 句柄被回收时调用（隐藏实例、注销外部注册）；槽位保留可复用，
   * 因此这里不能释放需要复用的资源，资源释放放在 dispose。
   */
  release?: (entity: E) => void
  /** 清空池或切换场景时释放资源 */
  dispose?: (entity: E) => void
}

/** 指向某个槽位的句柄；回收后永久失效，不会因槽位复用而复活。 */
export interface EntityHandle<E extends object = object> {
  /** 槽位 id（同一槽位复用时会重复出现） */
  readonly id: number
  readonly kind: string
  /** 句柄是否仍指向活跃实体 */
  readonly active: boolean
  /** 活跃实体；句柄已回收时抛出 EntityPoolError */
  readonly entity: E
  /** 回收实体，等价于 pool.release(handle) */
  release(): void
}

export interface EntityPool {
  /** 注册实体类型；同一类型重复注册会抛出 EntityPoolError */
  registerKind<E extends object>(kind: string, definition: EntityKindDefinition<E>): void
  /**
   * 从空闲槽位生成实体；没有空闲槽位时调用 create 新建。
   * 类型未注册时抛出 EntityPoolError。
   */
  spawn<E extends object = object>(kind: string): EntityHandle<E>
  /** 回收句柄；句柄已回收或不属于本池时抛出 EntityPoolError */
  release(handle: EntityHandle): void
  /** 清空所有槽位并释放全部实体（引擎切换场景时自动调用） */
  clear(): void
  /** 当前全部活跃实体的句柄（按生成顺序），用于存档等快照场景 */
  activeHandles(): readonly EntityHandle[]
  /** 当前活跃实体数 */
  readonly activeCount: number
  /** 已创建的槽位总数（活跃 + 空闲） */
  readonly totalCount: number
}

interface Slot {
  id: number
  kind: string
  entity: object
  handle: EntityHandle | null
}

interface KindState {
  definition: EntityKindDefinition<any>
  /** 可复用的空闲槽位 */
  free: Slot[]
}

export function createEntityPool(): EntityPool {
  const kinds = new Map<string, KindState>()
  const slotsById = new Map<number, Slot>()
  /** 活跃句柄，按生成顺序保存，供存档快照与计数使用 */
  const active = new Set<EntityHandle>()
  let nextId = 1
  let totalCount = 0

  const pool: EntityPool = {
    registerKind(kind, definition) {
      if (kinds.has(kind)) {
        throw new EntityPoolError(`实体类型已注册: ${kind}`)
      }
      kinds.set(kind, { definition, free: [] })
    },

    spawn<E extends object = object>(kind: string): EntityHandle<E> {
      const state = kinds.get(kind)
      if (!state) {
        throw new EntityPoolError(`未注册的实体类型: ${kind}`)
      }

      let slot = state.free.pop()
      if (slot) {
        try {
          state.definition.reset?.(slot.entity)
        } catch (error) {
          // reset 失败时归还槽位，避免实体既非活跃也非空闲
          state.free.push(slot)
          throw error
        }
      } else {
        slot = {
          id: nextId,
          kind,
          entity: state.definition.create(),
          handle: null,
        }
        nextId += 1
        slotsById.set(slot.id, slot)
        totalCount += 1
      }

      // 捕获当前槽位，避免后续复用时闭包读到别的槽位
      const current = slot
      const handle: EntityHandle<E> = {
        id: current.id,
        kind,
        get active() {
          return current.handle === handle
        },
        get entity() {
          if (current.handle !== handle) {
            throw new EntityPoolError(
              `实体句柄已回收: #${current.id} (${current.kind})`,
            )
          }
          return current.entity as E
        },
        release() {
          pool.release(handle)
        },
      }

      current.handle = handle
      active.add(handle)
      return handle
    },

    release(handle) {
      const slot = slotsById.get(handle.id)
      if (!slot || slot.handle !== handle) {
        throw new EntityPoolError(
          `实体句柄已回收或不属于当前对象池: #${handle.id} (${handle.kind})`,
        )
      }
      const state = kinds.get(slot.kind)
      slot.handle = null
      active.delete(handle)
      try {
        state?.definition.release?.(slot.entity)
      } finally {
        // release 抛错时槽位仍需归位，避免句柄已失效但实体既非活跃也非空闲
        state?.free.push(slot)
      }
    },

    clear() {
      const failures: unknown[] = []
      active.clear()
      for (const slot of slotsById.values()) {
        slot.handle = null
        try {
          kinds.get(slot.kind)?.definition.dispose?.(slot.entity)
        } catch (error) {
          failures.push(error)
        }
      }
      for (const state of kinds.values()) {
        state.free.length = 0
      }
      slotsById.clear()
      totalCount = 0
      // 单个 dispose 失败不阻断其余实体释放，最后再抛出第一个错误
      if (failures.length > 0) throw failures[0]
    },

    get activeCount() {
      return active.size
    },

    get totalCount() {
      return totalCount
    },

    activeHandles() {
      return [...active]
    },
  }

  return pool
}
