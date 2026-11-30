export type EaseFunction = (t: number) => number

/** 常用缓动函数（t ∈ [0,1]） */
export const Easing: Record<string, EaseFunction> = {
  linear: (t) => t,
  quadIn: (t) => t * t,
  quadOut: (t) => t * (2 - t),
  quadInOut: (t) => (t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t),
  cubicIn: (t) => t * t * t,
  cubicOut: (t) => 1 - Math.pow(1 - t, 3),
  cubicInOut: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  backOut: (t) => {
    const c1 = 1.70158
    const c3 = c1 + 1
    return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2)
  },
}

export interface TweenOptions {
  /** 持续时间（秒），已乘引擎时间缩放 */
  duration: number
  /** 延迟（秒） */
  delay?: number
  /** 缓动函数，默认 linear */
  ease?: EaseFunction
  /** 可选起始值；缺省在开始时读取目标当前值 */
  from?: Record<string, number>
  /** 额外重复次数，0 表示不重复 */
  repeat?: number
  /** 重复时往返 */
  yoyo?: boolean
  onStart?: () => void
  /** progress 为缓动后的进度（0-1） */
  onUpdate?: (progress: number) => void
  onComplete?: () => void
}

export interface TweenHandle {
  readonly done: boolean
  readonly paused: boolean
  kill(): void
  pause(): void
  resume(): void
}

export interface TweenManager {
  /** 对目标对象的数值属性做补间 */
  tween<T extends object>(
    target: T,
    values: Partial<Record<keyof T & string, number>>,
    options: TweenOptions,
  ): TweenHandle
  update(delta: number): void
  clear(): void
  readonly count: number
}

interface TweenState {
  target: object
  values: Record<string, number>
  duration: number
  delay: number
  ease: EaseFunction
  from: Record<string, number> | undefined
  fromValues: Record<string, number> | null
  repeat: number
  yoyo: boolean
  elapsed: number
  cycles: number
  reversed: boolean
  paused: boolean
  killed: boolean
  done: boolean
  started: boolean
  onStart?: () => void
  onUpdate?: (progress: number) => void
  onComplete?: () => void
}

const DONE_HANDLE: TweenHandle = {
  done: true,
  paused: false,
  kill() {},
  pause() {},
  resume() {},
}

function applyValues(state: TweenState, eased: number): void {
  const target = state.target as Record<string, number>
  const fromValues = state.fromValues ?? {}
  for (const key of Object.keys(state.values)) {
    const to = state.values[key]
    const from = fromValues[key] ?? 0
    target[key] = from + (to - from) * eased
  }
}

function captureFrom(state: TweenState): void {
  const target = state.target as Record<string, number>
  const fromValues: Record<string, number> = {}
  for (const key of Object.keys(state.values)) {
    fromValues[key] = state.from?.[key] ?? target[key] ?? 0
  }
  state.fromValues = fromValues
}

/**
 * 轻量补间管理器（G-12）：
 * - 由引擎帧循环驱动，自动受暂停与 timeScale 影响
 * - 支持延迟、缓动、重复、yoyo、暂停/恢复/终止
 * - 目标为任意含数值属性的对象（Vector3、Color、材质、DOM 代理对象等）
 */
export function createTweenManager(): TweenManager {
  const active = new Set<TweenState>()

  const manager: TweenManager = {
    tween(target, values, options) {
      const keys = Object.keys(values)
      const duration = Math.max(0, options.duration)
      const from = options.from

      // 零时长或空值：立即落地
      if (duration <= 0 || keys.length === 0) {
        options.onStart?.()
        const numeric = values as Record<string, number>
        const targetRecord = target as Record<string, number>
        for (const key of keys) {
          targetRecord[key] = from?.[key] ?? numeric[key]
        }
        options.onUpdate?.(1)
        options.onComplete?.()
        return DONE_HANDLE
      }

      const state: TweenState = {
        target,
        values: values as Record<string, number>,
        duration,
        delay: Math.max(0, options.delay ?? 0),
        ease: options.ease ?? Easing.linear,
        from,
        fromValues: null,
        repeat: Math.max(0, Math.floor(options.repeat ?? 0)),
        yoyo: options.yoyo ?? false,
        elapsed: 0,
        cycles: 0,
        reversed: false,
        paused: false,
        killed: false,
        done: false,
        started: false,
        onStart: options.onStart,
        onUpdate: options.onUpdate,
        onComplete: options.onComplete,
      }
      active.add(state)

      return {
        get done() {
          return state.done || state.killed
        },
        get paused() {
          return state.paused
        },
        kill() {
          if (state.done) return
          state.killed = true
          active.delete(state)
        },
        pause() {
          state.paused = true
        },
        resume() {
          state.paused = false
        },
      }
    },

    update(delta) {
      if (delta <= 0 || active.size === 0) return

      for (const state of [...active]) {
        if (state.killed) {
          active.delete(state)
          continue
        }
        if (state.paused || state.done) continue

        let remaining = delta
        if (state.delay > 0) {
          if (remaining < state.delay) {
            state.delay -= remaining
            continue
          }
          remaining -= state.delay
          state.delay = 0
        }

        if (!state.started) {
          state.started = true
          captureFrom(state)
          state.onStart?.()
        }

        state.elapsed += remaining
        let progress = state.elapsed / state.duration

        while (progress >= 1) {
          if (state.cycles < state.repeat) {
            state.cycles += 1
            state.elapsed -= state.duration
            if (state.yoyo) state.reversed = !state.reversed
            progress = state.elapsed / state.duration
            continue
          }

          const finalProgress = state.reversed ? 0 : 1
          applyValues(state, state.ease(finalProgress))
          state.done = true
          active.delete(state)
          state.onUpdate?.(finalProgress)
          state.onComplete?.()
          break
        }

        if (state.done) continue

        const local = state.reversed ? 1 - progress : progress
        const eased = state.ease(local)
        applyValues(state, eased)
        state.onUpdate?.(local)
      }
    },

    clear() {
      for (const state of active) state.killed = true
      active.clear()
    },

    get count() {
      return active.size
    },
  }

  return manager
}

export interface TimelineStep {
  target: object
  values: Record<string, number>
  options: Omit<TweenOptions, 'delay'>
  /** 与上一步结束之间的间隔（秒） */
  gap?: number
}

/**
 * 顺序时间轴：按步骤时长与间隔依次启动补间。
 * 无限重复的步骤会阻塞后续步骤（按设计）。
 */
export function playTimeline(
  manager: TweenManager,
  steps: readonly TimelineStep[],
  startDelay = 0,
): void {
  let offset = Math.max(0, startDelay)
  for (const step of steps) {
    const gap = Math.max(0, step.gap ?? 0)
    manager.tween(step.target, step.values, {
      ...step.options,
      delay: offset + gap,
    })
    offset += gap + Math.max(0, step.options.duration) * ((step.options.repeat ?? 0) + 1)
  }
}
