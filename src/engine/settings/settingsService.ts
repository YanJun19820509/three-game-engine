import type { AudioService, AudioVolumes } from '../audio/audio'
import type { BindingSource, InputBindings, InputManager } from '../input/inputManager'

/** 画质档位 */
export type QualityLevel = 'low' | 'medium' | 'high'

/** 界面语言 */
export type LanguageCode = 'zh' | 'en'

/** 音量通道 */
export type VolumeChannel = 'master' | 'sfx' | 'music'

export type VolumeSettings = Required<AudioVolumes>

/** 全部可持久化设置 */
export interface GameSettings {
  quality: QualityLevel
  volumes: VolumeSettings
  bindings: InputBindings
  language: LanguageCode
}

/** 设置存储抽象；测试可注入内存实现，运行时默认 localStorage */
export interface SettingsStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export interface SettingsServiceOptions {
  /** 初始画质，默认 high */
  quality?: QualityLevel
  /** 初始音量，默认全 1 */
  volumes?: Partial<VolumeSettings>
  /** 初始语言，默认 zh */
  language?: LanguageCode
  /** 初始按键，默认取 input.getBindings() */
  bindings?: InputBindings
  storage?: SettingsStorage
  /** 存储键，默认 game-settings */
  key?: string
  /** 音量落点，通常传 engine.audio */
  audio?: Pick<AudioService, 'setVolumes'>
  /** 按键落点，通常传 engine.input */
  input?: Pick<InputManager, 'getBindings' | 'setBindings' | 'rebind'>
  /** 画质落点（渲染层在 React 内实现），初始化时也会调用一次 */
  onQualityChange?: (level: QualityLevel) => void
  /** 语言落点，初始化时也会调用一次 */
  onLanguageChange?: (language: LanguageCode) => void
}

export interface SettingsService {
  /** 当前设置（引用稳定，变更时整体替换） */
  readonly settings: GameSettings
  setQuality(level: QualityLevel): void
  setVolume(channel: VolumeChannel, value: number): void
  /** 整表替换按键绑定 */
  setBindings(bindings: InputBindings): void
  /** 重绑定单个动作 */
  rebind(action: string, sources: readonly BindingSource[]): void
  setLanguage(language: LanguageCode): void
  /** 订阅离散变化，返回取消函数 */
  subscribe(listener: (settings: GameSettings) => void): () => void
}

const DEFAULT_KEY = 'game-settings'
const DEFAULT_VOLUMES: VolumeSettings = { master: 1, sfx: 1, music: 1 }

function defaultStorage(): SettingsStorage | null {
  if (typeof localStorage === 'undefined') return null
  return localStorage
}

function isQuality(value: unknown): value is QualityLevel {
  return value === 'low' || value === 'medium' || value === 'high'
}

function isLanguage(value: unknown): value is LanguageCode {
  return value === 'zh' || value === 'en'
}

function clampVolume(value: number): number {
  return Math.max(0, Math.min(1, value))
}

function readVolumes(value: unknown): VolumeSettings | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const source = value as Record<string, unknown>
  const result = { ...DEFAULT_VOLUMES }
  for (const channel of ['master', 'sfx', 'music'] as const) {
    const raw = source[channel]
    if (raw === undefined) continue
    if (typeof raw !== 'number' || Number.isNaN(raw)) return null
    result[channel] = clampVolume(raw)
  }
  return result
}

function readBindings(value: unknown): InputBindings | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  for (const [action, sources] of Object.entries(value as Record<string, unknown>)) {
    if (!action || !Array.isArray(sources)) return null
  }
  return value as InputBindings
}

/**
 * 设置服务（G-23）：
 * - 四类设置修改后即时作用到音频、输入与渲染回调，并写入同一份存档
 * - 各分区独立校验，单个分区损坏只回退该分区
 */
export function createSettingsService(options: SettingsServiceOptions = {}): SettingsService {
  const key = options.key ?? DEFAULT_KEY
  const storage = options.storage ?? defaultStorage()
  const listeners = new Set<(settings: GameSettings) => void>()

  const initialBindings = options.bindings ?? options.input?.getBindings() ?? {}
  let current: GameSettings = {
    quality: options.quality ?? 'high',
    volumes: { ...DEFAULT_VOLUMES, ...options.volumes },
    bindings: initialBindings,
    language: options.language ?? 'zh',
  }

  const persist = () => {
    if (!storage) return
    // 写失败（隐私模式/配额）不影响当前会话
    try {
      storage.setItem(key, JSON.stringify({ version: 1, ...current }))
    } catch {
      // 忽略：设置已在内存中生效
    }
  }

  const notify = () => {
    for (const listener of listeners) listener(current)
  }

  const applyVolumes = () => options.audio?.setVolumes(current.volumes)
  const applyBindings = () => options.input?.setBindings(current.bindings)
  const applyQuality = () => options.onQualityChange?.(current.quality)
  const applyLanguage = () => options.onLanguageChange?.(current.language)

  /** 从存储恢复；各分区独立容错 */
  const restore = () => {
    if (!storage) return
    let parsed: unknown
    try {
      const text = storage.getItem(key)
      if (text === null) return
      parsed = JSON.parse(text)
    } catch {
      return
    }
    if (!parsed || typeof parsed !== 'object') return

    const data = parsed as Record<string, unknown>
    if (isQuality(data.quality)) current = { ...current, quality: data.quality }
    if (isLanguage(data.language)) current = { ...current, language: data.language }
    const volumes = readVolumes(data.volumes)
    if (volumes) current = { ...current, volumes }
    const bindings = readBindings(data.bindings)
    if (bindings) current = { ...current, bindings }
  }

  restore()
  // 初始化时应用一次，保证刷新后渲染/音频/输入与存档一致
  applyQuality()
  applyLanguage()
  applyVolumes()
  applyBindings()

  return {
    get settings() {
      return current
    },

    setQuality(level) {
      if (current.quality === level) return
      current = { ...current, quality: level }
      applyQuality()
      persist()
      notify()
    },

    setVolume(channel, value) {
      const next = clampVolume(Number.isFinite(value) ? value : 1)
      if (current.volumes[channel] === next) return
      current = { ...current, volumes: { ...current.volumes, [channel]: next } }
      options.audio?.setVolumes({ [channel]: next })
      persist()
      notify()
    },

    setBindings(bindings) {
      current = { ...current, bindings }
      applyBindings()
      persist()
      notify()
    },

    rebind(action, sources) {
      if (options.input) {
        options.input.rebind(action, sources)
        current = { ...current, bindings: options.input.getBindings() }
      } else {
        current = { ...current, bindings: { ...current.bindings, [action]: sources } }
      }
      persist()
      notify()
    },

    setLanguage(language) {
      if (current.language === language) return
      current = { ...current, language }
      applyLanguage()
      persist()
      notify()
    },

    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}
