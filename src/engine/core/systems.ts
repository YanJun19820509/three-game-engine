import type { RootState } from '@react-three/fiber'
import type { Engine } from '../Engine'

export interface SystemContext {
  readonly engine: Engine
  /** 本帧原始时间（秒） */
  readonly delta: number
  /** 本帧用于模拟的时间（秒，已乘 timeScale；暂停时为 0） */
  readonly scaledDelta: number
  /** 已模拟的累计时间（秒） */
  readonly elapsed: number
  /** R3F 根状态，可访问 scene / camera / gl / size 等 */
  readonly frame: RootState
}

/**
 * 系统是全局逻辑的最小单元（刷怪、AI、计时、存档等）。
 * 节点级行为优先用 react-three-game 的组件实现。
 */
export interface System {
  /** 唯一名称，用于调试与移除 */
  name: string
  /** 执行顺序，数值小的先执行，默认 0 */
  order?: number
  /** 固定步长执行（物理、确定性逻辑） */
  fixed?: boolean
  /** 暂停时仍然执行（如暂停/恢复按键处理） */
  runWhilePaused?: boolean
  update(context: SystemContext): void
}

export interface SystemRegistry {
  add(system: System): () => void
  remove(name: string): void
  get(name: string): System | undefined
  list(): readonly System[]
}

export function createSystemRegistry(): SystemRegistry {
  const systems: System[] = []
  let sorted: readonly System[] | null = null

  const registry: SystemRegistry = {
    add(system) {
      if (systems.some((item) => item.name === system.name)) {
        throw new Error(`系统已存在: ${system.name}`)
      }
      systems.push(system)
      sorted = null
      return () => registry.remove(system.name)
    },
    remove(name) {
      const index = systems.findIndex((item) => item.name === name)
      if (index === -1) return
      systems.splice(index, 1)
      sorted = null
    },
    get(name) {
      return systems.find((item) => item.name === name)
    },
    list() {
      sorted ??= [...systems].sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
      return sorted
    },
  }

  return registry
}
