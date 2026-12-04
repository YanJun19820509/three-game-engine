// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createEngine } from '../engine/Engine'
import { DebugPanel } from './DebugPanel'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

function createEngineWithMetrics() {
  const engine = createEngine()
  engine.metrics.fps = 60
  engine.metrics.frameMs = 16.7
  engine.metrics.drawCalls = 42
  engine.metrics.bodyCount = 7
  engine.metrics.systemMs = { physics: 1.5, render: 0.25 }
  return engine
}

describe('调试面板', () => {
  it('展示 FPS、帧耗时、实体/物理体/绘制调用与系统耗时', () => {
    render(<DebugPanel engine={createEngineWithMetrics()} />)

    expect(screen.getByText('60')).toBeTruthy()
    expect(screen.getByText('16.7 ms')).toBeTruthy()
    expect(screen.getByText('0 / 7 / 42')).toBeTruthy()
    expect(screen.getByText('physics')).toBeTruthy()
    expect(screen.getByText('1.50 ms')).toBeTruthy()
  })

  it('按 4Hz 刷新指标，而不是逐帧更新', () => {
    vi.useFakeTimers()
    const engine = createEngineWithMetrics()
    render(<DebugPanel engine={engine} />)

    engine.metrics.fps = 30
    act(() => {
      vi.advanceTimersByTime(249)
    })
    expect(screen.getByText('60')).toBeTruthy()

    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(screen.getByText('30')).toBeTruthy()
  })

  it('调整时间缩放立即写入引擎并回显当前值', () => {
    const engine = createEngine()
    render(<DebugPanel engine={engine} />)
    const slider = screen.getByRole('slider') as HTMLInputElement
    expect(slider.value).toBe('1')

    fireEvent.change(slider, { target: { value: '0.5' } })

    expect(engine.state.timeScale).toBe(0.5)
    expect(screen.getByText(/时间缩放 0.5/)).toBeTruthy()
  })
})
