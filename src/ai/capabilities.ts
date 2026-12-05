/**
 * 组件能力清单：把组件注册表压成可注入模型的描述，并按需求裁剪。
 *
 * 规则文档（docs/ai/runtime-data-rules.md）第 6 节由 scripts/build-rules.mjs
 * 用同一份逻辑生成，保证「文档 / 提示词 / 校验」三者一致。
 */

export interface CapabilityProperty {
  name: string
  type: string
  /** 默认值；函数型默认值记为 null，并用 dynamic 标记 */
  default: unknown
  dynamic: boolean
  min?: number
  max?: number
  options?: string[]
  description?: string
}

export interface Capability {
  name: string
  slot?: string
  description?: string
  properties: CapabilityProperty[]
}

export interface PropertyOverride {
  type?: string
  min?: number
  max?: number
  description?: string
}

/** 键为 `${组件名}.${属性名}`；用于补齐第三方组件未声明的类型 */
export type PropertyOverrides = Record<string, PropertyOverride>

interface PropertyDefinitionLike {
  type?: string
  default?: unknown
  min?: number
  max?: number
  options?: readonly { value: string }[]
  description?: string
}

export interface RegistryLike {
  [name: string]: {
    name: string
    slot?: string
    description?: string
    properties?: Record<string, PropertyDefinitionLike>
  }
}

/** 每个虚拟节点都常用到的组件，裁剪时始终保留 */
export const CORE_COMPONENTS = ['Transform', 'Mesh', 'Geometry', 'Material'] as const

function inferType(definition: PropertyDefinitionLike): string {
  if (definition.type) return definition.type
  const fallback = definition.default
  if (typeof fallback === 'function') return 'dynamic'
  if (typeof fallback === 'number') return 'number'
  if (typeof fallback === 'boolean') return 'boolean'
  if (typeof fallback === 'string') return 'string'
  if (Array.isArray(fallback)) {
    const allNumbers = fallback.every((item) => typeof item === 'number')
    if (allNumbers && fallback.length === 2) return 'vector2'
    if (allNumbers && fallback.length === 3) return 'vector3'
    return 'array'
  }
  if (fallback && typeof fallback === 'object') return 'object'
  return 'unknown'
}

/** 读取注册表，输出按组件名排序的能力清单（纯数据，可 JSON 序列化）。 */
export function collectCapabilities(
  registry: RegistryLike,
  overrides: PropertyOverrides = {},
): Capability[] {
  return Object.values(registry)
    .map((component) => ({
      name: component.name,
      ...(component.slot ? { slot: component.slot } : null),
      ...(component.description ? { description: component.description } : null),
      properties: Object.entries(component.properties ?? {}).map(([name, definition]) => {
        const override = overrides[`${component.name}.${name}`]
        return {
          name,
          type: override?.type ?? inferType(definition),
          default: typeof definition.default === 'function' ? null : (definition.default ?? null),
          dynamic: typeof definition.default === 'function',
          ...(override?.min ?? definition.min) !== undefined
            ? { min: override?.min ?? definition.min }
            : null,
          ...(override?.max ?? definition.max) !== undefined
            ? { max: override?.max ?? definition.max }
            : null,
          ...(definition.options ? { options: definition.options.map((option) => option.value) } : null),
          ...(override?.description ?? definition.description)
            ? { description: override?.description ?? definition.description }
            : null,
        }
      }),
    }))
    .sort((left, right) => left.name.localeCompare(right.name))
}

/** 中文需求词 → 组件名的简单映射，用于裁剪能力清单。 */
const ALIASES: Record<string, string[]> = {
  角色: ['CharacterController', 'AnimatedModel'],
  玩家: ['CharacterController'],
  移动: ['CharacterController', 'Transform', 'MovingPlatform'],
  跑: ['CharacterController'],
  跳: ['CharacterController'],
  地面: ['CrashcatPhysics', 'Geometry'],
  墙: ['Geometry', 'CrashcatPhysics'],
  箱子: ['Geometry', 'Mesh', 'CrashcatPhysics'],
  平台: ['MovingPlatform', 'CrashcatPhysics'],
  物理: ['CrashcatPhysics', 'PhysicsMaterial'],
  摩擦: ['PhysicsMaterial', 'CrashcatPhysics'],
  光: ['DirectionalLight', 'PointLight', 'SpotLight', 'AmbientLight', 'HemisphereLight'],
  灯: ['PointLight', 'SpotLight', 'DirectionalLight'],
  阴影: ['DirectionalLight', 'Mesh'],
  粒子: ['ParticleEmitter'],
  火: ['ParticleEmitter'],
  烟: ['ParticleEmitter'],
  拖尾: ['ParticleEmitter'],
  声音: ['Sound'],
  音效: ['Sound'],
  音乐: ['Sound'],
  门: ['Interactable', 'MovingPlatform'],
  拾取: ['Interactable'],
  交互: ['Interactable'],
  触发: ['TriggerVolume'],
  检查点: ['TriggerVolume'],
  区域: ['TriggerVolume'],
  骨骼: ['BoneAttachment', 'BoneLookAt', 'TwoBoneIK', 'FootIK'],
  挂点: ['BoneAttachment'],
  注视: ['BoneLookAt'],
  动画: ['AnimationStateMachine', 'AnimatedModel'],
  布娃娃: ['RagdollController'],
  相机: ['Camera', 'CameraFollow'],
  镜头: ['Camera', 'CameraFollow'],
  材质: ['Material', 'PhysicsMaterial'],
  颜色: ['Material'],
  文字: ['Text'],
  模型: ['Model', 'AnimatedModel'],
  贴图: ['Material', 'Sprite'],
  旋转: ['Spin', 'Transform'],
}

function tokenize(query: string): string[] {
  const tokens = query
    .toLowerCase()
    .split(/[^a-z0-9\u4e00-\u9fa5]+/)
    .filter((token) => token.length >= 2)
  return [...new Set(tokens)]
}

function scoreCapability(capability: Capability, query: string, tokens: string[]): number {
  const haystack = [
    capability.name.toLowerCase(),
    capability.description?.toLowerCase() ?? '',
    ...capability.properties.map((property) => property.name.toLowerCase()),
  ].join(' ')

  let score = 0
  for (const token of tokens) {
    if (haystack.includes(token)) score += 1
  }
  for (const [word, components] of Object.entries(ALIASES)) {
    if (!query.includes(word)) continue
    if (components.includes(capability.name)) score += 3
  }
  return score
}

export interface SelectionOptions {
  limit?: number
  alwaysInclude?: readonly string[]
}

/**
 * 按需求文本挑选能力。始终保留 CORE_COMPONENTS 与命中别名的高分组件，
 * 其余按分数补足到 limit，避免提示词被全量清单撑爆。
 */
export function selectCapabilities(
  capabilities: readonly Capability[],
  query: string,
  options: SelectionOptions = {},
): Capability[] {
  const limit = options.limit ?? 8
  const alwaysInclude = options.alwaysInclude ?? CORE_COMPONENTS
  const tokens = tokenize(query)
  const byName = new Map(capabilities.map((capability) => [capability.name, capability]))
  const selected = new Map<string, Capability>()

  for (const name of alwaysInclude) {
    const capability = byName.get(name)
    if (capability) selected.set(name, capability)
  }

  const scored = capabilities
    .map((capability) => ({ capability, score: scoreCapability(capability, query, tokens) }))
    .filter((entry) => entry.score > 0)
    .sort((left, right) => right.score - left.score)

  for (const entry of scored) {
    if (selected.size >= limit) break
    selected.set(entry.capability.name, entry.capability)
  }

  return [...selected.values()]
}

/** 把裁剪后的能力清单压成提示词片段（比 Markdown 表格更省 token）。 */
export function formatCapabilities(capabilities: readonly Capability[]): string {
  return capabilities
    .map((capability) => {
      const properties = capability.properties
        .map((property) => {
          const parts = [`${property.name}:${property.type}`]
          if (property.dynamic) parts.push('动态')
          else if (property.default !== null && property.default !== undefined) {
            parts.push(`=${JSON.stringify(property.default)}`)
          }
          if (property.min !== undefined || property.max !== undefined) {
            parts.push(`[${property.min ?? ''},${property.max ?? ''}]`)
          }
          if (property.options?.length) parts.push(`{${property.options.join('|')}}`)
          return parts.join('')
        })
        .join('; ')
      const head = capability.slot ? `${capability.name}(slot=${capability.slot})` : capability.name
      const description = capability.description ? ` — ${capability.description}` : ''
      return `- ${head}${description}\n  ${properties || '（无属性）'}`
    })
    .join('\n')
}
