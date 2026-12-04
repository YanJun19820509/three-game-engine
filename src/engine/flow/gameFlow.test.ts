import { describe, expect, it } from 'vitest'
import { createEngine } from '../Engine'
import { createGameFlow } from './gameFlow'
import { createLoadingPipeline } from './loadingPipeline'

function createTestEngine() {
  const engine = createEngine()
  engine.scenes.register({ id: 'main', url: '/scenes/main.json' })
  return engine
}

describe('GameFlow', () => {
  it('启动后按 boot → loading → play 自动流转，状态变化可订阅', async () => {
    const engine = createTestEngine()
    const flow = createGameFlow(engine, { sceneId: 'main' })
    const seen: string[] = []
    flow.subscribe((state) => seen.push(state))

    expect(flow.state).toBe('boot')

    await flow.start()

    expect(flow.state).toBe('play')
    expect(seen).toEqual(['loading', 'play'])
  })

  it('play ↔ pause 可切换，非法转换被忽略', async () => {
    const engine = createTestEngine()
    const flow = createGameFlow(engine, { sceneId: 'main' })
    await flow.start()

    flow.resume()
    expect(flow.state).toBe('play')

    flow.pause()
    expect(flow.state).toBe('pause')

    flow.pause()
    expect(flow.state).toBe('pause')

    flow.resume()
    expect(flow.state).toBe('play')
  })

  it('gameOver 冻结流程，可重新开始，返回主菜单清空场景', async () => {
    const engine = createTestEngine()
    const flow = createGameFlow(engine, { sceneId: 'main' })
    await flow.start()

    flow.gameOver()
    expect(flow.state).toBe('gameover')

    flow.resume()
    expect(flow.state).toBe('gameover')

    await flow.start()
    expect(flow.state).toBe('play')

    flow.returnToMenu()
    expect(flow.state).toBe('boot')
    expect(engine.state.sceneId).toBe(null)
  })

  it('加载中返回主菜单后，加载结果不会把流程带回 play', async () => {
    const engine = createTestEngine()
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const pipeline = createLoadingPipeline([{ id: 'scene', load: () => gate }])
    const flow = createGameFlow(engine, { sceneId: 'main', pipeline })

    const starting = flow.start()
    expect(flow.state).toBe('loading')

    flow.returnToMenu()
    // 返回菜单同时取消流水线，避免后台空转
    expect(pipeline.state.status).toBe('idle')
    release()
    await starting

    expect(flow.state).toBe('boot')
    expect(engine.state.sceneId).toBe(null)
  })

  it('引擎随流程冻结与恢复：暂停时切到 ui 输入上下文', async () => {
    const engine = createTestEngine()
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const flow = createGameFlow(engine, {
      sceneId: 'main',
      pipeline: createLoadingPipeline([{ id: 'scene', load: () => gate }]),
    })

    const starting = flow.start()
    expect(flow.state).toBe('loading')
    expect(engine.isPaused).toBe(true)
    expect(engine.input.context).toBe('ui')

    release()
    await starting
    expect(engine.isPaused).toBe(false)
    expect(engine.input.context).toBe('game')
    expect(engine.state.sceneId).toBe('main')

    flow.pause()
    expect(engine.isPaused).toBe(true)
    expect(engine.input.context).toBe('ui')

    flow.resume()
    expect(engine.isPaused).toBe(false)
    expect(engine.input.context).toBe('game')

    flow.gameOver()
    expect(engine.isPaused).toBe(true)
    expect(engine.input.context).toBe('ui')
  })

  it('取消订阅后不再收到状态变化', async () => {
    const engine = createTestEngine()
    const flow = createGameFlow(engine, { sceneId: 'main' })
    const seen: string[] = []
    const unsubscribe = flow.subscribe((state) => seen.push(state))
    unsubscribe()

    await flow.start()
    expect(seen).toEqual([])
  })

  it('返回主菜单清理残留补间，重新开始不残留计时器', async () => {
    const engine = createTestEngine()
    const flow = createGameFlow(engine, { sceneId: 'main' })
    await flow.start()

    const target = { alpha: 0 }
    engine.tweens.tween(target, { alpha: 1 }, { duration: 1 })
    expect(engine.tweens.count).toBe(1)

    flow.returnToMenu()
    expect(engine.tweens.count).toBe(0)
  })

  it('创建后处于 boot 并冻结引擎，避免菜单期间继续模拟', () => {
    const engine = createTestEngine()
    const flow = createGameFlow(engine, { sceneId: 'main' })

    expect(flow.state).toBe('boot')
    expect(engine.isPaused).toBe(true)
    expect(engine.input.context).toBe('ui')
  })

  it('start 可指定本次进入的场景', async () => {
    const engine = createTestEngine()
    engine.scenes.register({ id: 'character', url: '/scenes/character.json' })
    const flow = createGameFlow(engine, { sceneId: 'main' })

    await flow.start('character')

    expect(flow.state).toBe('play')
    expect(engine.state.sceneId).toBe('character')
  })

  it('返回主菜单后可再次开始，恢复场景与模拟', async () => {
    const engine = createTestEngine()
    const flow = createGameFlow(engine, { sceneId: 'main' })
    await flow.start()
    flow.returnToMenu()
    expect(engine.state.sceneId).toBe(null)

    await flow.start()
    expect(flow.state).toBe('play')
    expect(engine.state.sceneId).toBe('main')
    expect(engine.isPaused).toBe(false)
    expect(engine.input.context).toBe('game')
  })

  it('加载失败停在 loading 并暴露错误，重试成功后自动进入 play', async () => {
    const engine = createTestEngine()
    let attempts = 0
    const pipeline = createLoadingPipeline([
      {
        id: 'audio',
        load: () => {
          attempts += 1
          return attempts === 1 ? Promise.reject(new Error('音频加载失败')) : Promise.resolve()
        },
      },
    ])
    const flow = createGameFlow(engine, { sceneId: 'main', pipeline })

    await flow.start()
    expect(flow.state).toBe('loading')
    expect(flow.loading.status).toBe('error')
    expect(flow.loading.error).toBe('音频加载失败')
    expect(engine.isPaused).toBe(true)

    await flow.retry()
    expect(flow.state).toBe('play')
    expect(engine.state.sceneId).toBe('main')
    expect(engine.isPaused).toBe(false)
  })

  it('加载进度透传给订阅者，完成后进入 play', async () => {
    const engine = createTestEngine()
    let report!: (fraction: number) => void
    let finish!: () => void
    const pipeline = createLoadingPipeline([
      {
        id: 'model',
        load: (fn) => {
          report = fn
          return new Promise<void>((resolve) => {
            finish = resolve
          })
        },
      },
    ])
    const flow = createGameFlow(engine, { sceneId: 'main', pipeline })
    const seen: number[] = []
    flow.subscribeLoading((state) => seen.push(state.progress))

    const starting = flow.start()
    report(0.4)
    expect(flow.loading.progress).toBeCloseTo(0.4)

    finish()
    await starting
    expect(flow.state).toBe('play')
    expect(seen.at(-1)).toBe(1)
  })
})
