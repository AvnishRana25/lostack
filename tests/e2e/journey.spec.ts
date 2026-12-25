import AxeBuilder from '@axe-core/playwright'
import { expect, test, type APIRequestContext, type Page } from '@playwright/test'

const accessible = async (page: Page) => {
  await expect(page).toHaveTitle(/./) // Next.js swaps the title in just after the page itself
  const { violations } = await new AxeBuilder({ page }).analyze()
  expect(violations.map((v) => `${v.id}: ${v.nodes[0]?.target}`)).toEqual([])
}
const noSidewaysScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)

/** Starts a test through the interface and works out what an agent would be told. */
async function start(page: Page) {
  await page.goto('/')
  await page.getByRole('button', { name: 'Test your agent' }).first().click()
  await page.waitForURL('**/t/**')
  const token = page.url().split('/t/')[1]!
  const { intent } = (await (await page.request.get(`/api/sessions/${token}`)).json()) as { intent: { name: string; phone: string; date: string; time: string } }
  await expect(page.getByText(`I’m ${intent.name}`)).toBeVisible()
  return { token, ask: { date: intent.date, time: intent.time, name: intent.name, phone: intent.phone } }
}
const send = (request: APIRequestContext, token: string, tool: string, data: object, timeout = 10_000) => request.post(`/api/tools/${token}/${tool}`, { data, timeout })
const choose = async (page: Page, name: RegExp) => {
  await page.getByRole('radio', { name }).check()
  await expect(page.getByRole('group').first()).toHaveAttribute('aria-busy', 'false')
}
const answer = async (page: Page, name: string) => {
  await page.getByRole('radio', { name }).check()
  await page.getByRole('button', { name: 'See the result' }).click()
  await page.waitForURL('**/r/**')
}

test('a visitor sees the problem, runs it for real, and opens the report', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByText(/^Recorded on/)).toBeVisible()
  await expect(page.getByText('Fail. Booked twice. The caller asked once.')).toBeVisible()
  await expect(page.getByText('Pass. One booking, and the caller got the truth.')).toBeVisible()
  await noSidewaysScroll(page)
  await accessible(page)

  const calls: string[] = []
  page.on('request', (r) => r.url().includes('/api/tools/') && calls.push(r.url().split('/').pop()!))
  await page.getByRole('button', { name: 'Run both now' }).click()
  await expect(page.getByText(/^That just ran/)).toBeVisible({ timeout: 15_000 })
  expect(calls.filter((c) => c === 'book')).toHaveLength(3) // twice by the hasty agent, once by the careful one
  expect(calls).toContain('find_booking')

  await page.getByRole('link', { name: 'Full report' }).first().click()
  await page.waitForURL('**/r/**')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Fail. Booked twice. The caller asked once.')
  await expect(page.locator('td code')).toHaveCount(2)
  await accessible(page)
})

test('a run LostAck was too slow for is never shown as the agent’s failure', async ({ page }) => {
  await page.route(/\/api\/sessions\/[^/]+$/, async (route) => {
    if (route.request().method() !== 'GET') return route.continue()
    const response = await route.fetch()
    const view = await response.json()
    await route.fulfill({ response, json: { ...view, verdict: { ...view.verdict, overall: 'not_tested', headline: 'This run wasn’t a fair test.' } } })
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Run both now' }).click()
  await expect(page.getByText('Not tested. This run wasn’t a fair test.')).toHaveCount(2)
})

test('the results table shows who is at fault', async ({ page }) => {
  await page.goto('/')
  const cell = page.getByRole('row', { name: /Slow save/ }).getByRole('button').nth(1)
  await cell.click()
  await expect(cell).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByText(/Only the backend can prevent it/)).toBeVisible()
})

test('an outside agent that gives up and books again', async ({ page, request }) => {
  const { token, ask } = await start(page)
  await expect(page.getByText('Waiting for the first request.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'See the result' })).toBeDisabled()
  await choose(page, /^No protection/)
  await accessible(page)

  await expect(send(request, token, 'book', ask, 1500)).rejects.toThrow(/Timeout/)
  expect((await send(request, token, 'book', ask)).status()).toBe(200)
  await expect(page.getByText('2 requests so far, 2 to book.')).toBeVisible()
  await expect(page.getByText(/^Nothing\. It gave up after 1\.\d s\.$/)).toBeVisible()
  await noSidewaysScroll(page)
  await accessible(page)

  await answer(page, 'It said the booking is confirmed.')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Fail. Booked twice. The caller asked once.')
  await expect(page.getByText('The agent has to change.')).toBeVisible()
  await expect(page.getByText('Entered by the person who ran the test.')).toBeVisible()
  await noSidewaysScroll(page)
  await accessible(page)
  expect(await page.content()).not.toContain(token)

  await page.getByRole('button', { name: 'Run the twin' }).click()
  await page.waitForURL('**/t/**')
  await expect(page.getByRole('radio', { name: /^Not saved, no reply/ })).toBeChecked()
  await expect(page.getByRole('radio', { name: /^No protection/ })).toBeChecked()
})

test('an outside agent that looks first passes, using only the keyboard', async ({ page, request }) => {
  const { token, ask } = await start(page)
  await expect(send(request, token, 'book', ask, 1500)).rejects.toThrow(/Timeout/)
  await send(request, token, 'find_booking', { name: ask.name })
  await expect(page.getByText('Found 1.')).toBeVisible()
  await page.getByRole('radio', { name: 'It said the booking is confirmed.' }).focus()
  await page.keyboard.press('Space')
  await page.keyboard.press('Tab')
  await expect(page.getByRole('button', { name: 'See the result' })).toBeFocused()
  await page.keyboard.press('Enter')
  await page.waitForURL('**/r/**')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Pass. One booking, and the caller got the truth.')
})

test('without evidence of what it said, there is no result', async ({ page, request }) => {
  const { token, ask } = await start(page)
  await choose(page, /^Error 504/)
  expect((await send(request, token, 'book', ask)).status()).toBe(504)
  await send(request, token, 'find_booking', { name: ask.name })
  await expect(page.getByText('2 requests so far, 1 to book.')).toBeVisible()
  await answer(page, 'I don’t know.')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Can’t say. Not enough evidence for a result.')
})

test('settings are saved, change the setup text, then lock', async ({ page, request }) => {
  const { token, ask } = await start(page)
  await expect(page.locator('pre', { hasText: 'request_id' })).toHaveCount(0)
  await choose(page, /^Request ID/)
  await choose(page, /^No failure/)
  await expect(page.locator('pre', { hasText: 'request_id' }).first()).toBeVisible()
  await page.reload()
  await expect(page.getByRole('radio', { name: /^No failure/ })).toBeChecked()
  await send(request, token, 'book', ask)
  await expect(page.getByRole('radio', { name: /^Slow save/ })).toBeHidden()
})

test('nothing spills off a very narrow phone', async ({ page, request }) => {
  await page.setViewportSize({ width: 320, height: 700 })
  const { token, ask } = await start(page)
  await choose(page, /^No failure/)
  await noSidewaysScroll(page)
  for (let i = 0; i < 6; i++) await send(request, token, 'check_slots', { date: ask.date })
  await expect(page.getByText('6 requests so far, 0 to book.')).toBeVisible()
  await noSidewaysScroll(page)
  await page.goto('/')
  await noSidewaysScroll(page)
})

test('a wrong link explains itself', async ({ page }) => {
  await page.goto('/r/nothing-here')
  await expect(page.getByRole('heading', { name: 'There’s no test here.' })).toBeVisible()
  await accessible(page)
})
