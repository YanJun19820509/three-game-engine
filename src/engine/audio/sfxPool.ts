import type { SoundOptions, SoundPlayback } from 'react-three-game/viewer'

/** 音效播放所需的音频能力（缩小依赖，测试可注入假实现） */
export interface SfxAudio {
  playSfx(path: string, options?: SoundOptions): Promise<SoundPlayback>
}

export interface SfxDefinition {
  path: string
  /** 默认优先级，越大越不容易被抢占；默认 0 */
  priority?: number
  /** 同名音效冷却（秒），默认 0 */
  cooldown?: number
  /** 同名并发上限，默认 2 */
  maxConcurrent?: number
  /** 默认音量，默认 1 */
  volume?: number
}

export interface SfxPlayOptions {
  /** 覆盖定义中的优先级，用于同名但重要程度不同的触发（如普通命中/暴击） */
  priority?: number
  volume?: number
}

export interface SfxPoolOptions {
  /** 毫秒时钟，默认 Date.now；测试可注入假时钟 */
  now?: () => number
}

export interface SfxPool {
  define(name: string, definition: SfxDefinition): void
  /** 是否已注册该音效；用于可选音效接线，避免为了不报错到处 try/catch */
  has(name: string): boolean
  /** 触发音效；被并发上限或冷却拒绝时返回 false（未注册的名字属于编程错误，直接抛错） */
  play(name: string, options?: SfxPlayOptions): boolean
  /** 停止并清空所有实例，用于场景切换等整体静音时机 */
  stopAll(): void
  readonly activeCount: number
}

const DEFAULT_MAX_CONCURRENT = 2

interface Voice {
  name: string
  priority: number
  playback: SoundPlayback | null
  released: boolean
}

/**
 * 音效池（G-33）：
 * - 同名并发上限 + 冷却，避免连击时堆叠爆音
 * - 超出上限时按优先级取舍：更高优先级的触发可抢占并停止最低优先级的实例
 * - 同名同优先级先到先得，后到的直接丢弃
 */
export function createSfxPool(audio: SfxAudio, options: SfxPoolOptions = {}): SfxPool {
  const now = options.now ?? (() => Date.now())
  const definitions = new Map<string, SfxDefinition>()
  const lastPlayed = new Map<string, number>()
  const active: Voice[] = []

  const release = (voice: Voice) => {
    if (voice.released) return
    voice.released = true
    const index = active.indexOf(voice)
    if (index >= 0) active.splice(index, 1)
  }

  return {
    define(name, definition) {
      definitions.set(name, definition)
    },

    has: (name) => definitions.has(name),

    play(name, playOptions) {
      const definition = definitions.get(name)
      if (!definition) throw new Error(`未注册的音效: ${name}`)

      const time = now()
      const cooldownMs = Math.max(0, definition.cooldown ?? 0) * 1000
      if (time - (lastPlayed.get(name) ?? -Infinity) < cooldownMs) return false

      const priority = playOptions?.priority ?? definition.priority ?? 0
      const limit = Math.max(1, definition.maxConcurrent ?? DEFAULT_MAX_CONCURRENT)
      const same = active.filter((voice) => voice.name === name)

      if (same.length >= limit) {
        // 找出最低优先级的实例（同优先级时保留最早触发的）
        let victim = same[0]
        for (const voice of same) {
          if (voice.priority < victim.priority) victim = voice
        }
        if (priority <= victim.priority) return false
        victim.playback?.stop()
        release(victim)
      }

      lastPlayed.set(name, time)
      const voice: Voice = { name, priority, playback: null, released: false }
      active.push(voice)

      const playback = audio.playSfx(definition.path, {
        volume: playOptions?.volume ?? definition.volume ?? 1,
        onEnded: () => release(voice),
      })
      playback.then(
        (handle) => {
          // 抢占或 stopAll 发生在加载完成前：立刻停掉刚就绪的实例
          if (voice.released) handle.stop()
          else voice.playback = handle
        },
        () => release(voice),
      )
      return true
    },

    stopAll() {
      for (const voice of [...active]) {
        voice.playback?.stop()
        release(voice)
      }
    },

    get activeCount() {
      return active.length
    },
  }
}
