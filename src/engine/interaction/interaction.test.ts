import type { RootState } from '@react-three/fiber'
import { BoxGeometry, Mesh, MeshBasicMaterial, PerspectiveCamera, SphereGeometry } from 'three'
import { describe, expect, it } from 'vitest'
import { createEngine } from '../Engine'
import { createInteractionService } from './interactionService'

const frame = {} as RootState

/** 相机在 +Z 轴上看向原点 */
function createCamera(z = 2.5): PerspectiveCamera {
  const camera = new PerspectiveCamera(60, 1, 0.1, 100)
  camera.position.set(0, 0, z)
  camera.updateMatrixWorld()
  return camera
}

function createBox(): Mesh {
  return new Mesh(new BoxGeometry(1, 1, 1), new MeshBasicMaterial())
}

describe('交互服务：准星提示', () => {
  it('准星进入可交互物显示提示，离开后消失', () => {
    const engine = createEngine()
    const service = createInteractionService(engine)
    service.setCamera(createCamera())

    const mesh = createBox()
    service.registerTarget({ id: 'crate', object: mesh, prompt: '拾取' })
    service.update()
    expect(service.target?.prompt).toBe('拾取')

    mesh.position.set(0, 0, -20)
    mesh.updateMatrixWorld()
    service.update()
    expect(service.target).toBeNull()
  })

  it('提示变化会通知订阅者', () => {
    const engine = createEngine()
    const service = createInteractionService(engine)
    service.setCamera(createCamera())

    const prompts: Array<string | null> = []
    service.subscribe((hit) => prompts.push(hit?.target.prompt ?? null))

    const mesh = createBox()
    const unregister = service.registerTarget({ id: 'crate', object: mesh, prompt: '拾取' })
    service.update()
    unregister()
    service.update()

    expect(prompts).toEqual(['拾取', null])
  })

  it('只提示可交互对象，未注册对象不产生提示', () => {
    const engine = createEngine()
    const service = createInteractionService(engine)
    service.setCamera(createCamera())

    const decoy = createBox()
    decoy.position.set(0, 0, 1)
    decoy.updateMatrixWorld()

    service.update()
    expect(service.target).toBeNull()
  })

  it('目标 enabled=false 时不提示', () => {
    const engine = createEngine()
    const service = createInteractionService(engine)
    service.setCamera(createCamera())

    const mesh = createBox()
    service.registerTarget({ id: 'crate', object: mesh, prompt: '拾取', enabled: false })
    service.update()
    expect(service.target).toBeNull()
  })
})

describe('交互服务：按键触发', () => {
  it('按键触发当前目标的回调', () => {
    const engine = createEngine()
    const service = createInteractionService(engine)
    service.setCamera(createCamera())

    const calls: string[] = []
    const mesh = createBox()
    service.registerTarget({
      id: 'crate',
      object: mesh,
      prompt: '拾取',
      onInteract: () => calls.push('crate'),
    })

    engine.input.setVirtualAction('interact', 1)
    engine.update(1 / 60, frame)

    expect(calls).toEqual(['crate'])
  })

  it('没有目标时不触发任何回调', () => {
    const engine = createEngine()
    const service = createInteractionService(engine)
    service.setCamera(createCamera())

    const calls: string[] = []
    const mesh = createBox()
    mesh.position.set(0, 0, -20)
    mesh.updateMatrixWorld()
    service.registerTarget({
      id: 'crate',
      object: mesh,
      prompt: '拾取',
      onInteract: () => calls.push('crate'),
    })

    engine.input.setVirtualAction('interact', 1)
    engine.update(1 / 60, frame)

    expect(calls).toEqual([])
  })
})

describe('交互服务：菜单状态禁用', () => {
  it('UI 输入上下文下不触发交互', () => {
    const engine = createEngine()
    const service = createInteractionService(engine)
    service.setCamera(createCamera())

    const calls: string[] = []
    service.registerTarget({
      id: 'crate',
      object: createBox(),
      prompt: '拾取',
      onInteract: () => calls.push('crate'),
    })

    engine.input.setContext('ui')
    engine.input.setVirtualAction('interact', 1)
    engine.update(1 / 60, frame)

    expect(calls).toEqual([])
  })

  it('暂停时清除提示且不触发交互', () => {
    const engine = createEngine()
    const service = createInteractionService(engine)
    service.setCamera(createCamera())

    const calls: string[] = []
    service.registerTarget({
      id: 'crate',
      object: createBox(),
      prompt: '拾取',
      onInteract: () => calls.push('crate'),
    })

    service.update()
    expect(service.target?.prompt).toBe('拾取')

    engine.setPaused(true)
    engine.input.setVirtualAction('interact', 1)
    engine.update(1 / 60, frame)

    expect(service.target).toBeNull()
    expect(calls).toEqual([])
  })
})

describe('交互服务：非物理网格拾取（BVH）', () => {
  it('BVH 拾取的命中点与距离准确', () => {
    const engine = createEngine()
    const service = createInteractionService(engine, { maxDistance: 10 })
    service.setCamera(createCamera(5))

    const geometry = new SphereGeometry(1, 64, 48)
    const mesh = new Mesh(geometry, new MeshBasicMaterial())
    mesh.updateMatrixWorld()
    service.registerTarget({ id: 'orb', object: mesh, prompt: '拾取' })

    service.update()

    expect(geometry.boundsTree).toBeDefined()
    expect(service.target?.id).toBe('orb')
    const hit = service.hit
    expect(hit).not.toBeNull()
    expect(hit!.distance).toBeCloseTo(4, 2)
    expect(hit!.point[2]).toBeCloseTo(1, 2)
  })

  it('关闭 BVH 时命中结果一致，且不生成加速结构', () => {
    const engine = createEngine()
    const service = createInteractionService(engine, { useBvh: false, maxDistance: 10 })
    service.setCamera(createCamera(5))

    const geometry = new SphereGeometry(1, 64, 48)
    const mesh = new Mesh(geometry, new MeshBasicMaterial())
    mesh.updateMatrixWorld()
    service.registerTarget({ id: 'orb', object: mesh, prompt: '拾取' })

    service.update()

    expect(geometry.boundsTree).toBeUndefined()
    expect(service.target?.id).toBe('orb')
    expect(service.hit!.distance).toBeCloseTo(4, 2)
  })

  it('注销目标后释放 BVH 加速结构并恢复 raycast', () => {
    const engine = createEngine()
    const service = createInteractionService(engine, { maxDistance: 10 })
    service.setCamera(createCamera(5))

    const geometry = new SphereGeometry(1, 32, 24)
    const mesh = new Mesh(geometry, new MeshBasicMaterial())
    mesh.updateMatrixWorld()
    const unregister = service.registerTarget({ id: 'orb', object: mesh, prompt: '拾取' })

    expect(geometry.boundsTree).toBeDefined()
    unregister()

    expect(geometry.boundsTree).toBeUndefined()
    expect(mesh.raycast).toBe(Mesh.prototype.raycast)
    expect(service.target).toBeNull()
  })
})
