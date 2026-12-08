import { expect, test, type Page } from '@playwright/test'
import type { GameFlowState } from '../src/engine/flow/gameFlow'

declare global {
  interface Window {
    /** 由 App 在 `?e2e=1` 时挂载的只读运行时快照 + AI 文档调试入口 */
    __gameTest?: {
      readonly state: GameFlowState
      readonly position: readonly [number, number, number] | null
      readonly grounded: boolean
      readonly revision: string
      readonly nodeCount: number
      nodePosition(id: string): readonly number[] | null
      applyCommands(batch: unknown): { ok: boolean; revision: string; issues: unknown[] }
      /** 渲染层：节点对应 Object3D 的本地坐标 */
      renderedPosition(id: string): readonly number[] | null
      /** 渲染层对象身份：重建后 uuid 会变化 */
      objectUuid(id: string): string | null
      /** 物理层刚体 id：刚体重建后 id 会变化 */
      bodyId(id: string): number | null
    }
  }
}

/** 三条「放箱子」命令，对应 docs/ai/runtime-data-rules.md 第 8 节的示例格式。 */
const threeCrates = {
  expectedRevision: 'rev_0',
  commands: [1, 2, 3].map((index) => ({
    op: 'add',
    parentId: 'world',
    node: {
      id: `crate-${index}`,
      components: {
        transform: { type: 'Transform', properties: { position: [index * 2 + 2, 2, 9] } },
        geometry: { type: 'Geometry', properties: { geometryType: 'box', args: [1, 1, 1] } },
        mesh: { type: 'Mesh', properties: {} },
        physics: { type: 'CrashcatPhysics', properties: { type: 'dynamic', colliders: 'cuboid' } },
      },
    },
  })),
}

/** 非法组件名：校验应报 E001，且场景不变。 */
const invalidBatch = {
  expectedRevision: 'rev_0',
  commands: [
    {
      op: 'add',
      parentId: 'world',
      node: { id: 'turret-1', components: { gun: { type: 'Turret', properties: { atk: 5 } } } },
    },
  ],
}

function sseFor(batch: unknown) {
  return `data: ${JSON.stringify({
    choices: [{ delta: { content: JSON.stringify(batch) } }],
  })}\n\ndata: [DONE]\n\n`
}

const sseBody = sseFor(threeCrates)

async function startGame(page: Page) {
  await page.goto('/?e2e=1')
  await page.getByRole('button', { name: '开始游戏' }).click()
  await expect(page.locator('.hud-status')).toHaveText('运行中')
  await expect
    .poll(() => page.evaluate(() => Boolean(window.__gameTest?.position)), {
      message: '测试探针应在场景加载后暴露角色状态',
    })
    .toBe(true)
}

test('#16 运行中经调试入口改节点位置，画面数据更新且游戏不中断', async ({ page }) => {
  test.setTimeout(60_000)
  await startGame(page)
  await expect.poll(() => page.evaluate(() => window.__gameTest?.grounded ?? false)).toBe(true)

  const target = 'demo-door-panel'
  const untouched = 'moving-platform'
  const before = await page.evaluate(
    ([id, bystander]) => ({
      revision: window.__gameTest!.revision,
      position: window.__gameTest!.nodePosition(id),
      rendered: window.__gameTest!.renderedPosition(id),
      state: window.__gameTest!.state,
      bystanderUuid: window.__gameTest!.objectUuid(bystander),
      bystanderBodyId: window.__gameTest!.bodyId(bystander),
    }),
    [target, untouched] as const,
  )
  expect(before.position).not.toBeNull()
  expect(before.rendered).not.toBeNull()
  expect(before.bystanderUuid).not.toBeNull()
  expect(before.bystanderBodyId).not.toBeNull()

  const result = await page.evaluate(
    ([id, revision]) =>
      window.__gameTest!.applyCommands({
        expectedRevision: revision,
        commands: [{ op: 'transform', id, position: [-2, 3, 4] }],
      }),
    [target, before.revision] as const,
  )
  expect(result.ok).toBe(true)
  expect(result.revision).not.toBe(before.revision)

  await expect
    .poll(() => page.evaluate((id) => window.__gameTest!.nodePosition(id), target), {
      message: '节点位置应在增量命令后生效',
    })
    .toEqual([-2, 3, 4])

  // 渲染层：同一个节点对应的 Object3D 已移动到新位置
  await expect
    .poll(() => page.evaluate((id) => window.__gameTest!.renderedPosition(id), target), {
      message: '场景中的 Object3D 应同步到新位置',
    })
    .toEqual([-2, 3, 4])

  // 未涉及的节点不重建：Object3D uuid 与物理刚体 id 都不变
  const afterRuntime = await page.evaluate((id) => ({
    uuid: window.__gameTest!.objectUuid(id),
    bodyId: window.__gameTest!.bodyId(id),
  }), untouched)
  expect(afterRuntime.uuid).toBe(before.bystanderUuid)
  expect(afterRuntime.bodyId).toBe(before.bystanderBodyId)

  // 增量更新不打断游戏：流程状态仍是 play，角色仍在运行
  const after = await page.evaluate(() => window.__gameTest!.state)
  expect(after).toBe('play')
  await expect(page.locator('.hud-status')).toHaveText('运行中')
})

test('#21 对话面板用 mock 模型响应生成三个箱子，角色状态不变', async ({ page }) => {
  test.setTimeout(60_000)
  await page.route('**/mock-llm/v1/chat/completions', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/event-stream',
      body: sseBody,
    }),
  )
  await page.addInitScript(() => {
    localStorage.clear()
    localStorage.setItem(
      'three-game-engine:llm',
      JSON.stringify({
        endpoint: `${location.origin}/mock-llm/v1/chat/completions`,
        model: 'mock',
      }),
    )
  })

  await startGame(page)
  await expect.poll(() => page.evaluate(() => window.__gameTest?.grounded ?? false)).toBe(true)

  const before = await page.evaluate(() => ({
    nodeCount: window.__gameTest!.nodeCount,
    position: window.__gameTest!.position,
    state: window.__gameTest!.state,
  }))

  await page.getByPlaceholder('输入需求，回车发送').fill('在玩家右边放三个箱子')
  await page.getByPlaceholder('输入需求，回车发送').press('Enter')

  await expect(page.locator('.chat-notice')).toContainText('新增 3 个节点')

  const after = await page.evaluate(() => ({
    nodeCount: window.__gameTest!.nodeCount,
    position: window.__gameTest!.position,
    state: window.__gameTest!.state,
  }))
  expect(after.nodeCount).toBe(before.nodeCount + 3)
  expect(after.state).toBe('play')

  // 角色位置与物理状态不受 AI 生成影响
  expect(before.position).not.toBeNull()
  if (before.position && after.position) {
    for (let axis = 0; axis < 3; axis += 1) {
      expect(Math.abs(after.position[axis] - before.position[axis])).toBeLessThan(0.2)
    }
  }
})

test('#21 非法组件名时面板显示可读错误、场景不变且可重试', async ({ page }) => {
  test.setTimeout(60_000)
  await page.route('**/mock-llm/v1/chat/completions', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/event-stream',
      body: sseFor(invalidBatch),
    }),
  )
  await page.addInitScript(() => {
    localStorage.clear()
    localStorage.setItem(
      'three-game-engine:llm',
      JSON.stringify({
        endpoint: `${location.origin}/mock-llm/v1/chat/completions`,
        model: 'mock',
      }),
    )
  })

  await startGame(page)
  await expect.poll(() => page.evaluate(() => window.__gameTest?.grounded ?? false)).toBe(true)

  const before = await page.evaluate(() => ({
    nodeCount: window.__gameTest!.nodeCount,
    revision: window.__gameTest!.revision,
  }))

  await page.getByPlaceholder('输入需求，回车发送').fill('放一个炮塔')
  await page.getByPlaceholder('输入需求，回车发送').press('Enter')

  // 自动重试耗尽后，面板展示带错误码与修复提示的可读错误
  await expect(page.locator('.chat-error')).toContainText('E001')
  await expect(page.locator('.chat-error')).toContainText('修复')

  // 失败批次不落地：节点数与 revision 都不变
  const after = await page.evaluate(() => ({
    nodeCount: window.__gameTest!.nodeCount,
    revision: window.__gameTest!.revision,
  }))
  expect(after.nodeCount).toBe(before.nodeCount)
  expect(after.revision).toBe(before.revision)

  // 允许重试：输入框与发送按钮恢复可用
  await expect(page.getByRole('button', { name: '发送' })).toBeEnabled()
  await expect(page.getByPlaceholder('输入需求，回车发送')).toBeEnabled()
})
