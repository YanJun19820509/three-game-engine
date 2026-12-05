/**
 * 对话编排：用户需求 → 提示词 → 模型输出 → 校验 → 应用到活动文档。
 *
 * 校验不过时不落地，并把错误码回填给模型重试（默认 2 次）。
 */
import { getComponents } from 'react-three-game/core'
import { collectCapabilities, type Capability } from './capabilities'
import type { AiDocument, MissingCapability } from './document'
import type { LlmClient, LlmMessage } from './llm'
import { buildRepairMessage, buildSystemPrompt } from './prompt'
import { parseCommandBatch, type ValidationIssue } from './validate'

export interface ChatTurn {
  role: 'user' | 'assistant'
  content: string
  /** 该轮是否为自动回填的校验错误 */
  repair?: boolean
}

export interface ChatReply {
  ok: boolean
  /** 模型最后一次原始输出 */
  reply: string
  issues: ValidationIssue[]
  revision: string
  createdIds: string[]
  missing: MissingCapability[]
  attempts: number
}

export interface ChatSessionOptions {
  document: AiDocument
  llm: LlmClient
  /** 默认读取全局组件注册表 */
  capabilities?: () => readonly Capability[]
  maxRetries?: number
  onChunk?: (chunk: string) => void
  extraInstructions?: string
}

export interface ChatSession {
  readonly turns: readonly ChatTurn[]
  send(text: string): Promise<ChatReply>
  reset(): void
}

export function createChatSession(options: ChatSessionOptions): ChatSession {
  const maxRetries = options.maxRetries ?? 2
  const turns: ChatTurn[] = []
  const readCapabilities =
    options.capabilities ?? (() => collectCapabilities(getComponents()))

  const send = async (text: string): Promise<ChatReply> => {
    turns.push({ role: 'user', content: text })

    let lastReply = ''
    let issues: ValidationIssue[] = []

    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      const system = buildSystemPrompt({
        query: text,
        summary: options.document.summary(),
        capabilities: readCapabilities(),
      })
      const messages: LlmMessage[] = [
        { role: 'system', content: system },
        ...turns.map((turn) => ({ role: turn.role, content: turn.content })),
        ...(options.extraInstructions
          ? [{ role: 'system' as const, content: options.extraInstructions }]
          : []),
      ]

      lastReply = await options.llm.complete(messages, { onChunk: options.onChunk })
      turns.push({ role: 'assistant', content: lastReply })

      const parsed = parseCommandBatch(lastReply)
      if (!parsed.ok) {
        issues = parsed.issues
        turns.push({ role: 'user', content: buildRepairMessage(issues), repair: true })
        continue
      }

      const outcome = options.document.apply(parsed.batch)
      if (outcome.ok) {
        return {
          ok: true,
          reply: lastReply,
          issues: [],
          revision: outcome.revision,
          createdIds: outcome.createdIds,
          missing: outcome.missing,
          attempts: attempt + 1,
        }
      }

      issues = outcome.issues
      turns.push({ role: 'user', content: buildRepairMessage(issues), repair: true })
    }

    return {
      ok: false,
      reply: lastReply,
      issues,
      revision: options.document.revision,
      createdIds: [],
      missing: [],
      attempts: maxRetries + 1,
    }
  }

  return {
    get turns() {
      return turns
    },
    send,
    reset() {
      turns.length = 0
    },
  }
}
