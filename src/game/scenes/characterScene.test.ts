import { describe, expect, it } from 'vitest'
import type { GameObject } from 'react-three-game/core'
import { characterScene } from './characterScene'

function flatten(node: GameObject): GameObject[] {
  return [node, ...(node.children ?? []).flatMap(flatten)]
}

const nodes = flatten(characterScene.root)
const find = (id: string) => nodes.find((node) => node.id === id)

describe('角色验收场景', () => {
  it('包含可操控角色', () => {
    expect(find('player')?.components?.character?.type).toBe('CharacterController')
  })

  it('包含斜坡与连续台阶', () => {
    // 旋转为正：坡底朝出生点，角色从出生点方向可直接上坡
    expect(find('ramp')?.components?.transform?.properties.rotation[0]).toBeGreaterThan(0)
    expect(find('ramp')?.components?.physics?.properties.type).toBe('fixed')
    expect(['step-1', 'step-2', 'step-3'].every((id) => find(id) !== undefined)).toBe(true)
  })

  it('台阶从出生点方向逐级抬升', () => {
    const steps = ['step-1', 'step-2', 'step-3'].map((id) => find(id))
    const heights = steps.map((node) => node?.components?.geometry?.properties.args[1])
    const positions = steps.map((node) => node?.components?.transform?.properties.position[2])

    expect(heights).toEqual([0.25, 0.5, 0.75])
    expect(positions[0]).toBeGreaterThan(positions[1])
    expect(positions[1]).toBeGreaterThan(positions[2])
  })

  it('包含可推动箱子与移动平台', () => {
    expect(find('crate-a')?.components?.physics?.properties.type).toBe('dynamic')
    expect(find('moving-platform')?.components?.platform?.type).toBe('MovingPlatform')
    expect(find('moving-platform')?.components?.physics?.properties.type).toBe(
      'kinematicPosition',
    )
  })

  it('包含用于验证相机遮挡的墙体', () => {
    expect(find('camera-wall')?.components?.physics?.properties.type).toBe('fixed')
  })
})
