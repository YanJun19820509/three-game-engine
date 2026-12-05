/**
 * 提示词组装：规则文档 + 裁剪后的能力清单 + 场景摘要。
 *
 * 规则文档是同一份 `docs/ai/runtime-data-rules.md`，人类与模型看到的内容不会漂移；
 * 能力清单按需求裁剪，避免把 36 个组件全塞进上下文。
 */
import rulesRaw from '../../docs/ai/runtime-data-rules.md?raw'
import {
  collectCapabilities,
  formatCapabilities,
  selectCapabilities,
  type Capability,
  type RegistryLike,
} from './capabilities'
import type { SceneSummary } from './document'
import { formatIssuesForAi, type ValidationIssue } from './validate'

const INJECT_START = '<!-- INJECT:START -->'
const INJECT_END = '<!-- INJECT:END -->'
const GENERATED_START = '<!-- GENERATED:CAPABILITIES:START -->'
const GENERATED_END = '<!-- GENERATED:CAPABILITIES:END -->'

export const RULES_DOCUMENT = rulesRaw

/**
 * 取出规则文档里注入模型的部分，并剔除「全量能力清单」——
 * 能力清单在运行时按需求裁剪后单独拼接。
 */
export function extractInjectableRules(raw: string = rulesRaw): string {
  const start = raw.indexOf(INJECT_START)
  const end = raw.indexOf(INJECT_END)
  if (start === -1 || end === -1 || end < start) {
    throw new Error('规则文档缺少 INJECT 标记，无法组装提示词')
  }
  let section = raw.slice(start + INJECT_START.length, end)
  const generatedStart = section.indexOf(GENERATED_START)
  const generatedEnd = section.indexOf(GENERATED_END)
  if (generatedStart !== -1 && generatedEnd > generatedStart) {
    section =
      section.slice(0, generatedStart) +
      '（本次可用组件见下方「可用组件」一节）\n' +
      section.slice(generatedEnd + GENERATED_END.length)
  }
  return section.trim()
}

/** 把场景摘要压成模型可读的纯文本 */
export function formatSceneSummary(summary: SceneSummary): string {
  const nodes = summary.nodes
    .map((node) => {
      const name = node.name ? ` "${node.name}"` : ''
      const types = node.types.length > 0 ? node.types.join(',') : '无组件'
      return `- ${node.id}${name} | parent=${node.parentId ?? 'null'} | ${types}`
    })
    .join('\n')

  return [
    `revision: ${summary.revision}`,
    `rootId: ${summary.rootId}`,
    `节点数: ${summary.nodeCount}`,
    `protectedIds: ${summary.protectedIds.join(', ') || '（无）'}`,
    `materials: ${summary.materials.join(', ') || '（无）'}`,
    '节点索引:',
    nodes || '（空场景）',
    summary.truncated ? '（节点索引已截断，完整数据请按 id 精确引用）' : '',
  ]
    .filter(Boolean)
    .join('\n')
}

export interface SystemPromptOptions {
  query: string
  summary: SceneSummary
  /** 已收集的能力；不传则调用方需要自行提供 registry */
  capabilities?: readonly Capability[]
  registry?: RegistryLike
  limit?: number
}

export function buildSystemPrompt(options: SystemPromptOptions): string {
  const capabilities =
    options.capabilities ?? collectCapabilities(options.registry ?? ({} as RegistryLike))
  const selected = selectCapabilities(capabilities, options.query, { limit: options.limit ?? 8 })

  return [
    '你是 three-game-engine 的场景数据生成器。只输出一个 JSON 对象，不要解释、不要 Markdown 围栏。',
    '## 规则',
    extractInjectableRules(),
    '## 本次可用组件（只能用这些 type 与属性键）',
    formatCapabilities(selected) || '（无可用组件）',
    '## 当前场景摘要',
    formatSceneSummary(options.summary),
    '## 输出',
    '输出形如 {"expectedRevision":"<上面的 revision>","commands":[...]}。',
  ].join('\n\n')
}

/** 把校验错误作为一条用户消息回填，驱动模型自我修复。 */
export function buildRepairMessage(issues: readonly ValidationIssue[]): string {
  return `上一批命令未通过校验，场景没有发生任何变化。请只输出修正后的完整 JSON 批次。\n${formatIssuesForAi(issues)}`
}
