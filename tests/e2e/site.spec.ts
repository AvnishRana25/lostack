import AxeBuilder from '@axe-core/playwright'
import type { Page } from '@playwright/test'
import { VERIFIER_VERSION } from '@/lib/verdict'
import { expect, test } from '../browser'

/** The public site: getting around, the scene, the timeline, and what happens when something doesn't work. */
const scene = (page: Page) => page.locator('[data-phase]')
const phase = (page: Page, name: string) => expect(scene(page)).toHaveAttribute('data-phase', name, { timeout: 20_000 })
const noWebGL = (page: Page) =>
  page.addInitScript(() => {
    HTMLCanvasElement.prototype.getContext = () => null
  })

test.describe('getting around', () => {
  test('the main action is on the first screen, and every link in the header goes somewhere', async ({ page }) => {
    await page.goto('/')
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Lose the reply. See if your agent books twice.')
    await expect(page.getByRole('link', { name: 'Run live demo' }).first()).toBeInViewport({ ratio: 1 })
    const phone = test.info().project.name === 'phone'
    const menu = page.getByRole('button', { name: 'Menu' })
    if (phone) {
      await menu.click()
      await expect(menu).toHaveAttribute('aria-expanded', 'true')
      await page.keyboard.press('Escape')
      await expect(menu).toBeFocused()
      await expect(page.getByRole('navigation', { name: 'Menu' })).toBeHidden()
      await menu.click()
    }
    const nav = page.getByRole('navigation', { name: phone ? 'Menu' : 'Main' })
    await expect(nav.getByRole('link')).toHaveText(['Demo', 'Case study', 'Documentation', 'GitHub'])
    await nav.getByRole('link', { name: 'Case study' }).click()
    await expect(page).toHaveURL(/\/retell$/)
    if (phone) await menu.click()
    await nav.getByRole('link', { name: 'Demo' }).click()
    await expect(page.getByRole('heading', { name: 'Lose a reply yourself' })).toBeInViewport()
  })
  test('the first Tab offers to skip to the content', async ({ page }) => {
    await page.goto('/retell')
    await page.keyboard.press('Tab')
    await expect(page.getByRole('link', { name: 'Skip to the content' })).toBeFocused()
    await expect(page.getByRole('link', { name: 'Skip to the content' })).toBeInViewport()
  })
  test('nothing important is smaller than a fingertip', async ({ page }) => {
    await page.goto('/')
    const small = await page
      .locator('button, .button, input[type=radio] + span')
      .evaluateAll((all) => all.filter((e) => (e as HTMLElement).offsetParent !== null && e.getBoundingClientRect().height < 43.5).map((e) => e.textContent))
    expect(small).toEqual([])
  })
  for (const width of [320, 375, 390, 430, 768, 1024, 1280, 1440, 1920]) {
    test(`nothing spills sideways at ${width} px`, async ({ page }) => {
      test.skip(test.info().project.name === 'phone', 'The width is set here')
      await page.setViewportSize({ width, height: 900 })
      for (const path of ['/', '/retell']) {
        await page.goto(path)
        expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), path).toBeLessThanOrEqual(0)
      }
    })
  }
})

/** The same story, however it is drawn. */
async function playScene(page: Page) {
  await phase(page, 'travelling')
  await expect(scene(page)).toHaveAttribute('data-rows', '1')
  await page.getByRole('button', { name: 'Drop the acknowledgement' }).click()
  await phase(page, 'lost')
  for (const [name, rows, says] of [
    ['Retry immediately', '2', 'Booked twice. The caller asked once.'],
    ['Check first', '1', 'One booking, and the caller got the truth.'],
    ['Reuse the request ID', '1', 'One booking, and the caller got the truth.'],
  ] as const) {
    await page.getByRole('button', { name }).click()
    await phase(page, 'over')
    await expect(scene(page)).toHaveAttribute('data-rows', rows)
    await expect(scene(page).getByRole('status')).toContainText(says)
  }
  await page.getByRole('button', { name: 'Start over' }).click()
  await expect(scene(page)).toHaveAttribute('data-phase', /opening|travelling/)
}
test.describe('the opening scene', () => {
  test.slow()
  test('without WebGL, the drawing tells the whole story and the page is unharmed', async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    await noWebGL(page)
    await page.goto('/')
    await playScene(page)
    await expect(scene(page)).toHaveAttribute('data-ready', 'false')
    expect(errors).toEqual([])
    expect((await new AxeBuilder({ page }).analyze()).violations.map((v) => v.id)).toEqual([])
  })
  test('with reduced motion every step is still there, at once', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto('/')
    await playScene(page)
  })
  test('in 3D, by keyboard, and losing the graphics context leaves the drawing', async ({ page }) => {
    await page.goto('/')
    await phase(page, 'travelling')
    test.skip((await scene(page).getAttribute('data-ready')) !== 'true', 'This browser has no WebGL')
    await page.getByRole('button', { name: 'Drop the acknowledgement' }).focus()
    await page.keyboard.press('Enter')
    await phase(page, 'lost')
    await scene(page)
      .locator('canvas')
      .evaluate((c: HTMLCanvasElement) => c.getContext('webgl2')!.getExtension('WEBGL_lose_context')!.loseContext())
    await expect(scene(page)).toHaveAttribute('data-ready', 'false')
    await page.getByRole('button', { name: 'Check first' }).click()
    await phase(page, 'over')
    await expect(scene(page).getByRole('status')).toContainText('One booking, and the caller got the truth.')
  })
  test('the scene never delays a real test', async ({ page }) => {
    await page.route(/stage|three/, (route) => route.abort())
    await page.goto('/')
    await page.getByRole('main').getByRole('button', { name: 'Test your agent' }).first().click()
    await page.waitForURL('**/t/**')
  })
})

test.describe('the timeline', () => {
  test('steps, plays, pauses and restarts, with buttons and with keys', async ({ page }) => {
    await page.goto('/')
    const player = page.locator('#demo').getByRole('group', { name: 'Step through the timeline' })
    const count = player.getByText(/^\d+ (of \d+|events)$/)
    await expect(count).toHaveText('13 events')
    await player.getByRole('button', { name: 'Restart' }).click()
    await expect(count).toHaveText('1 of 13')
    await expect(player.getByRole('paragraph').filter({ hasText: 'The caller asks once' })).toBeVisible()
    await player.getByRole('button', { name: 'Step forward' }).click()
    await expect(count).toHaveText('2 of 13')
    await player.focus()
    await page.keyboard.press('ArrowRight')
    await expect(count).toHaveText('3 of 13')
    await page.keyboard.press('End')
    await expect(count).toHaveText('13 events')
    await page.keyboard.press('Home')
    await player.getByRole('button', { name: '0.5×' }).click()
    await player.getByRole('button', { name: 'Play' }).click()
    await expect(count).toHaveText(/^[2-5] of 13$/, { timeout: 10_000 })
    await player.getByRole('button', { name: 'Pause' }).click()
    const stopped = await count.textContent()
    await page.waitForTimeout(2_000)
    await expect(count).toHaveText(stopped!)
  })
  test('picking an event shows the evidence for it, and what isn’t known', async ({ page }) => {
    await page.goto('/')
    const demo = page.locator('#demo')
    await demo.getByRole('button', { name: 'The answer is lost' }).click()
    await expect(demo.getByText('acknowledgement_lost')).toBeVisible()
    await expect(demo.getByText('Nothing was sent, so nothing arrived. We saw it.')).toBeVisible()
    await expect(demo.getByText('One row.')).toBeVisible()
    await demo.getByRole('button', { name: 'It gets an answer' }).last().click()
    await expect(demo.getByText(/Confirmed by the agent’s program\./)).toBeVisible() // our own scripted agent says so
  })
})

test.describe('when the demo can’t run', () => {
  test('no connection: it says so, and the recorded run is still there', async ({ page }) => {
    await page.goto('/')
    await page.route('**/api/sessions', (route) => route.abort())
    await page.getByRole('button', { name: 'Run live demo' }).click()
    await expect(page.getByRole('alert').filter({ hasText: 'LostAck couldn’t be reached.' })).toBeVisible()
    await expect(page.getByRole('button', { name: /^Hasty agent/ })).toContainText('Booked twice')
    await page.unroute('**/api/sessions')
    await page.getByRole('button', { name: 'Try again' }).click()
    await expect(page.locator('#demo').getByText(/^That just ran/)).toBeVisible({ timeout: 15_000 })
  })
  test('LostAck is busy: it says so, and what to do', async ({ page }) => {
    await page.goto('/')
    await page.route('**/api/sessions', (route) => route.fulfill({ status: 429, json: { error: 'Too many tests at once. Wait a minute.' } }))
    await page.getByRole('button', { name: 'Run live demo' }).click()
    await expect(page.getByRole('alert').filter({ hasText: 'Too many runs were started from your connection. Wait a minute, then try again.' })).toBeVisible()
  })
  test('a slow backend: it shows that it’s running, and can’t be started twice', async ({ page }) => {
    await page.route('**/api/sessions', async (route) => {
      await new Promise((r) => setTimeout(r, 1_500))
      await route.continue()
    })
    await page.goto('/')
    await page.getByRole('button', { name: 'Run live demo' }).click()
    await expect(page.getByRole('button', { name: 'Running…', exact: true })).toBeDisabled()
    await expect(page.getByText('Waiting for the first request.')).toBeVisible()
    await expect(page.getByRole('radio', { name: 'Slow save' })).toBeDisabled()
    await expect(page.locator('#demo').getByText(/^That just ran/)).toBeVisible({ timeout: 20_000 })
  })
  test('run twice, with other settings the second time: each result is its own', async ({ page }) => {
    test.slow()
    await page.goto('/')
    await page.getByRole('button', { name: 'Run live demo' }).click()
    await expect(page.locator('#demo').getByText(/^That just ran/)).toBeVisible({ timeout: 20_000 })
    const first = await page.getByRole('link', { name: 'Open the full report' }).getAttribute('href')
    await page.getByRole('radio', { name: 'One per slot' }).check()
    await expect(page.locator('#demo').getByText(/^Recorded on/)).toBeVisible()
    await page.getByRole('button', { name: 'Run live demo' }).click()
    await expect(page.locator('#demo').getByText(/^That just ran/)).toBeVisible({ timeout: 20_000 })
    await expect(page.getByRole('button', { name: /^Hasty agent/ })).toContainText('Told it failed, but the booking exists.')
    expect(await page.getByRole('link', { name: 'Open the full report' }).getAttribute('href')).not.toBe(first)
  })
})

test('the race: the same steps end differently on each backend', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('button', { name: /^Two bookings, and nobody lied/ })).toBeVisible()
  await page.getByRole('radio', { name: 'one booking per slot' }).check()
  await expect(page.getByRole('button', { name: /^One booking/ })).toContainText('The database then refuses the second')
  await page.getByRole('radio', { name: 'request IDs', exact: true }).check()
  await page.getByRole('button', { name: /^The agent stops waiting/ }).click()
  await expect(page.getByRole('button', { name: /^The agent stops waiting/ })).toHaveAttribute('aria-current', 'step')
})

test('the real result: right by luck is never shown as right', async ({ page }) => {
  await page.goto('/')
  const result = page.getByRole('region', { name: /^A real agent told 0 of 10/ })
  await expect(result.getByText('0 of 10 callers were told the truth.', { exact: true })).toBeVisible()
  await result.getByRole('radio', { name: 'Not saved' }).check()
  await expect(result.getByText('10 of 10 callers were told the truth, 10 by luck.')).toBeVisible()
})

test('a finished report downloads as text and as JSON, and says how each answer is known to have arrived', async ({ page, request }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Run live demo' }).click()
  await expect(page.locator('#demo').getByText(/^That just ran/)).toBeVisible({ timeout: 20_000 })
  await page.getByRole('link', { name: 'Open the full report' }).click()
  await page.waitForURL('**/r/**')
  const text = await request.get((await page.getByRole('link', { name: 'Download report' }).getAttribute('href'))!)
  expect(await text.text()).toContain('# Fail. Booked twice.')
  const json = await (await request.get((await page.getByRole('link', { name: 'Download JSON' }).getAttribute('href'))!)).json()
  expect(json.requests[0].delivery.find((s: { stage: string }) => s.stage === 'received')).toMatchObject({ happened: true, proof: 'client_confirmed' })
  expect(json.verifier).toBe(VERIFIER_VERSION)
})

test('the scene finishes its story when it’s scrolled out of view, and never waits for a picture nobody sees', async ({ page }) => {
  await page.goto('/')
  await phase(page, 'travelling')
  await page.getByRole('button', { name: 'Drop the acknowledgement' }).click()
  await phase(page, 'lost')
  await page.getByRole('button', { name: 'Retry immediately' }).click()
  await page.getByRole('heading', { name: 'What a pass doesn’t mean' }).scrollIntoViewIfNeeded()
  await phase(page, 'over')
  await expect(scene(page)).toHaveAttribute('data-rows', '2')
})
