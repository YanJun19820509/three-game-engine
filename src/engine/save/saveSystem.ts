import type { Engine } from '../Engine'
import type { EntityPool } from '../pool/entityPool'

/** 存档存储抽象；测试可注入内存实现，运行时默认 localStorage */
export interface SaveStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

/** 一次存档的完整内容 */
export interface SaveSnapshot {
  /** schema 版本，读档时据此迁移或拒绝 */
  readonly version: number
  readonly savedAt: number
  /** 关卡（场景）id */
  readonly sceneId: string | null
  /** 已生成实体的类型列表（按生成顺序，读档时重新生成） */
  readonly entities: readonly string[]
  /** 应用层状态（玩家位置、进度等），由 capture/restore 负责解释 */
  readonly state: Record<string, unknown>
}

/** 单步迁移：把 version=from 的数据升级到 from+1 */
export interface SaveMigration {
  readonly from: number
  migrate(data: Record<string, unknown>): Record<string, unknown>
}

export type SaveFailureReason = 'missing' | 'unavailable' | 'corrupt' | 'incompatible' | 'failed'

export type SaveResult =
  | { readonly ok: true; readonly snapshot: SaveSnapshot }
  | { readonly ok: false; readonly reason: SaveFailureReason; readonly message: string }

export interface SaveSystemOptions {
  /** 当前代码支持的存档版本 */
  version: number
  /** 存储实现，默认 localStorage；不可用时读写均返回 unavailable */
  storage?: SaveStorage
  /** 存储键，默认 game-save */
  key?: string
  /** 迁移表：from → from+1，需覆盖所有受支持的旧版本 */
  migrations?: readonly SaveMigration[]
  /** 采集应用层状态（玩家位置、关卡进度等） */
  capture?: () => Record<string, unknown>
  /** 应用应用层状态；抛错视为读档失败并触发回滚 */
  restore?: (state: Record<string, unknown>) => void
  /** 使用哪个对象池，默认 engine.pool */
  pool?: EntityPool
}

export interface SaveSystem {
  /** 生成当前快照（不落盘） */
  snapshot(): SaveSnapshot
  /** 写入存储 */
  save(): SaveResult
  /** 从存储读取并应用 */
  load(): SaveResult
}

const DEFAULT_KEY = 'game-save'

/** 读取 localStorage（不存在时返回 null） */
function defaultStorage(): SaveStorage | null {
  if (typeof localStorage === 'undefined') return null
  return localStorage
}

function fail(reason: SaveFailureReason, message: string): SaveResult {
  return { ok: false, reason, message }
}

/** 校验并迁移原始数据；不触碰引擎状态 */
function normalize(raw: unknown, options: SaveSystemOptions): SaveResult {
  if (!raw || typeof raw !== 'object') {
    return fail('corrupt', '存档内容不是对象')
  }
  const data = raw as Record<string, unknown>
  if (typeof data.version !== 'number' || !Number.isInteger(data.version)) {
    return fail('corrupt', '存档缺少合法的版本号')
  }
  if (data.version > options.version) {
    return fail(
      'incompatible',
      `存档版本 ${data.version} 高于当前支持的版本 ${options.version}，请升级游戏或使用新存档`,
    )
  }

  let migrated = data
  let version = data.version
  while (version < options.version) {
    const migration = options.migrations?.find((item) => item.from === version)
    if (!migration) {
      return fail(
        'incompatible',
        `存档版本 ${data.version} 无法迁移到当前版本 ${options.version}，缺少 ${version} → ${version + 1} 的迁移`,
      )
    }
    migrated = migration.migrate(migrated)
    if (!migrated || typeof migrated !== 'object') {
      return fail('corrupt', `版本 ${version} 的迁移结果不是对象`)
    }
    version += 1
    migrated = { ...migrated, version }
  }

  const sceneId = migrated.sceneId
  if (sceneId !== null && typeof sceneId !== 'string') {
    return fail('corrupt', '存档的关卡 id 非法')
  }
  const entities = migrated.entities
  if (!Array.isArray(entities) || entities.some((kind) => typeof kind !== 'string')) {
    return fail('corrupt', '存档的实体列表非法')
  }
  const state = migrated.state
  if (!state || typeof state !== 'object' || Array.isArray(state)) {
    return fail('corrupt', '存档的应用层状态非法')
  }

  return {
    ok: true,
    snapshot: {
      version,
      savedAt: typeof migrated.savedAt === 'number' ? migrated.savedAt : 0,
      sceneId: sceneId as string | null,
      entities: entities as string[],
      state: state as Record<string, unknown>,
    },
  }
}

export function createSaveSystem(engine: Engine, options: SaveSystemOptions): SaveSystem {
  const key = options.key ?? DEFAULT_KEY
  const pool = options.pool ?? engine.pool

  const resolveStorage = (): SaveStorage | null => {
    if (options.storage) return options.storage
    return defaultStorage()
  }

  const releaseAll = () => {
    for (const handle of [...pool.activeHandles()]) pool.release(handle)
  }

  const activeKinds = () => pool.activeHandles().map((handle) => handle.kind)

  const restoreEntities = (entities: readonly string[]) => {
    for (const kind of entities) pool.spawn(kind)
  }

  const apply = (snapshot: SaveSnapshot): SaveResult => {
    // 先采集当前状态，用于失败回滚；此时尚未做任何改动
    const previous = {
      sceneId: engine.state.sceneId,
      entities: activeKinds(),
      state: options.capture?.() ?? {},
    }

    try {
      if (snapshot.sceneId !== engine.state.sceneId) engine.setScene(snapshot.sceneId)
      releaseAll()
      restoreEntities(snapshot.entities)
      options.restore?.(snapshot.state)
      return { ok: true, snapshot }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      try {
        if (previous.sceneId !== engine.state.sceneId) engine.setScene(previous.sceneId)
        releaseAll()
        restoreEntities(previous.entities)
        options.restore?.(previous.state)
      } catch {
        // 回滚尽力而为：即使失败也保持引擎可运行
      }
      return fail('failed', `读档失败，已保留当前进度：${message}`)
    }
  }

  const createSnapshot = (): SaveSnapshot => ({
    version: options.version,
    savedAt: Date.now(),
    sceneId: engine.state.sceneId,
    entities: activeKinds(),
    state: options.capture?.() ?? {},
  })

  return {
    snapshot: createSnapshot,

    save() {
      const storage = resolveStorage()
      if (!storage) return fail('unavailable', '当前环境不支持本地存档')
      const snapshot = createSnapshot()
      try {
        storage.setItem(key, JSON.stringify(snapshot))
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        return fail('failed', `写入存档失败：${message}`)
      }
      return { ok: true, snapshot }
    },

    load() {
      const storage = resolveStorage()
      if (!storage) return fail('unavailable', '当前环境不支持本地存档')

      const text = storage.getItem(key)
      if (text === null) return fail('missing', '没有找到存档')

      let parsed: unknown
      try {
        parsed = JSON.parse(text)
      } catch {
        return fail('corrupt', '存档不是合法的 JSON')
      }

      const normalized = normalize(parsed, options)
      if (!normalized.ok) return normalized

      return apply(normalized.snapshot)
    },
  }
}
