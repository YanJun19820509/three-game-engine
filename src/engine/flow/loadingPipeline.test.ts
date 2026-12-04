import { describe, expect, it } from 'vitest'
import { createLoadingPipeline, type LoadingStage } from './loadingPipeline'

/** 手动收尾的阶段：report 汇报进度，finish 让阶段完成 */
function stage(id: string, weight = 1) {
  const reports: Array<(fraction: number) => void> = []
  const finishes: Array<() => void> = []
  const definition: LoadingStage = {
    id,
    weight,
    load: (report) => {
      reports.push(report)
      return new Promise<void>((resolve) => {
        finishes.push(resolve)
      })
    },
  }
  return {
    definition,
    progress: (fraction: number) => reports.at(-1)?.(fraction),
    finish: () => finishes.at(-1)?.(),
    get runs() {
      return reports.length
    },
  }
}

/** 让出微任务，等流水线把阶段完成写回状态 */
const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('加载流水线：阶段进度与失败重试', () => {
  it('按顺序执行阶段，进度按权重归一化', async () => {
    const first = stage('model', 1)
    const second = stage('audio', 3)
    const pipeline = createLoadingPipeline([first.definition, second.definition])

    const running = pipeline.run()
    expect(pipeline.state.status).toBe('running')
    expect(pipeline.state.stageId).toBe('model')

    first.progress(0.5)
    expect(pipeline.state.progress).toBeCloseTo(0.125)
    first.finish()
    await tick()
    expect(pipeline.state.progress).toBeCloseTo(0.25)
    expect(pipeline.state.stageId).toBe('audio')

    second.progress(0.5)
    expect(pipeline.state.progress).toBeCloseTo(0.625)

    second.finish()
    await expect(running).resolves.toBe(true)
    expect(pipeline.state).toEqual({
      status: 'done',
      stageId: null,
      progress: 1,
      error: null,
    })
  })

  it('阶段失败时记录错误并停止后续阶段', async () => {
    const first = stage('model')
    const broken: LoadingStage = {
      id: 'audio',
      load: () => Promise.reject(new Error('音频加载失败')),
    }
    const never = stage('texture')
    const pipeline = createLoadingPipeline([first.definition, broken, never.definition])

    const running = pipeline.run()
    first.finish()
    await expect(running).resolves.toBe(false)

    expect(pipeline.state.status).toBe('error')
    expect(pipeline.state.stageId).toBe('audio')
    expect(pipeline.state.error).toBe('音频加载失败')
    expect(pipeline.state.progress).toBeCloseTo(1 / 3)
    expect(never.runs).toBe(0)
  })

  it('重试只重跑失败阶段及其后续，已完成的阶段不重复执行', async () => {
    const first = stage('model')
    let attempts = 0
    const flaky: LoadingStage = {
      id: 'audio',
      load: () => {
        attempts += 1
        return attempts === 1 ? Promise.reject(new Error('第一次失败')) : Promise.resolve()
      },
    }
    const pipeline = createLoadingPipeline([first.definition, flaky])

    const firstRun = pipeline.run()
    first.finish()
    await expect(firstRun).resolves.toBe(false)

    await expect(pipeline.retry()).resolves.toBe(true)
    expect(attempts).toBe(2)
    expect(first.runs).toBe(1)
    expect(pipeline.state.status).toBe('done')
    expect(pipeline.state.progress).toBe(1)
  })

  it('阶段报告的进度会被夹紧到 0-1', async () => {
    const only = stage('model')
    const pipeline = createLoadingPipeline([only.definition])

    const running = pipeline.run()
    only.progress(2)
    expect(pipeline.state.progress).toBe(1)
    only.progress(-1)
    expect(pipeline.state.progress).toBe(0)

    only.finish()
    await running
  })

  it('订阅者收到运行、完成的状态变化', async () => {
    const only = stage('model')
    const pipeline = createLoadingPipeline([only.definition])
    const seen: string[] = []
    pipeline.subscribe((state) => seen.push(`${state.status}:${state.stageId ?? '-'}`))

    const running = pipeline.run()
    only.finish()
    await running

    expect(seen[0]).toBe('running:model')
    expect(seen.at(-1)).toBe('done:-')
  })

  it('取消后不再推进阶段，重新 run 从头开始', async () => {
    const first = stage('model')
    const second = stage('audio')
    const pipeline = createLoadingPipeline([first.definition, second.definition])

    const running = pipeline.run()
    first.progress(0.5)
    pipeline.cancel()
    expect(pipeline.state.status).toBe('idle')

    first.progress(1)
    first.finish()
    await expect(running).resolves.toBe(false)
    expect(second.runs).toBe(0)
    expect(pipeline.state.status).toBe('idle')
  })

  it('空阶段列表直接完成', async () => {
    const pipeline = createLoadingPipeline([])

    await expect(pipeline.run()).resolves.toBe(true)
    expect(pipeline.state.status).toBe('done')
    expect(pipeline.state.progress).toBe(1)
  })
})
