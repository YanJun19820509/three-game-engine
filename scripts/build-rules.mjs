#!/usr/bin/env node
/**
 * 从组件注册表生成 docs/ai/runtime-data-rules.md 的第 6 节（能力清单）。
 *
 * 通过 Vite 的 SSR 加载器执行 TS/TSX 模块（react-three-game 的 dist 使用
 * 无扩展名相对导入，纯 Node 无法解析）。
 *
 * 用法：
 *   node scripts/build-rules.mjs          写入文档
 *   node scripts/build-rules.mjs --check  只校验是否与注册表一致
 */
import { createServer } from 'vite'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'

const DOC_PATH = 'docs/ai/runtime-data-rules.md'
const START = '<!-- GENERATED:CAPABILITIES:START -->'
const END = '<!-- GENERATED:CAPABILITIES:END -->'
const checkOnly = process.argv.includes('--check')

function escapeCell(text) {
  return String(text).replace(/\|/g, '\\|').replace(/\n+/g, ' ').trim()
}

/** 统一换行，避免工作区 CRLF 与生成内容 LF 不一致造成误报 */
function normalizeEol(text) {
  return text.replace(/\r\n/g, '\n')
}

function renderDefault(property) {
  if (property.dynamic) return '（动态）'
  if (property.default === null || property.default === undefined) return '—'
  return `\`${JSON.stringify(property.default)}\``
}

function renderProperty(property) {
  const parts = [`\`${property.name}\` ${property.type} = ${renderDefault(property)}`]
  if (property.min !== undefined || property.max !== undefined) {
    const min = property.min ?? '…'
    const max = property.max ?? '…'
    parts.push(`（${min}–${max}）`)
  }
  if (property.options?.length) {
    parts.push(`（可选：${property.options.join(' / ')}）`)
  }
  if (property.description) {
    parts.push(`：${property.description}`)
  }
  return parts.join(' ')
}

function renderBlock(capabilities) {
  const digest = createHash('sha256')
    .update(JSON.stringify(capabilities))
    .digest('hex')
    .slice(0, 12)

  const untyped = capabilities.reduce(
    (total, capability) =>
      total + capability.properties.filter((property) => property.type === 'unknown').length,
    0,
  )

  const lines = [
    START,
    `> 由 \`npm run rules:build\` 从组件注册表生成，共 ${capabilities.length} 个组件；digest \`${digest}\`。请勿手改。`,
    '> 注入时按需求裁剪：只给本次会用到的 3–8 个组件。',
  ]

  if (untyped > 0) {
    lines.push(
      `> 标记为 \`unknown\` 的 ${untyped} 个属性未声明类型，校验时只检查可序列化，注入时应附上取值范围说明。`,
    )
  }

  lines.push(
    '',
    '| 组件 | 槽位 | 说明 | 属性（名 类型 = 默认值） |',
    '| --- | --- | --- | --- |',
  )

  for (const capability of capabilities) {
    const properties = capability.properties.map(renderProperty).join('<br>')
    lines.push(
      `| \`${capability.name}\` | ${capability.slot ? `\`${capability.slot}\`` : '—'} | ${
        capability.description ? escapeCell(capability.description) : '—'
      } | ${properties || '—'} |`,
    )
  }

  lines.push(END)
  return { block: lines.join('\n'), digest, count: capabilities.length }
}

async function main() {
  const server = await createServer({
    configFile: path.resolve('vite.config.ts'),
    logLevel: 'warn',
    appType: 'custom',
    server: { middlewareMode: true, hmr: false },
    ssr: { noExternal: ['react-three-game'] },
  })

  let capabilities
  try {
    const module = await server.ssrLoadModule('/src/ai/ruleSources.ts')
    capabilities = module.collectRegisteredCapabilities()
  } finally {
    await server.close()
  }

  const { block, digest, count } = renderBlock(capabilities)
  const doc = await readFile(DOC_PATH, 'utf8')
  const startIndex = doc.indexOf(START)
  const endIndex = doc.indexOf(END)

  if (startIndex === -1 || endIndex === -1 || endIndex < startIndex) {
    throw new Error(`${DOC_PATH} 缺少生成标记 ${START} / ${END}`)
  }

  const nextDoc = `${doc.slice(0, startIndex)}${block}${doc.slice(endIndex + END.length)}`

  if (checkOnly) {
    // git 在 Windows 上可能把工作区换成 CRLF，比较前统一换行，避免误报
    if (normalizeEol(nextDoc) !== normalizeEol(doc)) {
      console.error(`能力清单已过期（${DOC_PATH}）。请运行 npm run rules:build。`)
      process.exit(1)
    }
    console.log(`能力清单与注册表一致：${count} 个组件，digest ${digest}`)
    return
  }

  await writeFile(DOC_PATH, nextDoc, 'utf8')
  console.log(`已更新 ${DOC_PATH}：${count} 个组件，digest ${digest}`)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
