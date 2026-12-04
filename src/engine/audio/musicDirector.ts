import type { Engine } from '../Engine'

/** 音乐通道所需的音频能力（缩小依赖，测试可注入假实现） */
export interface MusicAudio {
  /** 单通道切换：新请求取代尚未完成的旧请求（与 SoundManager 语义一致） */
  playMusic(path: string): Promise<void> | void
  stopMusic(): void
  setVolumes(volumes: { music?: number }): void
}

/** 场景 id 来源：BGM 导演只在 sceneId 变化时换曲 */
export interface MusicSceneSource {
  /** 订阅变化，返回取消订阅函数 */
  subscribe(listener: (sceneId: string | null) => void): () => void
}

export interface MusicDirectorOptions {
  /** sceneId → 音频路径；未命中或 sceneId 为 null 时淡出当前曲目 */
  tracks?: Readonly<Record<string, string>>
  /** 单段淡入 / 淡出时长（秒），0 表示硬切，默认 0.5 */
  fade?: number
  /** 初始用户音乐音量（0-1），默认 1 */
  volume?: number
}

export interface MusicDirector {
  /** 当前（或正在淡出的）曲目路径 */
  readonly track: string | null
  /** 切换曲目；传 null 等价于 stop。返回过渡完成（淡出 → 换曲 → 淡入）的 Promise */
  play(path: string | null, options?: { fade?: number }): Promise<void>
  stop(options?: { fade?: number }): Promise<void>
  /** 用户音乐音量；实际音量 = 用户音量 × 淡入淡出进度 */
  setVolume(volume: number): void
  /** 取消场景订阅与进行中的过渡（HMR / 卸载时调用） */
  dispose(): void
}

/** 单段淡入 / 淡出按 60fps 推进，用定时器而不是引擎帧，暂停时也能完成过渡 */
const TICK_MS = 16

/**
 * BGM 导演（G-32）：
 * - 通过 music 通道增益做淡入淡出；SoundManager 只有单 BGM 通道，故用“淡出 → 换曲 → 淡入”代替交叉淡化
 * - 用户音量与过渡进度相乘后写入，避免过渡覆盖设置里的音乐音量
 * - 场景切换由 MusicSceneSource 驱动，未登记曲目的场景静音
 */
export function createMusicDirector(
  audio: MusicAudio,
  scenes: MusicSceneSource,
  options: MusicDirectorOptions = {},
): MusicDirector {
  const tracks = options.tracks ?? {}
  const defaultFade = Math.max(0, options.fade ?? 0.5)
  let userVolume = clamp(options.volume ?? 1)
  let track: string | null = null
  /** 0-1 的过渡进度，实际音乐音量 = userVolume × fadeLevel */
  let fadeLevel = 0
  let stopping = false
  /** 过渡令牌：新过渡会让旧过渡的后续步骤失效 */
  let token = 0
  let cancelRamp: (() => void) | null = null

  const applyLevel = (next: number) => {
    fadeLevel = next
    audio.setVolumes({ music: userVolume * next })
  }

  /** 线性渐变到目标进度；被打断时提前 resolve，由调用方用 token 判断是否继续 */
  const rampTo = (target: number, duration: number): Promise<void> => {
    cancelRamp?.()
    cancelRamp = null
    applyLevel(fadeLevel)
    if (duration <= 0) {
      applyLevel(target)
      return Promise.resolve()
    }
    const from = fadeLevel
    return new Promise((resolve) => {
      const steps = Math.max(1, Math.ceil((duration * 1000) / TICK_MS))
      const interval = (duration * 1000) / steps
      let step = 0
      const finish = () => {
        clearInterval(timer)
        cancelRamp = null
      }
      const timer = setInterval(() => {
        step += 1
        if (step >= steps) {
          finish()
          applyLevel(target)
          resolve()
          return
        }
        applyLevel(from + (target - from) * (step / steps))
      }, interval)
      cancelRamp = () => {
        finish()
        resolve()
      }
    })
  }

  /** 淡出当前曲目并停止；返回 false 表示过渡已被新的请求取代 */
  const fadeOutCurrent = async (fade: number, id: number): Promise<boolean> => {
    if (track === null) return true
    if (fadeLevel > 0) await rampTo(0, fade)
    if (id !== token) return false
    audio.stopMusic()
    track = null
    return true
  }

  const play = async (path: string | null, playOptions?: { fade?: number }) => {
    const fade = Math.max(0, playOptions?.fade ?? defaultFade)
    if (path === track && !stopping) return

    const id = ++token
    stopping = false

    if (!(await fadeOutCurrent(fade, id))) return
    if (path === null) {
      applyLevel(0)
      return
    }

    track = path
    try {
      await audio.playMusic(path)
    } catch {
      // 加载失败时回退为静音，避免 track 停在未播放的曲目上
      if (id === token) {
        track = null
        applyLevel(0)
      }
      return
    }
    // 加载期间被新的切换取代：单通道 playMusic 已由新请求接管，这里直接放弃即可
    if (id !== token) return
    await rampTo(1, fade)
  }

  const stop = async (stopOptions?: { fade?: number }) => {
    const fade = Math.max(0, stopOptions?.fade ?? defaultFade)
    const id = ++token
    stopping = true
    if (!(await fadeOutCurrent(fade, id))) return
    applyLevel(0)
    stopping = false
  }

  const unsubscribe = scenes.subscribe((sceneId) => {
    const next = sceneId === null ? null : (tracks[sceneId] ?? null)
    void play(next)
  })

  return {
    get track() {
      return track
    },
    play,
    stop,
    setVolume(volume) {
      userVolume = clamp(volume)
      applyLevel(fadeLevel)
    },
    dispose() {
      unsubscribe()
      token += 1
      cancelRamp?.()
      cancelRamp = null
    },
  }
}

function clamp(value: number): number {
  if (!Number.isFinite(value)) return 1
  return Math.max(0, Math.min(1, value))
}

/** 把引擎的场景状态适配成 MusicSceneSource（只在 sceneId 变化时通知） */
export function engineSceneSource(engine: Engine): MusicSceneSource {
  let last = engine.state.sceneId
  return {
    subscribe(listener) {
      return engine.store.subscribe(() => {
        const sceneId = engine.state.sceneId
        if (sceneId === last) return
        last = sceneId
        listener(sceneId)
      })
    },
  }
}
