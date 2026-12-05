import { describe, expect, it } from 'vitest'
import {
  formatIssuesForAi,
  parseCommandBatch,
  validateCommandBatch,
  type AiComponentData,
  type ComponentRegistryLike,
  type ValidationContext,
} from './validate'

const registry: ComponentRegistryLike = {
  Transform: {
    name: 'Transform',
    slot: 'transform',
    properties: {
      position: { type: 'vector3', default: [0, 0, 0] },
      rotation: { type: 'vector3', default: [0, 0, 0] },
      scale: { type: 'vector3', default: [1, 1, 1] },
    },
  },
  Mesh: {
    name: 'Mesh',
    slot: 'object',
    properties: { castShadow: { type: 'boolean', default: true } },
  },
  Geometry: {
    name: 'Geometry',
    slot: 'geometry',
    properties: {
      geometryType: { type: 'select', default: 'box', options: [{ value: 'box' }, { value: 'sphere' }] },
      args: { type: 'array', default: [1, 1, 1] },
    },
  },
  Material: {
    name: 'Material',
    slot: 'material',
    properties: { materialId: { type: 'string', default: 'stone' } },
  },
  CrashcatPhysics: {
    name: 'CrashcatPhysics',
    properties: {
      type: {
        type: 'select',
        default: 'fixed',
        options: [{ value: 'fixed' }, { value: 'dynamic' }],
      },
      friction: { type: 'number', default: 0.6, min: 0, max: 1 },
    },
  },
  BoneAttachment: {
    name: 'BoneAttachment',
    properties: {
      boneName: { type: 'string', default: 'handR' },
      targetNodeId: { type: 'string', default: '' },
    },
  },
}

const existing: Record<string, Record<string, AiComponentData>> = {
  player: {
    mesh: { type: 'Mesh', properties: { castShadow: true } },
    physics: { type: 'CrashcatPhysics', properties: { type: 'dynamic', friction: 0.5 } },
  },
  crate: {
    geometry: { type: 'Geometry', properties: { args: [1, 1, 1] } },
  },
}

function makeContext(overrides: Partial<ValidationContext> = {}): ValidationContext {
  return {
    revision: 'rev_12',
    registry,
    nodes: new Map<string, string | null>([
      ['world', null],
      ['player', 'world'],
      ['crate', 'world'],
    ]),
    protectedIds: ['player'],
    nodeComponents: (id) => existing[id],
    ...overrides,
  }
}

const validNode = {
  id: 'crate-new',
  components: {
    transform: { type: 'Transform', properties: { position: [1, 1, 1] } },
    mesh: { type: 'Mesh', properties: { castShadow: true } },
    geometry: { type: 'Geometry', properties: { geometryType: 'box', args: [1, 1, 1] } },
    material: { type: 'Material', properties: { materialId: 'stone' } },
    physics: { type: 'CrashcatPhysics', properties: { type: 'dynamic', friction: 0.5 } },
  },
}

describe('parseCommandBatch', () => {
  it('解析纯 JSON', () => {
    const result = parseCommandBatch('{"expectedRevision":"rev_12","commands":[]}')
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.batch.commands).toHaveLength(0)
  })

  it('容忍 Markdown 围栏', () => {
    const result = parseCommandBatch('```json\n{"expectedRevision":"rev_12","commands":[]}\n```')
    expect(result.ok).toBe(true)
  })

  it('非法 JSON 报 E011', () => {
    const result = parseCommandBatch('{oops}')
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.issues[0]?.code).toBe('E011')
  })

  it('缺少 commands 报 E011', () => {
    const result = parseCommandBatch('{"expectedRevision":"rev_12"}')
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.issues.map((issue) => issue.path)).toContain('$.commands')
  })
})

describe('validateCommandBatch', () => {
  it('接受合法的 add 批次', () => {
    const result = validateCommandBatch(
      { expectedRevision: 'rev_12', commands: [{ op: 'add', parentId: 'world', node: validNode }] },
      makeContext(),
    )
    expect(result.issues).toEqual([])
    expect(result.ok).toBe(true)
    expect(result.createdIds).toEqual(['crate-new'])
  })

  it('组件未注册报 E001', () => {
    const result = validateCommandBatch(
      {
        expectedRevision: 'rev_12',
        commands: [
          {
            op: 'add',
            parentId: 'world',
            node: { id: 'turret', components: { gun: { type: 'Turret', properties: {} } } },
          },
        ],
      },
      makeContext(),
    )
    expect(result.issues[0]?.code).toBe('E001')
    expect(result.issues[0]?.path).toBe('commands[0].node.components.gun.type')
  })

  it('未知属性报 E002', () => {
    const result = validateCommandBatch(
      {
        expectedRevision: 'rev_12',
        commands: [
          {
            op: 'add',
            parentId: 'world',
            node: {
              id: 'crate-x',
              components: { mesh: { type: 'Mesh', properties: { castShadows: true } } },
            },
          },
        ],
      },
      makeContext(),
    )
    expect(result.issues.map((issue) => issue.code)).toContain('E002')
  })

  it('类型错误报 E003（字符串冒充 vector3、数值越界）', () => {
    const result = validateCommandBatch(
      {
        expectedRevision: 'rev_12',
        commands: [
          {
            op: 'add',
            parentId: 'world',
            node: {
              id: 'crate-y',
              components: {
                transform: { type: 'Transform', properties: { position: '1,2,3' } },
                physics: { type: 'CrashcatPhysics', properties: { friction: 3 } },
              },
            },
          },
        ],
      },
      makeContext(),
    )
    const codes = result.issues.map((issue) => `${issue.code}:${issue.path}`)
    expect(codes).toContain('E003:commands[0].node.components.transform.properties.position')
    expect(codes).toContain('E003:commands[0].node.components.physics.properties.friction')
  })

  it('id 重复或格式非法报 E004', () => {
    const duplicated = validateCommandBatch(
      { expectedRevision: 'rev_12', commands: [{ op: 'add', parentId: 'world', node: { ...validNode, id: 'crate' } }] },
      makeContext(),
    )
    expect(duplicated.issues[0]?.code).toBe('E004')

    const illegal = validateCommandBatch(
      { expectedRevision: 'rev_12', commands: [{ op: 'add', parentId: 'world', node: { ...validNode, id: 'Crate A' } }] },
      makeContext(),
    )
    expect(illegal.issues[0]?.code).toBe('E004')
  })

  it('父节点不存在报 E005', () => {
    const result = validateCommandBatch(
      { expectedRevision: 'rev_12', commands: [{ op: 'add', parentId: 'ghost', node: validNode }] },
      makeContext(),
    )
    expect(result.issues.map((issue) => issue.code)).toContain('E005')
  })

  it('引用不存在的节点报 E006', () => {
    const result = validateCommandBatch(
      {
        expectedRevision: 'rev_12',
        commands: [
          {
            op: 'add',
            parentId: 'world',
            node: {
              id: 'orb',
              components: {
                attach: { type: 'BoneAttachment', properties: { targetNodeId: 'missing-node' } },
              },
            },
          },
        ],
      },
      makeContext(),
    )
    expect(result.issues[0]?.code).toBe('E006')
  })

  it('同槽位冲突报 E007', () => {
    const result = validateCommandBatch(
      {
        expectedRevision: 'rev_12',
        commands: [
          {
            op: 'add',
            parentId: 'world',
            node: {
              id: 'crate-z',
              components: {
                transformA: { type: 'Transform', properties: {} },
                transformB: { type: 'Transform', properties: {} },
              },
            },
          },
        ],
      },
      makeContext(),
    )
    expect(result.issues[0]?.code).toBe('E007')
  })

  it('改动受保护节点报 E008', () => {
    const remove = validateCommandBatch(
      { expectedRevision: 'rev_12', commands: [{ op: 'remove', id: 'player' }] },
      makeContext(),
    )
    expect(remove.issues[0]?.code).toBe('E008')

    const patchBoolean = validateCommandBatch(
      {
        expectedRevision: 'rev_12',
        commands: [{ op: 'patch', id: 'player', components: { mesh: { properties: { castShadow: false } } } }],
      },
      makeContext(),
    )
    expect(patchBoolean.issues[0]?.code).toBe('E008')
  })

  it('受保护节点的数值属性允许修改', () => {
    const result = validateCommandBatch(
      {
        expectedRevision: 'rev_12',
        commands: [
          { op: 'patch', id: 'player', components: { physics: { properties: { friction: 0.9 } } } },
        ],
      },
      makeContext(),
    )
    expect(result.ok).toBe(true)
  })

  it('revision 不匹配报 E009', () => {
    const result = validateCommandBatch(
      { expectedRevision: 'rev_99', commands: [] },
      makeContext(),
    )
    expect(result.issues[0]?.code).toBe('E009')
  })

  it('批次超限报 E010', () => {
    const commands = Array.from({ length: 31 }, () => ({ op: 'capability_missing', need: 'x' }))
    const result = validateCommandBatch(
      { expectedRevision: 'rev_12', commands },
      makeContext(),
    )
    expect(result.issues.map((issue) => issue.code)).toContain('E010')
  })

  it('未知 op 报 E012', () => {
    const result = validateCommandBatch(
      { expectedRevision: 'rev_12', commands: [{ op: 'destroyEverything' }] },
      makeContext(),
    )
    expect(result.issues[0]?.code).toBe('E012')
  })

  it('patch 到不存在的组件 key 报 E002', () => {
    const result = validateCommandBatch(
      {
        expectedRevision: 'rev_12',
        commands: [{ op: 'patch', id: 'crate', components: { material: { properties: { materialId: 'x' } } } }],
      },
      makeContext(),
    )
    expect(result.issues[0]?.code).toBe('E002')
  })

  it('缺少 nodeComponents 时 patch 只做结构校验', () => {
    const result = validateCommandBatch(
      {
        expectedRevision: 'rev_12',
        commands: [{ op: 'patch', id: 'crate', components: { geometry: { properties: { args: [2, 1, 1] } } } }],
      },
      makeContext({ nodeComponents: undefined }),
    )
    expect(result.ok).toBe(true)
  })

  it('不能删除根节点', () => {
    const result = validateCommandBatch(
      { expectedRevision: 'rev_12', commands: [{ op: 'remove', id: 'world' }] },
      makeContext(),
    )
    expect(result.issues[0]?.code).toBe('E012')
  })

  it('不能把节点移动到自己的子树', () => {
    const nodes = new Map<string, string | null>([
      ['world', null],
      ['a', 'world'],
      ['b', 'a'],
    ])
    const result = validateCommandBatch(
      { expectedRevision: 'rev_12', commands: [{ op: 'move', id: 'a', parentId: 'b' }] },
      makeContext({ nodes }),
    )
    expect(result.issues[0]?.code).toBe('E012')
  })

  it('同批次内后创建节点可以引用先创建节点', () => {
    const result = validateCommandBatch(
      {
        expectedRevision: 'rev_12',
        commands: [
          { op: 'add', parentId: 'world', node: { id: 'holder', components: {} } },
          {
            op: 'add',
            parentId: 'world',
            node: {
              id: 'orb',
              components: { attach: { type: 'BoneAttachment', properties: { targetNodeId: 'holder' } } },
            },
          },
        ],
      },
      makeContext(),
    )
    expect(result.ok).toBe(true)
  })

  it('transform 缺少所有分量报 E012', () => {
    const result = validateCommandBatch(
      { expectedRevision: 'rev_12', commands: [{ op: 'transform', id: 'crate' }] },
      makeContext(),
    )
    expect(result.issues[0]?.code).toBe('E012')
  })

  it('把错误拼成可回填文本', () => {
    const result = validateCommandBatch(
      { expectedRevision: 'rev_12', commands: [{ op: 'add', parentId: 'ghost', node: validNode }] },
      makeContext(),
    )
    const text = formatIssuesForAi(result.issues)
    expect(text).toContain('E005')
    expect(text).toContain('修复：')
  })
})
