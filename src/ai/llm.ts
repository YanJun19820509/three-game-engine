/**
 * 极简 LLM 客户端：OpenAI 兼容的 /chat/completions，支持 SSE 流式输出。
 *
 * 不绑定具体厂商：endpoint / model / apiKey 由使用者在面板里配置，
 * 也可以从 localStorage 读取（键名见 LLM_CONFIG_KEY）。
 */
export interface LlmMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export interface LlmConfig {
  endpoint: string
  model: string
  apiKey?: string
  temperature?: number
}

export interface LlmRequestOptions {
  signal?: AbortSignal
  onChunk?: (chunk: string) => void
}

export interface LlmClient {
  complete(messages: readonly LlmMessage[], options?: LlmRequestOptions): Promise<string>
}

export const LLM_CONFIG_KEY = 'three-game-engine:llm'

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem?(key: string): void
}

function defaultStorage(): StorageLike | undefined {
  try {
    if (typeof localStorage !== 'undefined') return localStorage
  } catch {
    // 隐私模式
  }
  return undefined
}

export function loadLlmConfig(storage: StorageLike | undefined = defaultStorage()): LlmConfig | null {
  if (!storage) return null
  try {
    const raw = storage.getItem(LLM_CONFIG_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<LlmConfig>
    if (typeof parsed.endpoint !== 'string' || typeof parsed.model !== 'string') return null
    return {
      endpoint: parsed.endpoint,
      model: parsed.model,
      ...(parsed.apiKey ? { apiKey: parsed.apiKey } : null),
      ...(typeof parsed.temperature === 'number' ? { temperature: parsed.temperature } : null),
    }
  } catch {
    return null
  }
}

/**
 * 写入模型配置。
 * 注意：apiKey 会以明文存进 localStorage，仅适合本地开发；面板上已提示该风险。
 */
export function saveLlmConfig(
  config: LlmConfig,
  storage: StorageLike | undefined = defaultStorage(),
): void {
  storage?.setItem(LLM_CONFIG_KEY, JSON.stringify(config))
}

export function clearLlmConfig(storage: StorageLike | undefined = defaultStorage()): void {
  storage?.removeItem?.(LLM_CONFIG_KEY)
}

/** 解析一行 SSE，返回增量文本；非 data 行、[DONE]、空增量返回 null。 */
export function parseSseLine(line: string): string | null {
  const trimmed = line.trim()
  if (!trimmed.startsWith('data:')) return null
  const payload = trimmed.slice('data:'.length).trim()
  if (!payload || payload === '[DONE]') return null
  try {
    const parsed = JSON.parse(payload) as {
      choices?: Array<{ delta?: { content?: string }; message?: { content?: string } }>
    }
    const choice = parsed.choices?.[0]
    return choice?.delta?.content ?? choice?.message?.content ?? null
  } catch {
    return null
  }
}

export function createLlmClient(
  config: LlmConfig,
  fetchImpl: FetchLike = (input, init) => fetch(input, init),
): LlmClient {
  return {
    async complete(messages, options = {}) {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' }
      if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`

      const response = await fetchImpl(config.endpoint, {
        method: 'POST',
        headers,
        signal: options.signal,
        body: JSON.stringify({
          model: config.model,
          messages,
          stream: true,
          ...(config.temperature !== undefined ? { temperature: config.temperature } : null),
        }),
      })

      if (!response.ok) {
        const detail = await response.text().catch(() => '')
        throw new Error(`模型请求失败：HTTP ${response.status} ${detail.slice(0, 200)}`)
      }

      // 不支持流式时退化为一次性响应
      if (!response.body) {
        const json = (await response.json()) as {
          choices?: Array<{ message?: { content?: string } }>
        }
        return json.choices?.[0]?.message?.content ?? ''
      }

      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      let text = ''

      const consume = (line: string) => {
        const delta = parseSseLine(line)
        if (delta === null) return
        text += delta
        options.onChunk?.(delta)
      }

      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split('\n')
        buffer = lines.pop() ?? ''
        for (const line of lines) consume(line)
      }
      buffer += decoder.decode()
      if (buffer.trim()) consume(buffer)

      return text
    },
  }
}
