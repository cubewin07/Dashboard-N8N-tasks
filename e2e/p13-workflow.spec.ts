import { expect, test } from '@playwright/test'

// P13-T04: the work-flow strip counts work by stage; picking a task leads to whoever has it.

test('a stage opens to its tasks, and a task leads to its holder', async ({ page }, info) => {
  await page.goto('./#/login')
  await page.locator('#login-email').fill('boss@demo.local')
  await page.locator('#login-password').fill('123456')
  await page.locator('button[type="submit"]').click()

  const strip = page.locator('[data-workflow]')
  await expect(strip).toBeVisible({ timeout: 30_000 })
  await expect(strip.locator('[data-work-stage]')).toHaveCount(6)

  const working = strip.locator('[data-work-stage="working"]')
  await expect(working.locator('[data-work-count]')).not.toHaveText('0', { timeout: 45_000 })
  await working.click()
  const item = strip.locator('[data-work-list="working"] [data-work-item]').first()
  await expect(item).toBeVisible()
  await page.screenshot({ path: info.outputPath('p13-workflow.png') })
  await item.click()
  await expect(page.locator('[data-person-drawer]')).toBeVisible()

  // Over the scene the list gets out of the way; in 2D it stays.
  const list = strip.locator('[data-work-list]')
  await expect(list).toHaveCount(info.project.name === 'desktop' ? 0 : 1)
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
  ).toBeLessThanOrEqual(0)
})

// P13-T13: on a laptop the simulator panel used to cover the end of the view toolbar.
test('every button of the view toolbar can be reached at laptop widths', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'the toolbar belongs to the 3D view')
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('./#/login')
  await page.locator('#login-email').fill('boss@demo.local')
  await page.locator('#login-password').fill('123456')
  await page.locator('button[type="submit"]').click()

  const buttons = page.locator('[data-camera-mode-bar] button')
  await expect(buttons).toHaveCount(6, { timeout: 30_000 })
  await page.keyboard.press('Escape') // the legend opens by itself on a first visit
  await expect(page.locator('[data-legend]')).toHaveCount(0)
  for (const width of [1024, 1280, 1440]) {
    await page.setViewportSize({ width, height: 800 })
    await expect
      .poll(() =>
        buttons.evaluateAll((all) =>
          all
            .filter((b) => {
              const r = b.getBoundingClientRect()
              return !b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
            })
            .map((b) => b.textContent),
        ),
      )
      .toEqual([])
  }
})
