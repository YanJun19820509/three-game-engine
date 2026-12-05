import { describe, expect, it } from 'vitest'
import { collectCapabilities, selectCapabilities } from './capabilities'
import {
  buildRepairMessage,
  buildSystemPrompt,
  extractInjectableRules,
  formatSceneSummary,
} from './prompt'
import type { SceneSummary } from './document'

const registry = {
  Transform: {
    name: 'Transform',
    slot: 'transform',
    properties: { position: { type: 'vector3', default: [0, 0, 0] } },
  },
  Mesh: { name: 'Mesh', slot: 'object', properties: { castShadow: { type: 'boolean', default: true } } },
  Geometry: {
    name: 'Geometry',
    slot: 'geometry',
    properties: { geometryType: { type: 'select', default: 'box', options: [{ value: 'box' }] } },
  },
  Material: {
    name: 'Material',
    slot: 'material',
    properties: { materialId: { type: 'string', default: 'stone' } },
  },
  CharacterController: {
    name: 'CharacterController',
    description: '胶囊角色控制器',
    properties: { moveSpeed: { type: 'number', default: 5 } },
  },
  ParticleEmitter: {
    name: 'ParticleEmitter',
    description: '粒子发射器',
    properties: { preset: { type: 'select', default: 'spark', options: [{ value: 'spark' }] } },
  },
}

const summary: SceneSummary = {
  revision: 'rev_3',
  prefabId: 'main',
  rootId: 'world',
  nodeCount: 2,
  protectedIds: ['world', 'player'],
  materials: ['stone'],
  nodes: [
    { id: 'world', parentId: null, types: [] },
    { id: 'player', name: 'Player', parentId: 'world', types: ['Transform'] },
  ],
  truncated: false,
}

describe('extractInjectableRules', () => {
  it('取出注入段，剔除全量能力清单与维护章节', () => {
    const rules = extractInjectableRules()
    expect(rules).toContain('## 1. 输出契约')
    expect(rules).toContain('capability_missing')
    expect(rules).not.toContain('GENERATED:CAPABILITIES:START')
    expect(rules).not.toContain('## 9. 维护')
  })
})

describe('selectCapabilities', () => {
  const capabilities = collectCapabilities(registry)

  it('按中文需求命中对应组件', () => {
    const selected = selectCapabilities(capabilities, '给角色加移动和跳跃')
    expect(selected.map((capability) => capability.name)).toContain('CharacterController')
  })

  it('始终保留核心组件', () => {
    const selected = selectCapabilities(capabilities, '随便放点什么')
    expect(selected.map((capability) => capability.name)).toEqual(
      expect.arrayContaining(['Transform', 'Mesh', 'Geometry', 'Material']),
    )
  })

  it('命中粒子需求', () => {
    const selected = selectCapabilities(capabilities, '加一点火焰粒子')
    expect(selected.map((capability) => capability.name)).toContain('ParticleEmitter')
  })
})

describe('formatSceneSummary', () => {
  it('包含 revision、受保护节点与节点索引', () => {
    const text = formatSceneSummary(summary)
    expect(text).toContain('revision: rev_3')
    expect(text).toContain('protectedIds: world, player')
    expect(text).toContain('player "Player" | parent=world | Transform')
  })
})

describe('buildSystemPrompt', () => {
  it('拼出规则、可用组件与场景摘要', () => {
    const prompt = buildSystemPrompt({
      query: '加三个箱子',
      summary,
      capabilities: collectCapabilities(registry),
    })
    expect(prompt).toContain('## 规则')
    expect(prompt).toContain('## 本次可用组件')
    expect(prompt).toContain('Transform(slot=transform)')
    expect(prompt).toContain('revision: rev_3')
    expect(prompt).toContain('"expectedRevision":"<上面的 revision>"')
  })
})

describe('buildRepairMessage', () => {
  it('带上错误码与修复提示', () => {
    const message = buildRepairMessage([
      { code: 'E001', path: 'commands[0].node.components.gun.type', message: '未注册的组件类型 Turret' },
    ])
    expect(message).toContain('E001')
    expect(message).toContain('修复：')
  })
})
