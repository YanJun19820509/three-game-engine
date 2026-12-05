import { describe, expect, it } from 'vitest'
import {
  clearLlmConfig,
  createLlmClient,
  loadLlmConfig,
  parseSseLine,
  saveLlmConfig,
} from './llm'
import { createMemoryStorage } from './document'

describe('parseSseLine', () => {
  it('解析增量内容', () => {
    expect(
      parseSseLine('data: {"choices":[{"delta":{"content":"你好"}}]}'),
    ).toBe('你好')
  })

  it('忽略 [DONE]、空行与非 data 行', () => {
    expect(parseSseLine('data: [DONE]')).toBeNull()
    expect(parseSseLine('')).toBeNull()
    expect(parseSseLine('event: ping')).toBeNull()
  })

  it('容错非法 JSON', () => {
    expect(parseSseLine('data: {oops}')).toBeNull()
  })
})

describe('LLM 配置', () => {
  it('保存与读取', () => {
    const storage = createMemoryStorage()
    saveLlmConfig({ endpoint: 'https://example.com/v1/chat/completions', model: 'demo' }, storage)
    expect(loadLlmConfig(storage)).toMatchObject({ model: 'demo' })
    clearLlmConfig(storage)
    expect(loadLlmConfig(storage)).toBeNull()
  })

  it('缺字段时视为未配置', () => {
    const storage = createMemoryStorage({ 'three-game-engine:llm': '{"model":"x"}' })
    expect(loadLlmConfig(storage)).toBeNull()
  })
})

function sseResponse(chunks: string[]): Response {
  const encoder = new TextEncoder()
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk))
      controller.close()
    },
  })
  return new Response(body, { status: 200 })
}

describe('createLlmClient', () => {
  it('拼接流式增量并回调', async () => {
    const seen: string[] = []
    const client = createLlmClient(
      { endpoint: 'https://example.com/v1/chat/completions', model: 'demo' },
      async () =>
        sseResponse([
          'data: {"choices":[{"delta":{"content":"{\\"ok\\":"}}]}\n\n',
          'data: {"choices":[{"delta":{"content":"true}"}}]}\n\n',
          'data: [DONE]\n\n',
        ]),
    )

    const text = await client.complete([{ role: 'user', content: 'hi' }], {
      onChunk: (chunk) => seen.push(chunk),
    })

    expect(text).toBe('{"ok":true}')
    expect(seen).toEqual(['{"ok":', 'true}'])
  })

  it('HTTP 失败时抛出可读错误', async () => {
    const client = createLlmClient(
      { endpoint: 'https://example.com/v1/chat/completions', model: 'demo' },
      async () => new Response('boom', { status: 500 }),
    )

    await expect(client.complete([{ role: 'user', content: 'hi' }])).rejects.toThrow(
      /HTTP 500/,
    )
  })
})
