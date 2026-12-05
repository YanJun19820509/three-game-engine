/**
 * 运行时 AI 命令的解析与校验。
 *
 * 对应的契约文档：docs/ai/runtime-data-rules.md
 * 校验器只做「结构与取值」校验，不落盘、不改文档；调用方拿到 ok 后再应用。
 */

export type ValidationCode =
  | 'E001'
  | 'E002'
  | 'E003'
  | 'E004'
  | 'E005'
  | 'E006'
  | 'E007'
  | 'E008'
  | 'E009'
  | 'E010'
  | 'E011'
  | 'E012'

/** 错误码 → 修复提示。可直接回填给模型做自动重试。 */
export const VALIDATION_HINTS: Record<ValidationCode, string> = {
  E001: '组件类型未注册：从能力清单里选一个已注册的 type',
  E002: '属性键不在组件清单中：删除该键，或改用清单里的键',
  E003: '属性值类型/范围不符：按规则文档第 5 节的类型表修正',
  E004: 'id 重复或格式非法：换一个唯一且符合 ^[a-z][a-z0-9_-]{2,63}$ 的 id',
  E005: 'parentId 不存在：先 add 父节点，或改用场景摘要里的现有 id',
  E006: '目标节点不存在：引用本批次已创建的 id 或场景摘要里的 id',
  E007: '槽位冲突：同一节点同槽位只能有一个组件（如 Transform）',
  E008: '改动了受保护节点：撤回对 protectedIds 的改动',
  E009: 'expectedRevision 与当前文档不符：重新读取场景摘要后重试',
  E010: '批次超限：拆成多批，每批 ≤ 30 条命令、≤ 50 个新增节点',
  E011: '输出不是合法批次：只输出一个 JSON 对象，含 expectedRevision 与 commands',
  E012: '命令结构非法：按规则文档第 4 节的命令表补全字段',
}

export interface ValidationIssue {
  code: ValidationCode
  /** 出错位置，形如 commands[2].node.components.geometry.properties.args */
  path: string
  message: string
}

export interface PropertyOptionLike {
  value: string
  label?: string
}

/** 与 react-three-game 的 ComponentPropertyDefinition 结构兼容的最小描述。 */
export interface PropertyDefinitionLike {
  type?: string
  default?: unknown
  min?: number
  max?: number
  options?: readonly PropertyOptionLike[]
  description?: string
}

export interface ComponentDefinitionLike {
  name: string
  slot?: string
  description?: string
  properties: Record<string, PropertyDefinitionLike>
}

export type ComponentRegistryLike = Record<string, ComponentDefinitionLike>

export interface AiComponentData {
  type: string
  properties?: Record<string, unknown>
}

export interface AiGameObject {
  id: string
  name?: string
  hidden?: boolean
  disabled?: boolean
  components?: Record<string, AiComponentData>
  children?: AiGameObject[]
}

export type AiCommand =
  | { op: 'add'; parentId: string; node: AiGameObject }
  | {
      op: 'patch'
      id: string
      components: Record<string, { properties?: Record<string, unknown> }>
    }
  | { op: 'replaceComponent'; id: string; key: string; component: AiComponentData | null }
  | { op: 'remove'; id: string }
  | { op: 'move'; id: string; parentId: string }
  | {
      op: 'transform'
      id: string
      position?: [number, number, number]
      rotation?: [number, number, number]
      scale?: [number, number, number]
    }
  | { op: 'material'; id: string; material: { id: string; [key: string]: unknown } }
  | { op: 'capability_missing'; need: string; reason?: string; fallback?: string }

export interface CommandBatch {
  expectedRevision: string
  commands: AiCommand[]
}

export interface ValidationContext {
  /** 当前文档版本；与批次的 expectedRevision 必须一致 */
  revision: string
  /** 组件注册表快照，通常传 getComponents() */
  registry: ComponentRegistryLike
  /** 已存在节点：id → 父 id（根节点为 null） */
  nodes: ReadonlyMap<string, string | null>
  /** 不允许删除/改结构的节点 */
  protectedIds?: readonly string[]
  /** 读取节点当前组件，用于 patch / replaceComponent 的槽位与属性校验 */
  nodeComponents?: (
    id: string,
  ) => Record<string, AiComponentData> | undefined
  limits?: {
    maxCommands?: number
    maxNewNodes?: number
  }
}

export interface ValidationResult {
  ok: boolean
  issues: ValidationIssue[]
  commandCount: number
  /** 本批次新增的节点 id */
  createdIds: string[]
}

export type ParseResult =
  | { ok: true; batch: CommandBatch }
  | { ok: false; issues: ValidationIssue[] }

const ID_PATTERN = /^[a-z][a-z0-9_-]{2,63}$/
const HEX_COLOR = /^#[0-9a-f]{6}$/
const DEFAULT_MAX_COMMANDS = 30
const DEFAULT_MAX_NEW_NODES = 50

type Rec = Record<string, unknown>

function isRecord(value: unknown): value is Rec {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function isVec(value: unknown, size: number): value is number[] {
  return Array.isArray(value) && value.length === size && value.every(isFiniteNumber)
}

function inferType(definition: PropertyDefinitionLike): string | undefined {
  if (definition.type) return definition.type
  const fallback = definition.default
  if (typeof fallback === 'function') return undefined
  if (typeof fallback === 'number') return 'number'
  if (typeof fallback === 'boolean') return 'boolean'
  if (typeof fallback === 'string') return 'string'
  if (Array.isArray(fallback)) {
    if (fallback.length === 2 && fallback.every(isFiniteNumber)) return 'vector2'
    if (fallback.length === 3 && fallback.every(isFiniteNumber)) return 'vector3'
    return 'array'
  }
  if (isRecord(fallback)) return 'object'
  return undefined
}

/** 剥掉模型可能多写的 Markdown 围栏，再按 JSON 解析。 */
export function parseCommandBatch(text: string): ParseResult {
  const trimmed = text
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```$/i, '')
    .trim()

  let raw: unknown
  try {
    raw = JSON.parse(trimmed)
  } catch (error) {
    return {
      ok: false,
      issues: [
        {
          code: 'E011',
          path: '$',
          message: `JSON 解析失败：${(error as Error).message}`,
        },
      ],
    }
  }

  if (!isRecord(raw)) {
    return { ok: false, issues: [{ code: 'E011', path: '$', message: '顶层必须是 JSON 对象' }] }
  }

  const issues: ValidationIssue[] = []
  if (typeof raw.expectedRevision !== 'string' || raw.expectedRevision.length === 0) {
    issues.push({
      code: 'E011',
      path: '$.expectedRevision',
      message: '缺少字符串字段 expectedRevision（取场景摘要里的 revision）',
    })
  }
  if (!Array.isArray(raw.commands)) {
    issues.push({
      code: 'E011',
      path: '$.commands',
      message: '缺少数组字段 commands',
    })
  }
  if (issues.length > 0) return { ok: false, issues }

  return {
    ok: true,
    batch: {
      expectedRevision: raw.expectedRevision as string,
      commands: raw.commands as AiCommand[],
    },
  }
}

/**
 * 校验一个命令批次。不修改入参，不产生副作用。
 * 只要有任何 issue，调用方就不应该应用该批次。
 */
export function validateCommandBatch(
  input: unknown,
  context: ValidationContext,
): ValidationResult {
  const issues: ValidationIssue[] = []
  const createdIds: string[] = []
  const knownIds = new Map<string, string | null>(context.nodes)
  const protectedIds = new Set(context.protectedIds ?? [])
  const maxCommands = context.limits?.maxCommands ?? DEFAULT_MAX_COMMANDS
  const maxNewNodes = context.limits?.maxNewNodes ?? DEFAULT_MAX_NEW_NODES

  const report = (code: ValidationCode, path: string, message: string) => {
    issues.push({ code, path, message })
  }

  if (!isRecord(input)) {
    report('E011', '$', '批次必须是 JSON 对象')
    return { ok: false, issues, commandCount: 0, createdIds }
  }

  if (typeof input.expectedRevision !== 'string') {
    report('E011', '$.expectedRevision', '缺少字符串字段 expectedRevision')
  } else if (input.expectedRevision !== context.revision) {
    report(
      'E009',
      '$.expectedRevision',
      `版本不匹配：期望 ${context.revision}，收到 ${input.expectedRevision}`,
    )
  }

  const rawCommands = input.commands
  if (!Array.isArray(rawCommands)) {
    report('E011', '$.commands', 'commands 必须是数组')
    return { ok: false, issues, commandCount: 0, createdIds }
  }

  if (rawCommands.length > maxCommands) {
    report('E010', '$.commands', `命令数 ${rawCommands.length} 超过上限 ${maxCommands}`)
  }

  // 新增节点计数用于 E010；子节点在递归里累计
  let newNodeCount = 0

  const checkNoCycle = (id: string, parentId: string): boolean => {
    let cursor: string | null | undefined = parentId
    let guard = 0
    while (cursor && guard < 1024) {
      if (cursor === id) return false
      cursor = knownIds.get(cursor)
      guard += 1
    }
    return true
  }

  const validateRefs = (properties: Record<string, unknown>, path: string) => {
    for (const [name, value] of Object.entries(properties)) {
      if (!/NodeId$|^parentId$/.test(name)) continue
      if (typeof value !== 'string' || value.length === 0) continue
      if (!knownIds.has(value)) {
        report('E006', `${path}.${name}`, `引用不存在的节点 ${value}`)
      }
    }
  }

  const validateProperties = (
    definition: ComponentDefinitionLike,
    properties: Record<string, unknown>,
    path: string,
    options: { numericOnly?: boolean } = {},
  ) => {
    for (const [name, value] of Object.entries(properties)) {
      const propertyPath = `${path}.${name}`
      const propertyDefinition = definition.properties[name]
      if (!propertyDefinition) {
        report('E002', propertyPath, `组件 ${definition.name} 没有属性 ${name}`)
        continue
      }
      const type = inferType(propertyDefinition)
      if (options.numericOnly && type !== 'number') {
        report('E008', propertyPath, `受保护节点只允许修改数值属性，${name} 是 ${type ?? '未知类型'}`)
        continue
      }
      checkProperty(type, propertyDefinition, value, propertyPath, report)
    }
    validateRefs(properties, path)
  }

  const validateComponents = (
    components: Record<string, unknown>,
    path: string,
  ): Record<string, { type: string; slot?: string }> => {
    const slotOwners = new Map<string, string[]>()
    const typed: Record<string, { type: string; slot?: string }> = {}

    for (const [key, rawComponent] of Object.entries(components)) {
      const componentPath = `${path}.${key}`
      if (!isRecord(rawComponent)) {
        report('E012', componentPath, '组件必须是对象')
        continue
      }
      if (typeof rawComponent.type !== 'string' || rawComponent.type.length === 0) {
        report('E012', `${componentPath}.type`, '组件缺少字符串字段 type')
        continue
      }
      const definition = context.registry[rawComponent.type]
      if (!definition) {
        report('E001', `${componentPath}.type`, `未注册的组件类型 ${rawComponent.type}`)
        continue
      }
      typed[key] = { type: rawComponent.type, slot: definition.slot }
      if (definition.slot) {
        const owners = slotOwners.get(definition.slot) ?? []
        owners.push(key)
        slotOwners.set(definition.slot, owners)
      }
      const rawProperties = rawComponent.properties
      if (rawProperties !== undefined && !isRecord(rawProperties)) {
        report('E012', `${componentPath}.properties`, 'properties 必须是对象')
        continue
      }
      validateProperties(definition, (rawProperties as Record<string, unknown>) ?? {}, `${componentPath}.properties`)
    }

    for (const [slot, keys] of slotOwners) {
      if (keys.length > 1) {
        report('E007', path, `槽位 ${slot} 被多个组件占用：${keys.join(', ')}`)
      }
    }
    return typed
  }

  const validateNode = (node: unknown, path: string, parentId: string | undefined) => {
    if (!isRecord(node)) {
      report('E012', path, 'node 必须是对象')
      return
    }

    newNodeCount += 1
    if (newNodeCount > maxNewNodes) {
      report('E010', path, `新增节点数超过上限 ${maxNewNodes}`)
    }

    const nodeId = node.id
    if (typeof nodeId !== 'string') {
      report('E012', `${path}.id`, '节点缺少字符串字段 id')
    } else if (!ID_PATTERN.test(nodeId)) {
      report('E004', `${path}.id`, `id ${nodeId} 不符合命名规则 ^[a-z][a-z0-9_-]{2,63}$`)
    } else if (knownIds.has(nodeId)) {
      report('E004', `${path}.id`, `id ${nodeId} 已存在`)
    } else {
      knownIds.set(nodeId, parentId ?? null)
      createdIds.push(nodeId)
    }

    if (node.hidden !== undefined && typeof node.hidden !== 'boolean') {
      report('E003', `${path}.hidden`, 'hidden 必须是布尔值')
    }
    if (node.disabled !== undefined && typeof node.disabled !== 'boolean') {
      report('E003', `${path}.disabled`, 'disabled 必须是布尔值')
    }

    const components = node.components
    if (components !== undefined && !isRecord(components)) {
      report('E012', `${path}.components`, 'components 必须是对象')
    } else if (components) {
      validateComponents(components as Record<string, unknown>, `${path}.components`)
    }

    if (node.children !== undefined) {
      if (!Array.isArray(node.children)) {
        report('E012', `${path}.children`, 'children 必须是数组')
        return
      }
      const childParent = typeof nodeId === 'string' ? nodeId : parentId
      node.children.forEach((child, index) => {
        validateNode(child, `${path}.children[${index}]`, childParent)
      })
    }
  }

  rawCommands.forEach((rawCommand, index) => {
    const path = `commands[${index}]`
    if (!isRecord(rawCommand)) {
      report('E012', path, '命令必须是对象')
      return
    }
    const op = rawCommand.op

    switch (op) {
      case 'add': {
        if (typeof rawCommand.parentId !== 'string') {
          report('E012', `${path}.parentId`, 'add 缺少字符串字段 parentId')
        } else if (!knownIds.has(rawCommand.parentId)) {
          report('E005', `${path}.parentId`, `父节点 ${rawCommand.parentId} 不存在`)
        }
        validateNode(
          rawCommand.node,
          `${path}.node`,
          typeof rawCommand.parentId === 'string' ? rawCommand.parentId : undefined,
        )
        return
      }

      case 'patch': {
        const id = rawCommand.id
        if (typeof id !== 'string') {
          report('E012', `${path}.id`, 'patch 缺少字符串字段 id')
          return
        }
        if (!knownIds.has(id)) {
          report('E006', `${path}.id`, `节点 ${id} 不存在`)
          return
        }
        const components = rawCommand.components
        if (!isRecord(components)) {
          report('E012', `${path}.components`, 'patch 的 components 必须是对象')
          return
        }
        for (const [key, rawPatch] of Object.entries(components)) {
          const patchPath = `${path}.components.${key}`
          if (!isRecord(rawPatch)) {
            report('E012', patchPath, 'patch 条目必须是对象')
            continue
          }
          if ('type' in rawPatch) {
            report('E012', patchPath, 'patch 只能改属性；替换组件请用 replaceComponent')
          }
          const rawProperties = rawPatch.properties
          if (rawProperties !== undefined && !isRecord(rawProperties)) {
            report('E012', `${patchPath}.properties`, 'properties 必须是对象')
            continue
          }
          const existing = context.nodeComponents?.(id)
          if (!context.nodeComponents) continue
          const target = existing?.[key]
          if (!target) {
            report('E002', patchPath, `节点 ${id} 上没有组件 ${key}`)
            continue
          }
          const definition = context.registry[target.type]
          if (!definition) {
            report('E001', `${patchPath}.type`, `未注册的组件类型 ${target.type}`)
            continue
          }
          validateProperties(
            definition,
            (rawProperties as Record<string, unknown>) ?? {},
            `${patchPath}.properties`,
            { numericOnly: protectedIds.has(id) },
          )
        }
        return
      }

      case 'replaceComponent': {
        const id = rawCommand.id
        if (typeof id !== 'string') {
          report('E012', `${path}.id`, 'replaceComponent 缺少字符串字段 id')
          return
        }
        if (!knownIds.has(id)) {
          report('E006', `${path}.id`, `节点 ${id} 不存在`)
          return
        }
        if (protectedIds.has(id)) {
          report('E008', `${path}.id`, `节点 ${id} 受保护，不能替换组件`)
          return
        }
        if (typeof rawCommand.key !== 'string' || rawCommand.key.length === 0) {
          report('E012', `${path}.key`, 'replaceComponent 缺少非空 key')
          return
        }
        const component = rawCommand.component
        if (component === null) return
        if (!isRecord(component)) {
          report('E012', `${path}.component`, 'component 必须是对象或 null')
          return
        }
        const typed = validateComponents(
          { [rawCommand.key]: component },
          `${path}.component`,
        )
        const nextSlot = typed[rawCommand.key]?.slot
        const existing = context.nodeComponents?.(id)
        if (nextSlot && existing) {
          const conflicts = Object.entries(existing)
            .filter(([key, value]) => key !== rawCommand.key && context.registry[value.type]?.slot === nextSlot)
            .map(([key]) => key)
          if (conflicts.length > 0) {
            report('E007', `${path}.component`, `槽位 ${nextSlot} 与已有组件冲突：${conflicts.join(', ')}`)
          }
        }
        return
      }

      case 'remove': {
        const id = rawCommand.id
        if (typeof id !== 'string') {
          report('E012', `${path}.id`, 'remove 缺少字符串字段 id')
          return
        }
        if (!knownIds.has(id)) {
          report('E006', `${path}.id`, `节点 ${id} 不存在`)
          return
        }
        if (protectedIds.has(id)) {
          report('E008', `${path}.id`, `节点 ${id} 受保护，不能删除`)
          return
        }
        if (knownIds.get(id) === null) {
          report('E012', `${path}.id`, '不能删除根节点')
          return
        }
        // 级联移除子树
        const pending = [id]
        while (pending.length > 0) {
          const current = pending.pop() as string
          knownIds.delete(current)
          for (const [childId, parent] of knownIds) {
            if (parent === current) pending.push(childId)
          }
        }
        return
      }

      case 'move': {
        const id = rawCommand.id
        const parentId = rawCommand.parentId
        if (typeof id !== 'string') {
          report('E012', `${path}.id`, 'move 缺少字符串字段 id')
          return
        }
        if (typeof parentId !== 'string') {
          report('E012', `${path}.parentId`, 'move 缺少字符串字段 parentId')
          return
        }
        if (!knownIds.has(id)) {
          report('E006', `${path}.id`, `节点 ${id} 不存在`)
          return
        }
        if (!knownIds.has(parentId)) {
          report('E005', `${path}.parentId`, `父节点 ${parentId} 不存在`)
          return
        }
        if (protectedIds.has(id)) {
          report('E008', `${path}.id`, `节点 ${id} 受保护，不能移动`)
          return
        }
        if (knownIds.get(id) === null) {
          report('E012', `${path}.id`, '不能移动根节点')
          return
        }
        if (!checkNoCycle(id, parentId)) {
          report('E012', `${path}.parentId`, '不能把节点移动到它自己的子树里')
          return
        }
        knownIds.set(id, parentId)
        return
      }

      case 'transform': {
        const id = rawCommand.id
        if (typeof id !== 'string') {
          report('E012', `${path}.id`, 'transform 缺少字符串字段 id')
          return
        }
        if (!knownIds.has(id)) {
          report('E006', `${path}.id`, `节点 ${id} 不存在`)
          return
        }
        const fields = ['position', 'rotation', 'scale'] as const
        const present = fields.filter((field) => rawCommand[field] !== undefined)
        if (present.length === 0) {
          report('E012', path, 'transform 至少要提供 position / rotation / scale 之一')
        }
        for (const field of present) {
          if (!isVec(rawCommand[field], 3)) {
            report('E003', `${path}.${field}`, `${field} 必须是 3 个有限数字组成的数组`)
          }
        }
        return
      }

      case 'material': {
        const id = rawCommand.id
        if (typeof id !== 'string') {
          report('E012', `${path}.id`, 'material 缺少字符串字段 id')
          return
        }
        if (!knownIds.has(id)) {
          report('E006', `${path}.id`, `节点 ${id} 不存在`)
          return
        }
        const material = rawCommand.material
        if (!isRecord(material)) {
          report('E012', `${path}.material`, 'material 必须是对象')
          return
        }
        if (typeof material.id !== 'string' || material.id.length === 0) {
          report('E012', `${path}.material.id`, 'material 缺少非空字符串 id')
        }
        if (material.color !== undefined && (typeof material.color !== 'string' || !HEX_COLOR.test(material.color))) {
          report('E003', `${path}.material.color`, 'color 必须是 #rrggbb 形式的小写十六进制')
        }
        return
      }

      case 'capability_missing': {
        if (typeof rawCommand.need !== 'string' || rawCommand.need.trim().length === 0) {
          report('E012', `${path}.need`, 'capability_missing 缺少非空字符串 need')
        }
        return
      }

      default:
        report('E012', `${path}.op`, `未知命令 ${String(op)}`)
    }
  })

  return {
    ok: issues.length === 0,
    issues,
    commandCount: rawCommands.length,
    createdIds,
  }
}

type Reporter = (code: ValidationCode, path: string, message: string) => void

function checkProperty(
  type: string | undefined,
  definition: PropertyDefinitionLike,
  value: unknown,
  path: string,
  report: Reporter,
) {
  switch (type) {
    case undefined:
      // 无法从清单推断类型时只做基本可序列化检查
      if (typeof value === 'function' || typeof value === 'symbol') {
        report('E003', path, '属性值必须可 JSON 序列化')
      }
      return

    case 'number': {
      if (!isFiniteNumber(value)) {
        report('E003', path, '必须是有限数字')
        return
      }
      if (definition.min !== undefined && value < definition.min) {
        report('E003', path, `不得小于 ${definition.min}`)
      }
      if (definition.max !== undefined && value > definition.max) {
        report('E003', path, `不得大于 ${definition.max}`)
      }
      return
    }

    case 'boolean':
      if (typeof value !== 'boolean') report('E003', path, '必须是布尔值')
      return

    case 'string':
      if (typeof value !== 'string') report('E003', path, '必须是字符串')
      return

    case 'color':
      if (typeof value !== 'string' || !HEX_COLOR.test(value)) {
        report('E003', path, '必须是 #rrggbb 形式的小写十六进制')
      }
      return

    case 'select': {
      const options = (definition.options ?? []).map((option) => option.value)
      if (typeof value !== 'string' || !options.includes(value)) {
        report('E003', path, `必须是 ${options.join(' / ')} 之一`)
      }
      return
    }

    case 'vector2':
      if (!isVec(value, 2)) report('E003', path, '必须是 [x, y] 形式的两个数字')
      return

    case 'vector3':
      if (!isVec(value, 3)) report('E003', path, '必须是 [x, y, z] 形式的三个数字')
      return

    case 'number[]':
      if (!Array.isArray(value) || !value.every(isFiniteNumber)) {
        report('E003', path, '必须是数字数组')
      }
      return

    case 'string[]':
      if (!Array.isArray(value) || !value.every((item) => typeof item === 'string')) {
        report('E003', path, '必须是字符串数组')
      }
      return

    case 'array':
      if (!Array.isArray(value)) report('E003', path, '必须是数组')
      return

    case 'object':
      if (!isRecord(value)) report('E003', path, '必须是对象')
      return

    default:
      // 未知类型交给注册表演进，不阻塞
      return
  }
}

/** 把校验错误拼成一段可回填给模型的文本。 */
export function formatIssuesForAi(issues: readonly ValidationIssue[]): string {
  return issues
    .map((issue) => `${issue.code} ${issue.path}: ${issue.message}（修复：${VALIDATION_HINTS[issue.code]}）`)
    .join('\n')
}
