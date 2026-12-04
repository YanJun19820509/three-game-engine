import type { Engine } from '../Engine'
import type { EntityHandle } from '../pool/entityPool'

/** 单个生成条目：一种实体类型按固定间隔生成指定数量 */
export interface SpawnEntry {
  /** 对象池实体类型（需先通过 engine.pool.registerKind 注册） */
  kind: string
  /** 生成数量 */
  count: number
  /** 同一类型两次生成之间的间隔（秒），默认 1 */
  interval?: number
}

/** 一波敌人的生成配置 */
export interface WaveDefinition {
  /** 按顺序依次生成的条目（前一条目生成完后立即开始下一条目） */
  entries: readonly SpawnEntry[]
  /** 清空本波后进入下一波前的等待时间（秒），默认 2 */
  nextWaveDelay?: number
}

/** 关卡刷怪表 */
export interface WaveTable {
  waves: readonly WaveDefinition[]
}

/** 刷怪器状态：空闲 → 正在生成 → 等待下一波 → 关卡完成 / 已结束 */
export type WaveSpawnerState = 'idle' | 'spawning' | 'waiting' | 'complete' | 'ended'

export type WaveEventType = 'waveStart' | 'waveCleared' | 'levelComplete' | 'ended'

export interface WaveEvent {
  readonly type: WaveEventType
  /** 波次序号（1 起） */
  readonly wave: number
  readonly waveCount: number
}

export type WaveEventHandler = (event: WaveEvent) => void

/** 单次生成时的上下文 */
export interface SpawnContext {
  readonly wave: number
  readonly entry: SpawnEntry
}

export interface WaveSpawnerOptions {
  table: WaveTable
  /** 引擎系统名，默认 wave-spawner；同一引擎上的多个刷怪器需各自指定 */
  name?: string
  /** 每次生成后回调，用于给实体设定位置等出生数据 */
  onSpawn?: (handle: EntityHandle, context: SpawnContext) => void
}

export interface WaveSpawner {
  readonly state: WaveSpawnerState
  /** 当前波次（1 起；未开始或被重置为 0） */
  readonly wave: number
  readonly waveCount: number
  /** 当前存活敌人数（按对象池句柄是否活跃统计） */
  readonly aliveCount: number
  /** 从第一波开始刷怪 */
  start(): void
  /** 推进计时；由引擎系统每帧调用，测试也可直接调用 */
  update(delta: number): void
  /** 随时结束关卡：回收当前全部敌人并进入 ended */
  end(): void
  /** 订阅波次事件，返回取消函数 */
  on(type: WaveEventType, handler: WaveEventHandler): () => void
  /** 移除系统与订阅，并回收敌人 */
  dispose(): void
}

const DEFAULT_SPAWN_INTERVAL = 1
const DEFAULT_NEXT_WAVE_DELAY = 2
const DEFAULT_SYSTEM_NAME = 'wave-spawner'

interface SpawnStep {
  entry: SpawnEntry
  /** 相对本波开始的时间（秒） */
  startsAt: number
}

export function createWaveSpawner(engine: Engine, options: WaveSpawnerOptions): WaveSpawner {
  const waves = options.table.waves
  const liveHandles = new Set<EntityHandle>()
  const listeners = new Map<WaveEventType, Set<WaveEventHandler>>()

  let state: WaveSpawnerState = 'idle'
  let wave = 0
  let schedule: SpawnStep[] = []
  let stepIndex = 0
  let waveClock = 0
  let waitTimer = 0

  const emit = (type: WaveEventType) => {
    const event: WaveEvent = { type, wave, waveCount: waves.length }
    listeners.get(type)?.forEach((handler) => handler(event))
  }

  /** 丢弃已被外部回收的句柄，保证存活计数与对象池一致 */
  const dropReleased = () => {
    for (const handle of liveHandles) {
      if (!handle.active) liveHandles.delete(handle)
    }
  }

  /** 回收当前全部存活敌人 */
  const releaseAll = () => {
    dropReleased()
    for (const handle of liveHandles) handle.release()
    liveHandles.clear()
  }

  /** 清空波次进度（不触发事件） */
  const resetProgress = () => {
    schedule = []
    stepIndex = 0
    waveClock = 0
    waitTimer = 0
    wave = 0
  }

  const buildSchedule = (definition: WaveDefinition): SpawnStep[] => {
    const steps: SpawnStep[] = []
    let startsAt = 0
    for (const entry of definition.entries) {
      const interval = Math.max(0, entry.interval ?? DEFAULT_SPAWN_INTERVAL)
      for (let index = 0; index < entry.count; index += 1) {
        steps.push({ entry, startsAt })
        // 条目内按间隔推进；最后一次生成后不额外等待，下一条目立即接上
        if (index < entry.count - 1) startsAt += interval
      }
    }
    return steps
  }

  const startWave = (index: number) => {
    wave = index
    const definition = waves[index - 1]
    schedule = definition ? buildSchedule(definition) : []
    stepIndex = 0
    waveClock = 0
    state = 'spawning'
    emit('waveStart')
    spawnDue()
    checkCleared()
  }

  const spawnDue = () => {
    while (stepIndex < schedule.length && schedule[stepIndex].startsAt <= waveClock) {
      const step = schedule[stepIndex]
      const handle = engine.pool.spawn(step.entry.kind)
      // 生成成功后才推进游标，抛错时该条目不会被永久跳过
      stepIndex += 1
      liveHandles.add(handle)
      options.onSpawn?.(handle, { wave, entry: step.entry })
    }
  }

  /** 本波已全部生成且场上无存活敌人时推进波次 */
  const checkCleared = () => {
    if (state !== 'spawning' || stepIndex < schedule.length) return
    dropReleased()
    if (liveHandles.size > 0) return

    emit('waveCleared')
    if (wave >= waves.length) {
      state = 'complete'
      emit('levelComplete')
      return
    }

    state = 'waiting'
    waitTimer = Math.max(0, waves[wave - 1]?.nextWaveDelay ?? DEFAULT_NEXT_WAVE_DELAY)
  }

  const spawner: WaveSpawner = {
    get state() {
      return state
    },

    get wave() {
      return wave
    },

    get waveCount() {
      return waves.length
    },

    get aliveCount() {
      dropReleased()
      return liveHandles.size
    },

    start() {
      if (state === 'spawning' || state === 'waiting') return
      startWave(1)
    },

    update(delta) {
      // 允许 delta 为 0：仅用于同步死亡与波次推进，不推进计时
      const step = delta > 0 ? delta : 0
      if (state === 'spawning') {
        waveClock += step
        spawnDue()
        checkCleared()
        return
      }
      if (state === 'waiting' && step > 0) {
        waitTimer -= step
        if (waitTimer <= 0) startWave(wave + 1)
      }
    },

    end() {
      if (state === 'ended') return
      releaseAll()
      state = 'ended'
      emit('ended')
      resetProgress()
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
      }
    },

    dispose() {
      removeSystem()
      unsubscribeScene()
      releaseAll()
      listeners.clear()
      state = 'ended'
      resetProgress()
    },
  }

  // 波次节奏属于确定性玩法逻辑，走固定步长（ROADMAP §5.3）
  const removeSystem = engine.addSystem({
    name: options.name ?? DEFAULT_SYSTEM_NAME,
    fixed: true,
    update(context) {
      spawner.update(context.scaledDelta)
    },
  })

  // 切换场景时引擎会清空对象池：丢弃失效句柄并回到 idle，避免在新场景继续刷怪
  let lastSceneId = engine.state.sceneId
  const unsubscribeScene = engine.store.subscribe(() => {
    const sceneId = engine.state.sceneId
    if (sceneId === lastSceneId) return
    lastSceneId = sceneId
    liveHandles.clear()
    resetProgress()
    state = 'idle'
  })

  return spawner
}
