import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react'
import {
  CrashcatRuntime,
  useCrashcat,
  type CrashcatApi,
} from 'react-three-game/plugins/crashcat'
import {
  PrefabEditorMode,
  SceneContext,
  useGameEvents,
  type ContactEventPayload,
  type Scene,
} from 'react-three-game/viewer'
import { useEngine, useEnginePaused } from '../EngineProvider'
import { createPhysicsQueries, type PhysicsQueries } from './queries'
import {
  createPhysicsEventBus,
  type PhysicsEventBus,
  type PhysicsEventType,
} from './physicsEvents'

/** react-three-game 固定的两个碰撞层 */
export interface PhysicsLayers {
  static: number
  moving: number
}

export interface PhysicsContextValue {
  /** react-three-game 的 crashcat 运行时（世界、层、节点 → 物理体） */
  api: CrashcatApi | null
  /** 查询门面，运行时尚未就绪时为 null */
  queries: PhysicsQueries | null
  /** 引擎级物理事件总线（collision / sensor） */
  events: PhysicsEventBus
  /** 碰撞层 id */
  layers: PhysicsLayers
  /** 物理固定步长（秒），与 CrashcatRuntime 内部细分一致 */
  fixedStep: number
}

const EMPTY_EVENT_BUS = createPhysicsEventBus()

const PhysicsContext = createContext<PhysicsContextValue>({
  api: null,
  queries: null,
  events: EMPTY_EVENT_BUS,
  layers: { static: -1, moving: -1 },
  fixedStep: 1 / 60,
})

export interface PhysicsProviderProps {
  /** 显示碰撞体线框（开发调试） */
  debug?: boolean
  children?: ReactNode
}

/**
 * 物理运行时封装：
 * - 复用 react-three-game 的 CrashcatRuntime（Prefab 里的 CrashcatPhysics 组件自动接入）
 * - 引擎暂停时切换到 Edit 模式，冻结物理步进（保留世界与物理体）
 * - 向下提供统一查询 API
 */
export function PhysicsProvider({ debug = false, children }: PhysicsProviderProps) {
  const engine = useEngine()
  const api = useCrashcat()
  const paused = useEnginePaused()
  const gameEvents = useGameEvents()
  const events = useMemo(() => createPhysicsEventBus(), [])
  const queries = useMemo(() => (api ? createPhysicsQueries(api) : null), [api])
  const layers = useMemo<PhysicsLayers>(
    () => ({
      static: api?.staticObjectLayer ?? -1,
      moving: api?.movingObjectLayer ?? -1,
    }),
    [api],
  )

  // 把 react-three-game 的碰撞/传感器事件转发到引擎总线
  useEffect(() => {
    const types: PhysicsEventType[] = [
      'collision:enter',
      'collision:exit',
      'sensor:enter',
      'sensor:exit',
    ]
    const cleanups = types.map((type) =>
      gameEvents.on(type, (payload) => {
        const contact = payload as ContactEventPayload
        events.emit({
          type,
          sourceNodeId: contact.sourceNodeId ?? null,
          targetNodeId: contact.targetNodeId ?? null,
          normal: contact.collisionNormal ?? null,
        })
      }),
    )
    return () => {
      for (const cleanup of cleanups) cleanup()
    }
  }, [gameEvents, events])

  // 只包住 CrashcatRuntime：不改变业务节点的 SceneContext 语义
  const pauseScene = useMemo<Scene>(
    () => ({
      root: null,
      mode: paused ? PrefabEditorMode.Edit : PrefabEditorMode.Play,
    }),
    [paused],
  )

  const fixedStep = engine.time.fixedStep
  const value = useMemo<PhysicsContextValue>(
    () => ({ api, queries, events, layers, fixedStep }),
    [api, queries, events, layers, fixedStep],
  )

  return (
    <PhysicsContext.Provider value={value}>
      <SceneContext.Provider value={pauseScene}>
        <CrashcatRuntime debug={debug} />
      </SceneContext.Provider>
      {children}
    </PhysicsContext.Provider>
  )
}

export function usePhysics(): PhysicsContextValue {
  return useContext(PhysicsContext)
}

/** 查询 API；运行时准备完成前返回 null。 */
export function usePhysicsQueries(): PhysicsQueries | null {
  return useContext(PhysicsContext).queries
}
