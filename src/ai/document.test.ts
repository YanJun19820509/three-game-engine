// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import type { Prefab } from 'react-three-game/core'
import { createAiDocument, createMemoryStorage } from './document'
import type { ComponentRegistryLike } from './validate'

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
}

function createPrefabFixture(): Prefab {
  return {
    id: 'test',
    name: 'Test',
    materials: { stone: { color: '#888888' } },
    root: {
      id: 'world',
      name: 'World',
      children: [
        {
          id: 'crate',
          name: 'Crate',
          components: {
            transform: { type: 'Transform', properties: { position: [0, 0, 0] } },
            geometry: { type: 'Geometry', properties: { geometryType: 'box', args: [1, 1, 1] } },
            material: { type: 'Material', properties: { materialId: 'stone' } },
          },
        },
      ],
    },
  }
}

function createDocument(storage = createMemoryStorage()) {
  return createAiDocument({
    prefab: createPrefabFixture(),
    registry: () => registry,
    storage,
    storageKey: 'test-doc',
  })
}

const newNode = {
  id: 'crate-new',
  name: 'New Crate',
  components: {
    transform: { type: 'Transform', properties: { position: [1, 1, 1] } },
    geometry: { type: 'Geometry', properties: { geometryType: 'box', args: [1, 1, 1] } },
    material: { type: 'Material', properties: { materialId: 'stone' } },
  },
}

describe('createAiDocument', () => {
  it('增量新增节点并递增 revision', () => {
    const doc = createDocument()
    expect(doc.revision).toBe('rev_0')

    const result = doc.apply({
      expectedRevision: 'rev_0',
      commands: [{ op: 'add', parentId: 'world', node: newNode }],
    })

    expect(result.ok).toBe(true)
    expect(result.createdIds).toEqual(['crate-new'])
    expect(doc.revision).toBe('rev_1')
    expect(doc.summary().nodeCount).toBe(3)
    expect(doc.summary().nodes.map((node) => node.id)).toContain('crate-new')
  })

  it('校验失败时文档与 revision 都不变', () => {
    const doc = createDocument()
    const before = doc.summary().nodeCount

    const result = doc.apply({
      expectedRevision: 'rev_0',
      commands: [
        {
          op: 'add',
          parentId: 'world',
          node: { id: 'turret', components: { gun: { type: 'Turret', properties: {} } } },
        },
      ],
    })

    expect(result.ok).toBe(false)
    expect(result.issues[0]?.code).toBe('E001')
    expect(doc.revision).toBe('rev_0')
    expect(doc.summary().nodeCount).toBe(before)
  })

  it('patch 只改属性，保留其它组件', () => {
    const doc = createDocument()
    const result = doc.apply({
      expectedRevision: 'rev_0',
      commands: [
        { op: 'patch', id: 'crate', components: { geometry: { properties: { args: [2, 1, 1] } } } },
      ],
    })

    expect(result.ok).toBe(true)
    const components = doc.nodeComponents('crate')
    expect(components?.geometry?.properties).toMatchObject({ geometryType: 'box', args: [2, 1, 1] })
    expect(components?.material).toBeDefined()
  })

  it('transform 在缺少 Transform 组件时补一个', () => {
    const doc = createAiDocument({
      prefab: {
        id: 'bare',
        root: { id: 'world', children: [{ id: 'bare-node', components: {} }] },
      },
      registry: () => registry,
      storage: createMemoryStorage(),
      storageKey: 'bare',
    })

    const result = doc.apply({
      expectedRevision: 'rev_0',
      commands: [{ op: 'transform', id: 'bare-node', position: [2, 3, 4] }],
    })

    expect(result.ok).toBe(true)
    expect(doc.nodeComponents('bare-node')?.transform?.properties).toMatchObject({
      position: [2, 3, 4],
    })
  })

  it('remove 删除节点', () => {
    const doc = createDocument()
    const result = doc.apply({
      expectedRevision: 'rev_0',
      commands: [{ op: 'remove', id: 'crate' }],
    })

    expect(result.ok).toBe(true)
    expect(doc.nodeComponents('crate')).toBeUndefined()
  })

  it('material 同时写入材质表与节点引用', () => {
    const doc = createDocument()
    const result = doc.apply({
      expectedRevision: 'rev_0',
      commands: [
        { op: 'material', id: 'crate', material: { id: 'stone', color: '#ff0000', roughness: 0.4 } },
      ],
    })

    expect(result.ok).toBe(true)
    expect(doc.prefab().materials?.stone?.color).toBe('#ff0000')
    expect(doc.nodeComponents('crate')?.material?.properties).toMatchObject({ materialId: 'stone' })
  })

  it('undo / redo 可回退与恢复', () => {
    const doc = createDocument()
    doc.apply({
      expectedRevision: 'rev_0',
      commands: [{ op: 'add', parentId: 'world', node: newNode }],
    })

    expect(doc.canUndo()).toBe(true)
    expect(doc.undo()).toBe(true)
    expect(doc.nodeComponents('crate-new')).toBeUndefined()
    expect(doc.canRedo()).toBe(true)

    expect(doc.redo()).toBe(true)
    expect(doc.nodeComponents('crate-new')).toBeDefined()
  })

  it('连续 10 次编辑后可逐步回退到初始状态', () => {
    const doc = createDocument()
    const initialCount = doc.summary().nodeCount

    for (let index = 0; index < 10; index += 1) {
      const result = doc.apply({
        expectedRevision: doc.revision,
        commands: [
          {
            op: 'add',
            parentId: 'world',
            node: { id: `crate-${index}`, components: newNode.components },
          },
        ],
      })
      expect(result.ok).toBe(true)
    }

    expect(doc.summary().nodeCount).toBe(initialCount + 10)

    for (let index = 0; index < 10; index += 1) {
      expect(doc.undo()).toBe(true)
      expect(doc.summary().nodeCount).toBe(initialCount + 9 - index)
    }

    expect(doc.canUndo()).toBe(false)
    expect(doc.summary().nodeCount).toBe(initialCount)
    expect(doc.nodeComponents('crate')).toBeDefined()
  })

  it('增量更新保留未涉及节点的对象与组件引用', () => {
    const doc = createDocument()
    const before = doc.store.getState()
    const crateBefore = before.nodesById.crate
    const worldBefore = before.nodesById.world

    doc.apply({
      expectedRevision: 'rev_0',
      commands: [{ op: 'add', parentId: 'world', node: newNode }],
    })

    const afterAdd = doc.store.getState()
    expect(afterAdd.nodesById.crate).toBe(crateBefore)
    expect(afterAdd.nodesById.crate?.components).toBe(crateBefore?.components)
    expect(afterAdd.nodesById.world).toBe(worldBefore)

    doc.apply({
      expectedRevision: doc.revision,
      commands: [
        { op: 'patch', id: 'crate-new', components: { geometry: { properties: { args: [2, 1, 1] } } } },
      ],
    })

    const afterPatch = doc.store.getState()
    expect(afterPatch.nodesById.crate).toBe(crateBefore)
    expect(afterPatch.nodesById.crate?.components).toBe(crateBefore?.components)
  })

  it('刷新后能从 storage 恢复文档', () => {
    const storage = createMemoryStorage()
    const first = createDocument(storage)
    first.apply({
      expectedRevision: 'rev_0',
      commands: [{ op: 'add', parentId: 'world', node: newNode }],
    })

    const second = createDocument(storage)
    expect(second.nodeComponents('crate-new')).toBeUndefined()
    expect(second.restore()).toBe(true)
    expect(second.nodeComponents('crate-new')).toBeDefined()
    expect(second.revision).toBe('rev_1')
  })

  it('旧版快照（无 version 字段）可迁移恢复', () => {
    const storage = createMemoryStorage({
      'test-doc': JSON.stringify({ prefab: createPrefabFixture(), revision: 'rev_3' }),
    })
    const doc = createDocument(storage)
    expect(doc.restore()).toBe(true)
    expect(doc.revision).toBe('rev_3')
    expect(doc.nodeComponents('crate')).toBeDefined()
  })

  it('高于当前版本的快照被拒绝且不覆盖当前文档', () => {
    const storage = createMemoryStorage({
      'test-doc': JSON.stringify({ version: 99, prefab: createPrefabFixture(), revision: 'rev_9' }),
    })
    const doc = createDocument(storage)
    expect(doc.restore()).toBe(false)
    expect(doc.revision).toBe('rev_0')
    expect(doc.nodeComponents('crate')).toBeDefined()
  })

  it('缺少迁移步骤时拒绝旧快照', () => {
    const storage = createMemoryStorage({
      legacy: JSON.stringify({ prefab: createPrefabFixture(), revision: 'rev_2' }),
    })
    const doc = createAiDocument({
      prefab: createPrefabFixture(),
      registry: () => registry,
      storage,
      storageKey: 'legacy',
      migrations: [],
    })
    expect(doc.restore()).toBe(false)
    expect(doc.revision).toBe('rev_0')
  })

  it('损坏的存档不覆盖当前文档', () => {
    const storage = createMemoryStorage({ 'test-doc': '{not json' })
    const doc = createDocument(storage)
    expect(doc.restore()).toBe(false)
    expect(doc.nodeComponents('crate')).toBeDefined()
  })

  it('capability_missing 记录缺口但不改 revision', () => {
    const doc = createDocument()
    const result = doc.apply({
      expectedRevision: 'rev_0',
      commands: [
        { op: 'capability_missing', need: '开门动画', reason: '无骨骼动画能力', fallback: '用补间' },
      ],
    })

    expect(result.ok).toBe(true)
    expect(doc.revision).toBe('rev_0')
    expect(doc.missingCapabilities()).toEqual([
      { need: '开门动画', reason: '无骨骼动画能力', fallback: '用补间' },
    ])
  })

  it('load 换文档时重置 revision 与历史', () => {
    const doc = createDocument()
    doc.apply({
      expectedRevision: 'rev_0',
      commands: [{ op: 'add', parentId: 'world', node: newNode }],
    })

    doc.load(createPrefabFixture())
    expect(doc.revision).toBe('rev_0')
    expect(doc.canUndo()).toBe(false)
    expect(doc.nodeComponents('crate-new')).toBeUndefined()
  })

  it('创建与恢复后都保留 prefabId（SceneHost 用它判断是否需要换文档）', () => {
    const storage = createMemoryStorage()
    const first = createDocument(storage)
    expect(first.prefabId).toBe('test')

    first.apply({
      expectedRevision: 'rev_0',
      commands: [{ op: 'add', parentId: 'world', node: newNode }],
    })

    const second = createDocument(storage)
    expect(second.restore()).toBe(true)
    expect(second.prefabId).toBe('test')
    expect(second.nodeComponents('crate-new')).toBeDefined()
  })

  it('summary 暴露受保护节点与类型索引', () => {
    const doc = createDocument()
    const summary = doc.summary()
    expect(summary.protectedIds).toContain('world')
    expect(summary.rootId).toBe('world')
    const crate = summary.nodes.find((node) => node.id === 'crate')
    expect(crate?.types).toContain('Geometry')
  })
})
