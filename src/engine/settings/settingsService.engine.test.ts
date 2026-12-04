import { describe, expect, it } from 'vitest'
import { createEngine } from '../Engine'
import { createSettingsService, type SettingsStorage } from './settingsService'

function createMemoryStorage(): SettingsStorage {
  let value: string | null = null
  return {
    getItem: () => value,
    setItem: (_key, next) => {
      value = next
    },
  }
}

describe('设置服务：引擎集成', () => {
  it('按键重绑定写入真实 InputManager，并在新实例读档后恢复', () => {
    const engine = createEngine()
    const storage = createMemoryStorage()

    const settings = createSettingsService({ storage, input: engine.input })
    settings.rebind('interact', ['KeyE'])
    expect(engine.input.getBindings().interact).toEqual(['KeyE'])

    const reloaded = createSettingsService({ storage, input: engine.input })
    expect(reloaded.settings.bindings.interact).toEqual(['KeyE'])
    expect(engine.input.getBindings().interact).toEqual(['KeyE'])
  })

  it('画质变更回调在初始化时也会执行一次，用于应用已保存画质', () => {
    const engine = createEngine()
    const storage = createMemoryStorage()
    createSettingsService({ storage }).setQuality('low')

    const applied: string[] = []
    createSettingsService({
      storage,
      input: engine.input,
      onQualityChange: (level) => applied.push(level),
    })

    expect(applied).toEqual(['low'])
  })
})
