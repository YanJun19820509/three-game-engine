import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createMusicDirector,
  type MusicAudio,
  type MusicSceneSource,
} from './musicDirector'

/** 记录调用的假音频：只关心音乐通道的公开行为 */
function createFakeAudio() {
  const calls: string[] = []
  const musicVolumes: number[] = []
  const audio: MusicAudio = {
    playMusic: (path) => {
      calls.push(`play:${path}`)
      return Promise.resolve()
    },
    stopMusic: () => {
      calls.push('stop')
    },
    setVolumes: (volumes) => {
      if (volumes.music === undefined) return
      musicVolumes.push(volumes.music)
    },
  }
  return { audio, calls, musicVolumes }
}

/** 手动驱动的场景源，避免测试依赖引擎订阅细节 */
function createFakeScenes() {
  const listeners = new Set<(sceneId: string | null) => void>()
  const scenes: MusicSceneSource = {
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
  return {
    scenes,
    enter(next: string | null) {
      for (const listener of [...listeners]) listener(next)
    },
  }
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('BGM 导演：淡入淡出与场景切换', () => {
  it('首次播放从静音淡入到用户音量，不硬切', async () => {
    const { audio, calls, musicVolumes } = createFakeAudio()
    const music = createMusicDirector(audio, createFakeScenes().scenes, { fade: 0.5 })

    const playing = music.play('bgm/main')
    await vi.advanceTimersByTimeAsync(0)

    expect(calls).toEqual(['play:bgm/main'])
    expect(musicVolumes[0]).toBe(0)
    await vi.advanceTimersByTimeAsync(500)
    await playing
    expect(musicVolumes.at(-1)).toBe(1)
    // 中间音量必须递增，说明是渐变而不是一次跳到满音量
    expect(new Set(musicVolumes).size).toBeGreaterThan(2)
    expect(musicVolumes).toEqual([...musicVolumes].sort((a, b) => a - b))
    expect(music.track).toBe('bgm/main')
  })

  it('场景切换时先淡出旧曲再换曲淡入', async () => {
    const { audio, calls, musicVolumes } = createFakeAudio()
    const scenes = createFakeScenes()
    const music = createMusicDirector(audio, scenes.scenes, {
      tracks: { main: 'bgm/main', boss: 'bgm/boss' },
      fade: 0.5,
      volume: 1,
    })

    const first = music.play('bgm/main')
    await vi.advanceTimersByTimeAsync(500)
    await first

    scenes.enter('boss')
    await vi.advanceTimersByTimeAsync(500)

    // 旧曲必须先降到 0 并停止，才允许加载新曲
    expect(calls).toEqual(['play:bgm/main', 'stop', 'play:bgm/boss'])
    expect(music.track).toBe('bgm/boss')

    await vi.advanceTimersByTimeAsync(500)
    expect(musicVolumes.at(-1)).toBe(1)
  })

  it('同一曲目重复请求不会重启播放', async () => {
    const { audio, calls } = createFakeAudio()
    const music = createMusicDirector(audio, createFakeScenes().scenes, { fade: 0 })

    await music.play('bgm/main')
    await music.play('bgm/main')

    expect(calls).toEqual(['play:bgm/main'])
  })

  it('未登记或空场景会淡出并停止当前曲目', async () => {
    const { audio, calls, musicVolumes } = createFakeAudio()
    const scenes = createFakeScenes()
    const music = createMusicDirector(audio, scenes.scenes, {
      tracks: { main: 'bgm/main' },
      fade: 0.5,
    })

    const first = music.play('bgm/main')
    await vi.advanceTimersByTimeAsync(500)
    await first
    scenes.enter(null)
    await vi.advanceTimersByTimeAsync(500)

    expect(calls).toEqual(['play:bgm/main', 'stop'])
    expect(musicVolumes.at(-1)).toBe(0)
    expect(music.track).toBe(null)
  })

  it('淡入过程中调整用户音量，最终音量为新音量', async () => {
    const { audio, musicVolumes } = createFakeAudio()
    const music = createMusicDirector(audio, createFakeScenes().scenes, { fade: 0.5 })

    const playing = music.play('bgm/main')
    await vi.advanceTimersByTimeAsync(250)
    const before = musicVolumes.length
    music.setVolume(0.4)
    await vi.advanceTimersByTimeAsync(250)
    await playing

    expect(musicVolumes.at(-1)).toBe(0.4)
    // 调整音量后任何时候都不应超过用户音量，避免破音
    expect(Math.max(...musicVolumes.slice(before))).toBeLessThanOrEqual(0.4 + 1e-9)
  })

  it('快速连续切换时，加载慢的旧曲不会停掉新曲', async () => {
    const calls: string[] = []
    const resolvers = new Map<string, () => void>()
    const audio: MusicAudio = {
      playMusic: (path) =>
        new Promise<void>((resolve) => {
          resolvers.set(path, resolve)
        }),
      stopMusic: () => {
        calls.push('stop')
      },
      setVolumes: () => {},
    }
    const music = createMusicDirector(audio, createFakeScenes().scenes, { fade: 0 })

    const first = music.play('bgm/a')
    // 等 a 的加载请求真正发出（此前 play 还没挂起在 playMusic 上）
    await vi.advanceTimersByTimeAsync(0)
    const second = music.play('bgm/b')
    await vi.advanceTimersByTimeAsync(0)
    resolvers.get('bgm/b')?.()
    await vi.advanceTimersByTimeAsync(0)
    resolvers.get('bgm/a')?.()
    await first
    await second

    // 旧请求晚到时只应放弃，不应再发一次 stopMusic 把已就绪的新曲停掉
    expect(calls).toEqual(['stop'])
    expect(music.track).toBe('bgm/b')
  })

  it('曲目加载失败时回退静音，之后可重新播放', async () => {
    let failing = true
    const audio: MusicAudio = {
      playMusic: () => (failing ? Promise.reject(new Error('load failed')) : Promise.resolve()),
      stopMusic: () => {},
      setVolumes: () => {},
    }
    const music = createMusicDirector(audio, createFakeScenes().scenes, { fade: 0 })

    await expect(music.play('bgm/main')).resolves.toBeUndefined()
    expect(music.track).toBe(null)

    failing = false
    await music.play('bgm/main')
    expect(music.track).toBe('bgm/main')
  })

  it('dispose 后场景变化不再触发播放', async () => {
    const { audio, calls } = createFakeAudio()
    const scenes = createFakeScenes()
    const music = createMusicDirector(audio, scenes.scenes, {
      tracks: { main: 'bgm/main', boss: 'bgm/boss' },
      fade: 0,
    })

    music.dispose()
    scenes.enter('boss')
    await vi.advanceTimersByTimeAsync(0)

    expect(calls).toEqual([])
  })
})
