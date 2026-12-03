import { expect, test } from '@playwright/test'
import type { GameFlowState } from '../src/engine/flow/gameFlow'

declare global {
  interface Window {
    /** 由 App 在 `?e2e=1` 时挂载的只读运行时快照 */
    __gameTest?: {
      readonly state: GameFlowState
      readonly position: readonly [number, number, number] | null
      readonly grounded: boolean
    }
  }
}

test('进入 → 移动 → 跳跃 → 暂停 → 继续', async ({ page }) => {
  test.setTimeout(60_000)

  const browserErrors: string[] = []
  const record = (message: string) => {
    browserErrors.push(message)
    console.error(message)
  }
  page.on('console', (message) => {
    if (message.type() === 'error') record(`[browser error] ${message.text()}`)
  })
  page.on('pageerror', (error) => record(`[page error] ${error.message}`))
  page.on('response', (response) => {
    if (response.status() >= 400) record(`[http ${response.status()}] ${response.url()}`)
  })

  const readCharacter = () =>
    page.evaluate(() => {
      const probe = window.__gameTest
      const position = probe?.position
      return {
        state: probe?.state ?? 'missing',
        grounded: probe?.grounded ?? false,
        position: position ? { x: position[0], y: position[1], z: position[2] } : null,
      }
    })

  // 进入游戏
  await page.goto('/?e2e=1')
  await page.getByRole('button', { name: '开始游戏' }).click()
  await expect(page.locator('.hud-status')).toHaveText('运行中')
  await expect
    .poll(() => page.evaluate(() => Boolean(window.__gameTest?.position)), {
      message: '测试探针应在场景加载后暴露角色状态',
    })
    .toBe(true)

  const start = await readCharacter()
  expect(start.position).not.toBeNull()
  if (!start.position) return
  const startZ = start.position.z

  // 移动：按住 W 向前走，角色位置应朝相机前方（-z）明显移动
  await page.keyboard.down('w')
  await expect
    .poll(async () => (await readCharacter()).position?.z ?? startZ, {
      message: '按住 W 后角色应向前移动',
    })
    .toBeLessThan(startZ - 1)
  await page.keyboard.up('w')

  // 跳跃：起跳后高度应上升，并最终落回地面
  const beforeJump = await readCharacter()
  const startY = beforeJump.position?.y ?? 0
  await page.keyboard.press('Space')
  await expect
    .poll(async () => (await readCharacter()).position?.y ?? 0, {
      message: '按 Space 后角色应跳起',
    })
    .toBeGreaterThan(startY + 0.4)
  await expect
    .poll(async () => (await readCharacter()).grounded, {
      message: '角色应落回地面',
    })
    .toBe(true)

  // 暂停：游戏模拟应冻结，按住 W 位置不变
  await page.keyboard.press('Escape')
  await expect(page.getByRole('heading', { name: '已暂停' })).toBeVisible()
  const paused = await readCharacter()
  expect(paused.state).toBe('pause')
  await page.keyboard.down('w')
  await page.waitForTimeout(400)
  await page.keyboard.up('w')
  expect((await readCharacter()).position).toEqual(paused.position)

  // 继续：恢复后应重新响应移动输入
  await page.getByRole('button', { name: '继续游戏' }).click()
  await expect(page.locator('.hud-status')).toHaveText('运行中')
  const resumed = await readCharacter()
  const resumedZ = resumed.position?.z ?? 0
  await page.keyboard.down('w')
  await expect
    .poll(async () => (await readCharacter()).position?.z ?? resumedZ, {
      message: '继续游戏后角色应恢复移动',
    })
    .toBeLessThan(resumedZ - 0.3)
  await page.keyboard.up('w')

  expect(browserErrors).toEqual([])
})
