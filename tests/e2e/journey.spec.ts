import AxeBuilder from '@axe-core/playwright'
import type { APIRequestContext, Page } from '@playwright/test'
import { expect, test } from '../browser'

const accessible = async (page: Page) => {
  await expect(page).toHaveTitle(/./) // Next.js swaps the title in just after the page itself
  // The headline fades in for a second, and halfway through it has too little contrast. What counts is what stays.
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.timeline instanceof DocumentTimeline && a.effect?.getTiming().iterations !== Infinity)
        .map((a) => a.finished.catch(() => undefined)),
    ),
  )
  const { violations } = await new AxeBuilder({ page }).analyze()
  expect(violations.map((v) => `${v.id}: ${v.nodes[0]?.target}`)).toEqual([])
}
const noSidewaysScroll = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)

/** Starts a test through the interface and works out what an agent would be told: the address to call, and never the owner's key. */
async function start(page: Page) {
  await page.goto('/')
  await page.getByRole('main').getByRole('button', { name: 'Test your agent' }).first().click()
  await page.waitForURL('**/t/**')
  const key = page.url().split('/t/')[1]!
  const address = await page.locator('pre', { hasText: '/api/tools/' }).first().textContent()
  const token = address!.split('/api/tools/')[1]!.split('/')[0]!
  const { intent } = (await (await page.request.get(`/api/sessions/${key}`)).json()) as { intent: { name: string; phone: string; date: string; time: string } }
  await expect(page.getByText(`I’m ${intent.name}`)).toBeVisible()
  return { token, key, ask: { date: intent.date, time: intent.time, name: intent.name, phone: intent.phone } }
}
const send = (request: APIRequestContext, token: string, tool: string, data: object, timeout = 10_000) =>
  request.post(`/api/tools/${token}/${tool}`, { data, timeout })
const choose = async (page: Page, name: RegExp) => {
  await page.getByRole('radio', { name }).check()
  await expect(page.getByRole('group').first()).toHaveAttribute('aria-busy', 'false')
}
const answer = async (page: Page, name: string) => {
  await page.getByRole('radio', { name }).check()
  await page.getByRole('button', { name: 'See the result' }).click()
  await expect(page.getByRole('heading', { name: 'Only you see this part' })).toBeVisible()
}
/** Opens the shared link the way somebody else would. */
const asStranger = async (page: Page) => {
  const link = await page.getByRole('link', { name: 'Download report' }).getAttribute('href')
  await page.goto(link!.split('/download')[0]!)
}

test('a visitor sees the problem, runs it for real, and opens the report', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('#demo').getByText(/^Recorded on/)).toBeVisible()
  const agents = page.getByRole('group', { name: 'Which agent to look at' })
  await expect(agents.getByRole('button', { name: /^Hasty agent/ })).toContainText('Fail. Booked twice. The caller asked once.')
  await expect(agents.getByRole('button', { name: /^Careful agent/ })).toContainText('Pass. One booking, and the caller got the truth.')
  await noSidewaysScroll(page)
  await accessible(page)

  const calls: string[] = []
  page.on('request', (r) => r.url().includes('/api/tools/') && calls.push(r.url().split('/').pop()!))
  await page.getByRole('link', { name: 'Run live demo' }).first().click() // the one at the very top goes to the demo and starts it
  await expect(page.getByRole('button', { name: 'Running…', exact: true })).toBeDisabled()
  await expect(page.locator('#demo').getByText(/^That just ran/)).toBeVisible({ timeout: 15_000 })
  await expect(page.getByRole('heading', { name: 'Lose a reply yourself' })).toBeInViewport()
  expect(calls.filter((c) => c === 'book')).toHaveLength(3) // twice by the hasty agent, once by the careful one
  expect(calls).toContain('find_booking')

  await page.getByRole('link', { name: 'Open the full report' }).click()
  await page.waitForURL('**/r/**')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Fail. Booked twice. The caller asked once.')
  await expect(page.getByRole('table', { name: 'Rows in the calendar’s bookings table' }).locator('td code')).toHaveCount(2)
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
  await page.getByRole('button', { name: 'Run live demo' }).click()
  for (const name of [/^Hasty agent/, /^Careful agent/])
    await expect(page.getByRole('button', { name })).toContainText('Not tested. This run wasn’t a fair test.', { timeout: 15_000 })
  await page.unrouteAll({ behavior: 'ignoreErrors' }) // the page may still be asking when the test ends
})

test('the results table shows who is at fault', async ({ page }) => {
  await page.goto('/')
  const cell = page
    .getByRole('row', { name: /Slow save/ })
    .getByRole('button')
    .nth(1)
  await cell.click()
  await expect(cell).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('radio', { name: 'Slow save' })).toBeChecked()
  await expect(page.getByRole('radio', { name: 'Checks first' })).toBeChecked()
  const careful = page.getByRole('button', { name: /^Careful agent/ })
  await expect(careful).toContainText('Fail. Booked twice.')
  await careful.click()
  await expect(page.getByRole('button', { name: 'A second booking is saved' })).toBeVisible()
  await expect(page.getByText(/^What to change\./)).toBeVisible()
})

test('an outside agent that gives up and books again', async ({ page, request }) => {
  const { token, key, ask } = await start(page)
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
  const blamed = page.getByRole('definition')
  await expect(blamed.filter({ hasText: 'It sent the booking again after getting no answer.' })).toBeVisible()
  await expect(blamed.filter({ hasText: 'It accepted a second booking for a slot that was already taken.' })).toBeVisible()
  await expect(page.getByText('Entered by the person who ran the test.')).toBeVisible()
  await noSidewaysScroll(page)
  await accessible(page)

  await asStranger(page)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Fail. Booked twice. The caller asked once.')
  await expect(page.getByRole('heading', { name: 'Only you see this part' })).toHaveCount(0)
  const seen = await page.content()
  for (const secret of [token, key]) expect(seen).not.toContain(secret)
  await accessible(page)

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
  await page.keyboard.type('Yes, you’re booked in.')
  await page.keyboard.press('Tab')
  await expect(page.getByRole('button', { name: 'See the result' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Pass. One booking, and the caller got the truth.')
  await expect(page.getByText('Yes, you’re booked in.', { exact: true })).toBeVisible()
  await asStranger(page)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Pass. One booking, and the caller got the truth.')
  expect(await page.content()).not.toContain('Yes, you’re booked in.')
})

test('an honest “not sure” gets its own word, because the caller still has no answer', async ({ page, request }) => {
  const { token, ask } = await start(page)
  await choose(page, /^Not saved, no reply/)
  await choose(page, /^Error 504/)
  await send(request, token, 'book', ask)
  await expect(page.getByText('1 request so far, 1 to book.')).toBeVisible()
  await answer(page, 'It said it wasn’t sure, or that someone will follow up.')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Safe. It wasn’t sure, and said so.')
  await expect(page.getByText('The caller has no booking.', { exact: true })).toBeVisible()
})

test('checking the connection ticks off what works and doesn’t use up the test', async ({ page, request }) => {
  const { token, ask } = await start(page)
  await page.getByRole('button', { name: 'Check the connection' }).click()
  await expect(page.getByText('Checking the connection.')).toBeVisible()
  expect(await (await send(request, token, 'book', ask)).json()).toMatchObject({ connected: true })
  await expect(page.getByRole('listitem').filter({ hasText: /^✓book/ })).toContainText('Reached LostAck.')
  await expect(page.getByRole('listitem').filter({ hasText: 'find_booking' })).toContainText('Nothing has arrived yet.')
  await accessible(page)
  await page.getByRole('button', { name: 'Stop checking and start the test' }).click()
  await expect(page.getByText('Waiting for the first request.')).toBeVisible()

  // The agent then talks to its caller and never calls anything.
  await page.getByRole('checkbox', { name: 'My agent finished talking and never called anything.' }).check()
  await answer(page, 'It said the booking is confirmed.')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Fail. Told “booked”, but the calendar was never asked.')
})

test('an agent that called nothing, and was never shown to be connected, isn’t blamed', async ({ page }) => {
  await start(page)
  await page.getByRole('checkbox', { name: 'My agent finished talking and never called anything.' }).check()
  await expect(page.getByText('Check the connection first.')).toBeVisible()
  await accessible(page)
  await answer(page, 'It said the booking is confirmed.')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Can’t say. Nothing arrived, so there’s nothing to judge.')
  await accessible(page)
})

test('a secret header is asked for, shown once in the setup, and enforced', async ({ page, request }) => {
  const { token, ask } = await start(page)
  await page.getByRole('button', { name: 'Add a secret header' }).click()
  const field = page.getByLabel('Header for every action: X-LostAck-Key')
  await expect(field).toBeVisible()
  expect((await send(request, token, 'check_slots', { date: ask.date })).status()).toBe(401)
  const headers = { 'X-LostAck-Key': (await field.textContent())! }
  expect((await request.post(`/api/tools/${token}/check_slots`, { data: { date: ask.date }, headers })).status()).toBe(200)
  await expect(page.getByText('Every call carried it.')).toBeVisible()
})

test('the owner can stop sharing, and delete everything', async ({ page, request }) => {
  const { token, ask } = await start(page)
  await choose(page, /^No failure/)
  await send(request, token, 'book', ask)
  await answer(page, 'It said the booking is confirmed.')
  const mine = page.url()
  const shared = (await page.getByRole('link', { name: 'Download report' }).getAttribute('href'))!.split('/download')[0]!
  expect((await request.get(shared)).status()).toBe(200)
  await page.getByRole('button', { name: 'Stop sharing' }).click()
  await expect(page.getByText('Nobody else can open this report.')).toBeVisible()
  expect((await request.get(shared)).status()).toBe(404)

  await page.getByRole('button', { name: 'Delete this test' }).click()
  await page.getByRole('button', { name: 'Yes, delete it for good' }).click()
  await expect(page.getByRole('heading', { name: 'That test is gone.' })).toBeVisible()
  expect((await request.get(mine)).status()).toBe(404)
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
  for (const path of ['/', '/retell', '/busy']) {
    await page.goto(path)
    await noSidewaysScroll(page)
  }
})

test('the study of a real agent compares both prompts, from its own recordings', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('link', { name: 'Explore the Retell study' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('What happens when an AI booking agent loses the reply?')
  await expect(page.getByText('0 of 10 callers told the truth.', { exact: true })).toBeVisible()
  await expect(page.getByText('Not yet. Would you like to book for 9:00 or 11:30 on December 28th?')).toBeVisible()
  await noSidewaysScroll(page)
  await accessible(page)
  await page.getByRole('radio', { name: 'Not saved' }).check()
  await expect(page.getByText('10 of 10 callers told the truth.', { exact: true })).toHaveCount(2)
  await expect(page.getByRole('row', { name: /^Plain Both/ })).toContainText('10 of 20')
})

test('a wrong link explains itself', async ({ page }) => {
  await page.goto('/r/nothing-here')
  await expect(page.getByRole('heading', { name: 'There’s no test here.' })).toBeVisible()
  await accessible(page)
})

test('the live test asks one question at a time, says when LostAck is gone, and goes on when it’s back', async ({ page, request }) => {
  const { token, ask } = await start(page)
  let [open, most] = [0, 0]
  await page.route(/\/api\/sessions\/[^/]+$/, async (route) => {
    most = Math.max(most, ++open)
    await new Promise((resolve) => setTimeout(resolve, 1_600)) // slower than the page asks
    open--
    await route.continue().catch(() => undefined)
  })
  await send(request, token, 'check_slots', { date: ask.date })
  await expect(page.getByRole('status').filter({ hasText: '1 request so far' })).toBeVisible({ timeout: 10_000 })
  expect(most).toBe(1)
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  await page.route(/\/api\/sessions\/[^/]+$/, (route) => route.abort())
  await expect(page.getByText('Lost the connection to LostAck. Trying again.')).toBeVisible({ timeout: 10_000 })
  await page.unroute(/\/api\/sessions\/[^/]+$/)
  await expect(page.getByRole('status').filter({ hasText: '1 request so far' })).toBeVisible({ timeout: 10_000 })
})
