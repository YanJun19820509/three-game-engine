import { describe, expect, it } from 'vitest'
import type { AudioVolumes } from '../audio/audio'
import type { InputBindings } from '../input/inputManager'
import {
  createSettingsService,
  type SettingsStorage,
} from './settingsService'

function createMemoryStorage(initial?: string): SettingsStorage & { dump(): string | null } {
  let value: string | null = initial ?? null
  return {
    getItem: () => value,
    setItem: (_key, next) => {
      value = next
    },
    dump: () => value,
  }
}

function createFakes(initialBindings: InputBindings = {}) {
  let bindings = initialBindings
  const volumes: AudioVolumes[] = []
  const qualities: string[] = []
  const languages: string[] = []
  return {
    audio: {
      setVolumes: (next: AudioVolumes) => {
        volumes.push(next)
      },
    },
    input: {
      getBindings: () => bindings,
      setBindings: (next: InputBindings) => {
        bindings = next
      },
      rebind: (action: string, sources: readonly unknown[]) => {
        bindings = { ...bindings, [action]: sources as never }
      },
    },
    onQualityChange: (level: string) => qualities.push(level),
    onLanguageChange: (language: string) => languages.push(language),
    volumes,
    qualities,
    languages,
    getBindings: () => bindings,
  }
}

describe('设置服务：即时生效', () => {
  it('修改四类设置后立即作用到音频、输入与渲染回调', () => {
    const fakes = createFakes({ jump: ['Space'] })
    const settings = createSettingsService({
      audio: fakes.audio,
      input: fakes.input,
      onQualityChange: fakes.onQualityChange,
      onLanguageChange: fakes.onLanguageChange,
    })

    settings.setVolume('music', 0.4)
    expect(fakes.volumes.at(-1)).toEqual({ music: 0.4 })

    settings.setQuality('low')
    expect(fakes.qualities.at(-1)).toBe('low')

    settings.setLanguage('en')
    expect(fakes.languages.at(-1)).toBe('en')

    settings.rebind('jump', ['KeyJ'])
    expect(fakes.getBindings().jump).toEqual(['KeyJ'])
  })

  it('音量被限制在 0-1 之间', () => {
    const fakes = createFakes()
    const settings = createSettingsService({ audio: fakes.audio, input: fakes.input })

    settings.setVolume('master', 2)
    expect(settings.settings.volumes.master).toBe(1)

    settings.setVolume('sfx', -1)
    expect(settings.settings.volumes.sfx).toBe(0)
  })

  it('订阅者只在设置变化时收到通知', () => {
    const fakes = createFakes()
    const settings = createSettingsService({ audio: fakes.audio, input: fakes.input })

    const seen: string[] = []
    settings.subscribe((next) => seen.push(next.quality))

    settings.setQuality('medium')
    settings.setQuality('medium')
    settings.setQuality('high')

    expect(seen).toEqual(['medium', 'high'])
  })
})

describe('设置服务：持久化', () => {
  it('刷新后恢复四类设置并重新应用', () => {
    const storage = createMemoryStorage()
    const fakes = createFakes({ jump: ['Space'] })
    const first = createSettingsService({
      storage,
      audio: fakes.audio,
      input: fakes.input,
      onQualityChange: fakes.onQualityChange,
      onLanguageChange: fakes.onLanguageChange,
    })
    first.setQuality('medium')
    first.setVolume('master', 0.6)
    first.setLanguage('en')
    first.rebind('jump', ['KeyJ'])

    // 模拟刷新：新的适配器与新服务实例，共享同一存储
    const reopened = createFakes({ jump: ['Space'] })
    const second = createSettingsService({
      storage,
      audio: reopened.audio,
      input: reopened.input,
      onQualityChange: reopened.onQualityChange,
      onLanguageChange: reopened.onLanguageChange,
    })

    expect(second.settings.quality).toBe('medium')
    expect(second.settings.volumes.master).toBe(0.6)
    expect(second.settings.language).toBe('en')
    expect(second.settings.bindings.jump).toEqual(['KeyJ'])
    expect(reopened.getBindings().jump).toEqual(['KeyJ'])
    expect(reopened.qualities).toEqual(['medium'])
    expect(reopened.languages).toEqual(['en'])
  })

  it('音量与按键写在同一存档但互不覆盖', () => {
    const storage = createMemoryStorage()
    const fakes = createFakes({ jump: ['Space'] })
    const settings = createSettingsService({ storage, audio: fakes.audio, input: fakes.input })

    settings.setVolume('sfx', 0.25)
    settings.rebind('jump', ['KeyJ'])

    const raw = JSON.parse(storage.dump()!)
    expect(raw.volumes.sfx).toBe(0.25)
    expect(raw.bindings.jump).toEqual(['KeyJ'])

    settings.setVolume('sfx', 0.5)
    const next = JSON.parse(storage.dump()!)
    expect(next.bindings.jump).toEqual(['KeyJ'])
  })

  it('单个分区损坏时只回退该分区，其余设置保留', () => {
    const storage = createMemoryStorage(
      JSON.stringify({ version: 1, quality: 'low', volumes: 'broken', language: 'en', bindings: {} }),
    )
    const fakes = createFakes()

    const settings = createSettingsService({ storage, audio: fakes.audio, input: fakes.input })

    expect(settings.settings.quality).toBe('low')
    expect(settings.settings.language).toBe('en')
    expect(settings.settings.volumes).toEqual({ master: 1, sfx: 1, music: 1 })
  })

  it('存储内容不是 JSON 时使用默认值且不抛错', () => {
    const storage = createMemoryStorage('{ oops')
    const settings = createSettingsService({ storage })

    expect(settings.settings.quality).toBe('high')
    expect(settings.settings.language).toBe('zh')
  })
})
