// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import type { Prefab } from 'react-three-game/core'
import { createChatSession } from './chat'
import { createAiDocument, createMemoryStorage } from './document'
import type { LlmClient, LlmMessage } from './llm'
import type { ComponentRegistryLike } from './validate'

const registry: ComponentRegistryLike = {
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
}

const prefab: Prefab = {
  id: 'test',
  materials: { stone: { color: '#888888' } },
  root: { id: 'world', children: [] },
}

function createDoc() {
  return createAiDocument({
    prefab,
    registry: () => registry,
    storage: createMemoryStorage(),
    storageKey: 'chat-test',
  })
}

function scriptedLlm(replies: string[]): { client: LlmClient; calls: LlmMessage[][] } {
  const calls: LlmMessage[][] = []
  return {
    calls,
    client: {
      async complete(messages) {
        calls.push([...messages])
        return replies[Math.min(calls.length - 1, replies.length - 1)] ?? ''
      },
    },
  }
}

const validBatch = JSON.stringify({
  expectedRevision: 'rev_0',
  commands: [
    {
      op: 'add',
      parentId: 'world',
      node: {
        id: 'crate-ai',
        components: {
          transform: { type: 'Transform', properties: { position: [1, 1, 1] } },
          material: { type: 'Material', properties: { materialId: 'stone' } },
        },
      },
    },
  ],
})

const invalidBatch = JSON.stringify({
  expectedRevision: 'rev_0',
  commands: [
    {
      op: 'add',
      parentId: 'world',
      node: { id: 'turret', components: { gun: { type: 'Turret', properties: {} } } },
    },
  ],
})

describe('createChatSession', () => {
  it('校验失败后自动回填错误并重试成功', async () => {
    const doc = createDoc()
    const { client, calls } = scriptedLlm([invalidBatch, validBatch])
    const session = createChatSession({ document: doc, llm: client, capabilities: () => [] })

    const reply = await session.send('加一个箱子')

    expect(reply.ok).toBe(true)
    expect(reply.attempts).toBe(2)
    expect(doc.nodeComponents('crate-ai')).toBeDefined()
    // 第二次请求里应包含回填的校验错误
    expect(calls[1]?.some((message) => message.content.includes('E001'))).toBe(true)
    expect(session.turns.some((turn) => turn.repair)).toBe(true)
  })

  it('重试耗尽后返回错误且文档不变', async () => {
    const doc = createDoc()
    const { client, calls } = scriptedLlm([invalidBatch])
    const session = createChatSession({
      document: doc,
      llm: client,
      capabilities: () => [],
      maxRetries: 1,
    })

    const reply = await session.send('加一个炮塔')

    expect(reply.ok).toBe(false)
    expect(reply.attempts).toBe(2)
    expect(calls).toHaveLength(2)
    expect(doc.nodeComponents('turret')).toBeUndefined()
    expect(reply.issues[0]?.code).toBe('E001')
  })

  it('模型输出非 JSON 时按解析错误重试', async () => {
    const doc = createDoc()
    const { client } = scriptedLlm(['抱歉，我不能这么做', validBatch])
    const session = createChatSession({ document: doc, llm: client, capabilities: () => [] })

    const reply = await session.send('加一个箱子')

    expect(reply.ok).toBe(true)
    expect(reply.attempts).toBe(2)
  })

  it('reset 清空对话上下文', async () => {
    const doc = createDoc()
    const { client } = scriptedLlm([validBatch])
    const session = createChatSession({ document: doc, llm: client, capabilities: () => [] })

    await session.send('加一个箱子')
    expect(session.turns.length).toBeGreaterThan(0)
    session.reset()
    expect(session.turns).toHaveLength(0)
  })
})
