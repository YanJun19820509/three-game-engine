/**
 * 活动文档：把 Prefab 文档放进 zustand store，接受 AI 命令做增量更新。
 *
 * 设计要点：
 * - 只做局部更新（addChild / updateNode / deleteNode / setMaterial），不整份替换，
 *   避免物理刚体与角色控制器因节点对象身份变化被重建（见 #23）。
 * - 所有批次先过 validate.ts，任何一条失败则整批不生效（原子性）。
 * - revision 单调递增，配合 E009 做乐观锁；undo/redo 用快照实现。
 */
import type { GameObject, Prefab, PrefabMaterial } from 'react-three-game/core'
import { getComponents } from 'react-three-game/core'
// 类型副作用导入：react-three-game 的 d.ts 用 zustand 的 Mutate 描述 store，
// 只有加载 middleware 的模块增强，PrefabStoreApi 才不会退化成 never。
import type {} from 'zustand/middleware'
import type { PrefabStoreApi, PrefabStoreState } from 'react-three-game/viewer'
import { createPrefabStore, denormalizePrefab } from 'react-three-game/viewer'
import {
  validateCommandBatch,
  type AiCommand,
  type AiComponentData,
  type ComponentRegistryLike,
  type ValidationIssue,
  type ValidationResult,
} from './validate'

const STORAGE_VERSION = 1
const MAX_HISTORY = 50

export type DocumentSnapshot = Pick<
  PrefabStoreState,
  | 'prefabId'
  | 'prefabName'
  | 'materials'
  | 'rootId'
  | 'nodesById'
  | 'childIdsById'
  | 'parentIdById'
>

export interface DocumentStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem?(key: string): void
}

/** 单步迁移：把 version=from 的快照升级到 from+1（与 saveSystem 的迁移表同构） */
export interface DocumentMigration {
  readonly from: number
  migrate(data: Record<string, unknown>): Record<string, unknown>
}

/** v0：早期快照没有 version 字段，结构与 v1 一致，补上版本号即可 */
const DEFAULT_MIGRATIONS: readonly DocumentMigration[] = [{ from: 0, migrate: (data) => data }]

export interface MissingCapability {
  need: string
  reason?: string
  fallback?: string
}

export interface ApplyOutcome {
  ok: boolean
  revision: string
  issues: ValidationIssue[]
  createdIds: string[]
  /** 本批次声明的能力缺口（capability_missing） */
  missing: MissingCapability[]
}

export interface SceneSummary {
  revision: string
  prefabId?: string
  rootId: string
  nodeCount: number
  protectedIds: string[]
  materials: string[]
  nodes: Array<{ id: string; name?: string; parentId: string | null; types: string[] }>
  truncated: boolean
}

export interface AiDocumentOptions {
  prefab: Prefab
  /** 默认 localStorage；测试或服务端可注入 */
  storage?: DocumentStorage
  storageKey?: string
  /** 额外受保护节点（根节点永远受保护） */
  protectedIds?: readonly string[]
  limits?: { maxCommands?: number; maxNewNodes?: number }
  /** 默认读取全局注册表；测试可注入 */
  registry?: () => ComponentRegistryLike
  /** 场景摘要里最多列出的节点数 */
  summaryLimit?: number
  /** 迁移表：from → from+1，默认覆盖「无 version 字段」的 v0 快照 */
  migrations?: readonly DocumentMigration[]
}

export interface AiDocument {
  readonly store: PrefabStoreApi
  readonly revision: string
  readonly prefabId: string | undefined
  /** 订阅文档变化（revision 变化） */
  subscribe(listener: () => void): () => void
  prefab(): Prefab
  load(prefab: Prefab): void
  validate(input: unknown): ValidationResult
  apply(input: unknown): ApplyOutcome
  undo(): boolean
  redo(): boolean
  canUndo(): boolean
  canRedo(): boolean
  summary(): SceneSummary
  nodeComponents(id: string): Record<string, AiComponentData> | undefined
  protectedIds(): string[]
  missingCapabilities(): readonly MissingCapability[]
  save(): void
  restore(): boolean
  clearSaved(): void
}

function defaultStorage(): DocumentStorage | undefined {
  try {
    if (typeof localStorage !== 'undefined') return localStorage
  } catch {
    // 隐私模式下访问 localStorage 会抛错，退化为不持久化
  }
  return undefined
}

export function createMemoryStorage(initial: Record<string, string> = {}): DocumentStorage {
  const map = new Map(Object.entries(initial))
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value)
    },
    removeItem: (key) => {
      map.delete(key)
    },
  }
}

export function createAiDocument(options: AiDocumentOptions): AiDocument {
  const store = createPrefabStore(options.prefab)
  const storage = options.storage ?? defaultStorage()
  const storageKey = options.storageKey ?? 'three-game-engine:ai-document'
  const manualProtected = [...(options.protectedIds ?? [])]
  const summaryLimit = options.summaryLimit ?? 60
  const readRegistry = options.registry ?? (() => getComponents() as ComponentRegistryLike)

  let revision = 'rev_0'
  const undoStack: DocumentSnapshot[] = []
  const redoStack: DocumentSnapshot[] = []
  const listeners = new Set<() => void>()
  const missing: MissingCapability[] = []

  store.subscribe(() => {
    for (const listener of listeners) listener()
  })

  const snapshot = (): DocumentSnapshot => {
    const state = store.getState()
    return {
      prefabId: state.prefabId,
      prefabName: state.prefabName,
      materials: state.materials,
      rootId: state.rootId,
      nodesById: state.nodesById,
      childIdsById: state.childIdsById,
      parentIdById: state.parentIdById,
    }
  }

  const bumpRevision = () => {
    const next = Number.parseInt(revision.replace(/^rev_/, ''), 10)
    revision = `rev_${Number.isFinite(next) ? next + 1 : 1}`
  }

  const save = () => {
    if (!storage) return
    try {
      storage.setItem(
        storageKey,
        JSON.stringify({
          version: STORAGE_VERSION,
          revision,
          prefab: denormalizePrefab(store.getState()),
        }),
      )
    } catch {
      // 配额或序列化失败不影响当前会话
    }
  }

  const collectProtectedIds = (): string[] => {
    const state = store.getState()
    const ids = new Set<string>([state.rootId, ...manualProtected])
    for (const node of Object.values(state.nodesById)) {
      if (node.locked) ids.add(node.id)
    }
    return [...ids]
  }

  const nodeComponents = (id: string): Record<string, AiComponentData> | undefined => {
    const node = store.getState().nodesById[id]
    if (!node?.components) return undefined
    return node.components as Record<string, AiComponentData>
  }

  const applyCommand = (command: AiCommand, gaps: MissingCapability[]) => {
    const state = store.getState()
    switch (command.op) {
      case 'add': {
        state.addChild(command.parentId, command.node as GameObject)
        return
      }
      case 'patch': {
        const current = state.nodesById[command.id]
        if (!current) return
        const components = { ...(current.components ?? {}) }
        for (const [key, patch] of Object.entries(command.components)) {
          const existing = components[key]
          if (!existing) continue
          components[key] = {
            type: existing.type,
            properties: { ...existing.properties, ...(patch.properties ?? {}) },
          }
        }
        state.updateNode(command.id, (node) => ({ ...node, components }))
        return
      }
      case 'replaceComponent': {
        const current = state.nodesById[command.id]
        if (!current) return
        const components = { ...(current.components ?? {}) }
        if (command.component === null) {
          delete components[command.key]
        } else {
          components[command.key] = {
            type: command.component.type,
            properties: command.component.properties ?? {},
          }
        }
        state.updateNode(command.id, (node) => ({ ...node, components }))
        return
      }
      case 'remove': {
        state.deleteNode(command.id)
        return
      }
      case 'move': {
        state.moveNode(command.id, command.parentId, 'inside')
        return
      }
      case 'transform': {
        const current = state.nodesById[command.id]
        if (!current) return
        const components = { ...(current.components ?? {}) }
        const transform = components.transform ?? { type: 'Transform', properties: {} }
        components.transform = {
          type: transform.type,
          properties: {
            ...transform.properties,
            ...(command.position ? { position: command.position } : null),
            ...(command.rotation ? { rotation: command.rotation } : null),
            ...(command.scale ? { scale: command.scale } : null),
          },
        }
        state.updateNode(command.id, (node) => ({ ...node, components }))
        return
      }
      case 'material': {
        const { id: materialId, ...material } = command.material
        state.setMaterial(materialId, material as PrefabMaterial)
        const current = state.nodesById[command.id]
        const materialComponent = current?.components?.material
        if (current && materialComponent) {
          const components = {
            ...current.components,
            material: {
              type: materialComponent.type,
              properties: { ...materialComponent.properties, materialId },
            },
          }
          state.updateNode(command.id, (node) => ({ ...node, components }))
        }
        return
      }
      case 'capability_missing': {
        gaps.push({
          need: command.need,
          ...(command.reason ? { reason: command.reason } : null),
          ...(command.fallback ? { fallback: command.fallback } : null),
        })
        return
      }
    }
  }

  const validate = (input: unknown): ValidationResult => {
    const state = store.getState()
    return validateCommandBatch(input, {
      revision,
      registry: readRegistry(),
      nodes: new Map(Object.entries(state.parentIdById)),
      protectedIds: collectProtectedIds(),
      nodeComponents,
      limits: options.limits,
    })
  }

  const apply = (input: unknown): ApplyOutcome => {
    const result = validate(input)
    if (!result.ok) {
      return { ok: false, revision, issues: result.issues, createdIds: [], missing: [] }
    }

    const batch = input as { expectedRevision: string; commands: AiCommand[] }
    const gaps: MissingCapability[] = []
    const before = snapshot()
    for (const command of batch.commands) applyCommand(command, gaps)

    const changed = batch.commands.some((command) => command.op !== 'capability_missing')
    if (changed) {
      undoStack.push(before)
      if (undoStack.length > MAX_HISTORY) undoStack.shift()
      redoStack.length = 0
      bumpRevision()
      save()
    }
    if (gaps.length > 0) missing.push(...gaps)

    for (const listener of listeners) listener()
    return { ok: true, revision, issues: [], createdIds: result.createdIds, missing: gaps }
  }

  const undo = (): boolean => {
    const previous = undoStack.pop()
    if (!previous) return false
    redoStack.push(snapshot())
    store.getState().restoreState(previous)
    bumpRevision()
    save()
    return true
  }

  const redo = (): boolean => {
    const next = redoStack.pop()
    if (!next) return false
    undoStack.push(snapshot())
    store.getState().restoreState(next)
    bumpRevision()
    save()
    return true
  }

  const load = (prefab: Prefab) => {
    store.getState().replacePrefab(prefab)
    undoStack.length = 0
    redoStack.length = 0
    revision = 'rev_0'
    save()
    for (const listener of listeners) listener()
  }

  const summary = (): SceneSummary => {
    const state = store.getState()
    const all = Object.values(state.nodesById)
    const visible = all.slice(0, summaryLimit).map((node) => ({
      id: node.id,
      ...(node.name ? { name: node.name } : null),
      parentId: state.parentIdById[node.id] ?? null,
      types: Object.values(node.components ?? {})
        .map((component) => component?.type)
        .filter((type): type is string => typeof type === 'string'),
    }))
    return {
      revision,
      ...(state.prefabId ? { prefabId: state.prefabId } : null),
      rootId: state.rootId,
      nodeCount: all.length,
      protectedIds: collectProtectedIds(),
      materials: Object.keys(state.materials),
      nodes: visible,
      truncated: all.length > summaryLimit,
    }
  }

  const restore = (): boolean => {
    if (!storage) return false
    const raw = storage.getItem(storageKey)
    if (!raw) return false

    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      return false
    }
    if (!parsed || typeof parsed !== 'object') return false

    let data = parsed as Record<string, unknown>
    let version = typeof data.version === 'number' && Number.isInteger(data.version) ? data.version : 0
    // 比当前代码更新的存档无法降级，直接拒绝
    if (version > STORAGE_VERSION) return false
    const migrations = options.migrations ?? DEFAULT_MIGRATIONS
    while (version < STORAGE_VERSION) {
      const migration = migrations.find((item) => item.from === version)
      if (!migration) return false
      data = migration.migrate(data)
      if (!data || typeof data !== 'object') return false
      version += 1
      data = { ...data, version }
    }

    const prefab = data.prefab as Prefab | undefined
    if (!prefab?.root) return false
    store.getState().replacePrefab(prefab)
    if (typeof data.revision === 'string' && /^rev_\d+$/.test(data.revision)) {
      revision = data.revision
    }
    undoStack.length = 0
    redoStack.length = 0
    for (const listener of listeners) listener()
    return true
  }

  const clearSaved = () => {
    storage?.removeItem?.(storageKey)
  }

  return {
    store,
    get revision() {
      return revision
    },
    get prefabId() {
      return store.getState().prefabId
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    prefab: () => denormalizePrefab(store.getState()),
    load,
    validate,
    apply,
    undo,
    redo,
    canUndo: () => undoStack.length > 0,
    canRedo: () => redoStack.length > 0,
    summary,
    nodeComponents,
    protectedIds: collectProtectedIds,
    missingCapabilities: () => missing,
    save,
    restore,
    clearSaved,
  }
}
