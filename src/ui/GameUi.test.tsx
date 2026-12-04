// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { createEngine } from '../engine/Engine'
import { createGameFlow } from '../engine/flow/gameFlow'
import { createLoadingPipeline } from '../engine/flow/loadingPipeline'
import { GameUi } from './GameUi'

afterEach(cleanup)

function createUiFlow({ gated = true } = {}) {
  const engine = createEngine()
  engine.scenes.register({ id: 'main', url: '/scenes/main.json' })
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const flow = createGameFlow(engine, {
    sceneId: 'main',
    pipeline: gated ? createLoadingPipeline([{ id: 'scene', load: () => gate }]) : undefined,
  })
  return { engine, flow, release }
}

describe('GameUi', () => {
  it('主菜单点击开始后显示 Loading，加载完成后菜单消失', async () => {
    const { flow, release } = createUiFlow()
    render(<GameUi flow={flow} />)

    const startButton = screen.getByRole('button', { name: '开始游戏' })
    fireEvent.click(startButton)

    expect(screen.getByText('正在加载…')).toBeTruthy()

    await act(async () => {
      release()
      await Promise.resolve()
    })

    await waitFor(() => {
      expect(screen.queryByText('正在加载…')).toBeNull()
      expect(screen.queryByRole('button', { name: '开始游戏' })).toBeNull()
    })
  })

  it('主菜单可选择进入角色验收场景', async () => {
    const { engine, flow } = createUiFlow({ gated: false })
    engine.scenes.register({ id: 'character', url: '/scenes/character.json' })
    render(
      <GameUi flow={flow} scenes={[{ id: 'character', label: '角色验收场景' }]} />,
    )

    fireEvent.click(screen.getByRole('button', { name: '角色验收场景' }))

    await act(async () => {
      await Promise.resolve()
    })

    expect(flow.state).toBe('play')
    expect(engine.state.sceneId).toBe('character')
  })

  it('暂停菜单可继续游戏，也可返回主菜单', async () => {
    const { flow } = createUiFlow({ gated: false })
    render(<GameUi flow={flow} />)
    await act(async () => {
      await flow.start()
    })

    act(() => {
      flow.pause()
    })
    expect(screen.getByText('已暂停')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '继续游戏' }))
    expect(flow.state).toBe('play')
    expect(screen.queryByText('已暂停')).toBeNull()

    act(() => {
      flow.pause()
    })
    fireEvent.click(screen.getByRole('button', { name: '返回主菜单' }))

    expect(flow.state).toBe('boot')
    expect(screen.getByRole('button', { name: '开始游戏' })).toBeTruthy()
  })

  it('加载页展示阶段文案与百分比进度', async () => {
    const engine = createEngine()
    engine.scenes.register({ id: 'main', url: '/scenes/main.json' })
    let report!: (fraction: number) => void
    let finish!: () => void
    const pipeline = createLoadingPipeline([
      {
        id: 'scene',
        load: (fn) => {
          report = fn
          return new Promise<void>((resolve) => {
            finish = resolve
          })
        },
      },
    ])
    const flow = createGameFlow(engine, { sceneId: 'main', pipeline })
    render(<GameUi flow={flow} />)

    fireEvent.click(screen.getByRole('button', { name: '开始游戏' }))
    await act(async () => {
      report(0.4)
    })

    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('40')
    expect(screen.getByText(/加载场景/)).toBeTruthy()

    await act(async () => {
      finish()
      await Promise.resolve()
    })
    await waitFor(() => expect(screen.queryByText('正在加载…')).toBeNull())
  })

  it('加载失败展示错误与重试按钮，重试成功后自动进入游戏', async () => {
    const engine = createEngine()
    engine.scenes.register({ id: 'main', url: '/scenes/main.json' })
    let attempts = 0
    const pipeline = createLoadingPipeline([
      {
        id: 'audio',
        load: () => {
          attempts += 1
          return attempts === 1
            ? Promise.reject(new Error('音频加载失败'))
            : Promise.resolve()
        },
      },
    ])
    const flow = createGameFlow(engine, { sceneId: 'main', pipeline })
    render(<GameUi flow={flow} />)

    fireEvent.click(screen.getByRole('button', { name: '开始游戏' }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('音频加载失败'))
    // 持续失败时可以退回主菜单，不会困在加载页
    expect(screen.getByRole('button', { name: '返回主菜单' })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    await waitFor(() => expect(screen.queryByText('正在加载…')).toBeNull())
    expect(flow.state).toBe('play')
  })
})
