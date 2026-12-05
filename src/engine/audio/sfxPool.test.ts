import { describe, expect, it } from 'vitest'
import type { SoundOptions, SoundPlayback } from 'react-three-game/viewer'
import { createSfxPool, type SfxAudio } from './sfxPool'

interface PlayedSound {
  path: string
  options: SoundOptions
  stopped: boolean
}

/** 假播放器：记录每次播放与停止，便于验证并发与抢占策略 */
function createFakeAudio() {
  const played: PlayedSound[] = []
  const audio: SfxAudio = {
    playSfx: (path, options) => {
      const sound: PlayedSound = { path, options: options ?? {}, stopped: false }
      played.push(sound)
      const playback: SoundPlayback = {
        stop() {
          sound.stopped = true
        },
      }
      return Promise.resolve(playback)
    },
  }
  return { audio, played }
}

describe('音效池：并发、优先级与冷却', () => {
  it('播放未注册的音效会抛错，避免拼写错误静默失败', () => {
    const { audio } = createFakeAudio()
    const pool = createSfxPool(audio)

    expect(pool.has('hit')).toBe(false)
    expect(() => pool.play('hit')).toThrow('未注册的音效: hit')

    pool.define('hit', { path: 'sfx/hit' })
    expect(pool.has('hit')).toBe(true)
  })

  it('同名音效超过并发上限时丢弃多余的触发', () => {
    const { audio, played } = createFakeAudio()
    const pool = createSfxPool(audio)
    pool.define('hit', { path: 'sfx/hit' })

    expect(pool.play('hit')).toBe(true)
    expect(pool.play('hit')).toBe(true)
    expect(pool.play('hit')).toBe(false)

    expect(played).toHaveLength(2)
    expect(pool.activeCount).toBe(2)
  })

  it('达到上限时高优先级可抢占最低优先级的正在播放实例', async () => {
    const { audio, played } = createFakeAudio()
    const pool = createSfxPool(audio)
    pool.define('hit', { path: 'sfx/hit', maxConcurrent: 1 })

    expect(pool.play('hit', { priority: 1 })).toBe(true)
    await Promise.resolve()
    expect(pool.play('hit', { priority: 5 })).toBe(true)

    expect(played[0].stopped).toBe(true)
    expect(played.map((sound) => sound.path)).toEqual(['sfx/hit', 'sfx/hit'])
    expect(pool.activeCount).toBe(1)
  })

  it('同优先级不会抢占，先触发的保留', () => {
    const { audio, played } = createFakeAudio()
    const pool = createSfxPool(audio)
    pool.define('hit', { path: 'sfx/hit', priority: 2, maxConcurrent: 1 })

    expect(pool.play('hit')).toBe(true)
    expect(pool.play('hit')).toBe(false)
    expect(played).toHaveLength(1)
  })

  it('冷却时间内的重复触发被丢弃，冷却结束后恢复', () => {
    const { audio, played } = createFakeAudio()
    let time = 0
    const pool = createSfxPool(audio, { now: () => time })
    pool.define('step', { path: 'sfx/step', cooldown: 0.2 })

    expect(pool.play('step')).toBe(true)
    time = 100
    expect(pool.play('step')).toBe(false)
    time = 250
    expect(pool.play('step')).toBe(true)

    expect(played).toHaveLength(2)
  })

  it('播放结束回调会归还并发名额', () => {
    const { audio, played } = createFakeAudio()
    const pool = createSfxPool(audio)
    pool.define('hit', { path: 'sfx/hit', maxConcurrent: 1 })

    expect(pool.play('hit')).toBe(true)
    expect(pool.play('hit')).toBe(false)

    played[0].options.onEnded?.()

    expect(pool.activeCount).toBe(0)
    expect(pool.play('hit')).toBe(true)
  })

  it('stopAll 停止全部实例并清空计数', async () => {
    const { audio, played } = createFakeAudio()
    const pool = createSfxPool(audio)
    pool.define('hit', { path: 'sfx/hit' })
    pool.define('boom', { path: 'sfx/boom' })

    pool.play('hit')
    pool.play('boom')
    await Promise.resolve()
    pool.stopAll()

    expect(played.every((sound) => sound.stopped)).toBe(true)
    expect(pool.activeCount).toBe(0)
  })

  it('自定义音量透传给播放器，未指定时使用定义音量', () => {
    const { audio, played } = createFakeAudio()
    const pool = createSfxPool(audio)
    pool.define('hit', { path: 'sfx/hit', volume: 0.5 })

    pool.play('hit')
    pool.play('hit', { volume: 0.9 })

    expect(played[0].options.volume).toBe(0.5)
    expect(played[1].options.volume).toBe(0.9)
  })
})
