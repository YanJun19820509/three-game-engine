import { describe, expect, it } from 'vitest'
import { createSceneLoadGate } from './sceneLoadGate'

describe('场景加载门：PrefabInstance 状态桥接', () => {
  it('prepare 开启新一轮并自增 attempt，供 SceneHost 重挂预制体', () => {
    const gate = createSceneLoadGate()

    gate.prepare('main')

    expect(gate.state).toEqual({
      sceneId: 'main',
      attempt: 1,
      phase: 'loading',
      error: null,
    })
  })

  it('loading / compiling 阶段不完成等待，ready 才完成', async () => {
    const gate = createSceneLoadGate()
    gate.prepare('main')
    const waiting = gate.wait()
    let settled = false
    void waiting.then(() => {
      settled = true
    })

    gate.report({ phase: 'loading' })
    gate.report({ phase: 'compiling', loadMs: 12 })
    await Promise.resolve()
    expect(settled).toBe(false)
    expect(gate.state.phase).toBe('compiling')

    gate.report({ phase: 'ready', loadMs: 12, compileMs: 3 })
    await expect(waiting).resolves.toBeUndefined()
    expect(gate.state.phase).toBe('ready')
  })

  it('PrefabInstance 报错时拒绝等待并记录错误', async () => {
    const gate = createSceneLoadGate()
    gate.prepare('main')
    const waiting = gate.wait()

    gate.report({ phase: 'error', error: new Error('模型下载失败') })

    await expect(waiting).rejects.toThrow('模型下载失败')
    expect(gate.state.phase).toBe('error')
    expect(gate.state.error).toBe('模型下载失败')
  })

  it('先报错后等待时立即拒绝，不会挂起', async () => {
    const gate = createSceneLoadGate()
    gate.prepare('main')
    gate.report({ phase: 'error', error: '404' })

    await expect(gate.wait()).rejects.toThrow('404')
  })

  it('失败后重新 prepare 会重新加载并等待新的 ready', async () => {
    const gate = createSceneLoadGate()
    gate.prepare('main')
    gate.report({ phase: 'error', error: '网络中断' })

    expect(gate.prepare('main')).toBe(true)
    expect(gate.state.attempt).toBe(2)

    const retried = gate.wait()
    gate.report({ phase: 'ready', loadMs: 1, compileMs: 1 }, 2)
    await expect(retried).resolves.toBeUndefined()
  })

  it('同一场景已就绪时 prepare 不重复加载', async () => {
    const gate = createSceneLoadGate()
    gate.prepare('main')
    const waiting = gate.wait()
    gate.report({ phase: 'ready', loadMs: 1, compileMs: 1 })
    await waiting

    expect(gate.prepare('main')).toBe(false)
    expect(gate.state.attempt).toBe(1)
  })

  it('切换场景会开启新一轮', () => {
    const gate = createSceneLoadGate()
    gate.prepare('main')

    expect(gate.prepare('boss')).toBe(true)
    expect(gate.state.sceneId).toBe('boss')
    expect(gate.state.attempt).toBe(2)
    expect(gate.state.phase).toBe('loading')
  })

  it('忽略过期 attempt 的上报，避免旧实例提前判定新场景就绪', () => {
    const gate = createSceneLoadGate()
    gate.prepare('main')
    gate.prepare('boss')

    gate.report({ phase: 'ready', loadMs: 1, compileMs: 1 }, 1)
    expect(gate.state.phase).toBe('loading')

    gate.report({ phase: 'ready', loadMs: 1, compileMs: 1 }, 2)
    expect(gate.state.phase).toBe('ready')
  })

  it('已经 ready 时再次等待立即完成', async () => {
    const gate = createSceneLoadGate()
    gate.prepare('main')
    gate.report({ phase: 'active', loadMs: 1, compileMs: 1 })

    await expect(gate.wait()).resolves.toBeUndefined()
  })

  it('场景卸载时结束等待并回到 idle，下次进入重新开始', async () => {
    const gate = createSceneLoadGate()
    gate.prepare('main')
    const waiting = gate.wait()

    gate.reset()

    await expect(waiting).rejects.toThrow('场景加载已取消')
    expect(gate.state.phase).toBe('idle')
    expect(gate.state.sceneId).toBe(null)

    gate.prepare('main')
    expect(gate.state.attempt).toBe(2)
  })
})
