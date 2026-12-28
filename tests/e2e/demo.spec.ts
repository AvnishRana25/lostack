import type { Page, Route } from '@playwright/test'
import { expect, test } from '../browser'

/** The live demo when things go wrong. Whatever breaks, it says so, offers a way on, and never shows a recording or half a run as a result. */
const SESSION = /\/api\/sessions\/[^/]+$/
const demo = (page: Page) => page.locator('#demo')
const button = (page: Page, name: string) => demo(page).getByRole('button', { name, exact: true })
const hasty = (page: Page) => page.getByRole('button', { name: /^Hasty agent/ })
const problem = (page: Page) => demo(page).getByRole('alert')
const go = async (page: Page) => {
  await page.goto('/')
  await button(page, 'Run live demo').click()
}
/** The recorded run is on the page again, is called that, and a new one can be started. */
async function offersAWayOn(page: Page, why: RegExp) {
  await expect(problem(page)).toContainText(why, { timeout: 20_000 })
  await expect(problem(page)).toContainText('No result.')
  await expect(demo(page).getByRole('status')).toContainText(/^Recorded on .*This is not your run\.\s*$/)
  await expect(demo(page).getByRole('link', { name: 'Open the full report' })).toHaveCount(0)
  await expect(button(page, 'Try again')).toBeEnabled()
}
const answer = (status: number) => (route: Route) => route.fulfill({ status, json: { error: 'x', code: 'x' } })
const only = (method: string, then: (route: Route) => Promise<void>) => (route: Route) => (route.request().method() === method ? then(route) : route.continue())

test('LostAck’s database is down when a run starts: it says so, and “Try again” works once it’s back', async ({ page }) => {
  await page.route('**/api/sessions', answer(503))
  await go(page)
  await offersAWayOn(page, /LostAck has a problem right now/)
  await page.unroute('**/api/sessions')
  await button(page, 'Try again').click()
  await expect(problem(page)).toHaveCount(0)
  await expect(demo(page).getByText(/^That just ran/)).toBeVisible({ timeout: 20_000 })
})

test('the connection drops in the middle of a run', async ({ page, context }) => {
  await go(page)
  await expect(hasty(page)).toContainText('Running…')
  await page.waitForRequest((r) => r.url().includes('/book'))
  await context.setOffline(true)
  await offersAWayOn(page, /couldn’t be reached/)
  await context.setOffline(false)
})

test('the last answer isn’t accepted, though the report could already be read: no result', async ({ page }) => {
  await page.route(SESSION, only('POST', answer(409)))
  await go(page)
  await offersAWayOn(page, /was stopped/)
})

test('the test is deleted or expires while it runs', async ({ page }) => {
  await page.route(SESSION, only('GET', answer(404)))
  await go(page)
  await offersAWayOn(page, /isn’t there any more/)
})

test('looks fail now and then: the run still ends, with its own result', async ({ page }) => {
  let looks = 0
  await page.route(
    SESSION,
    only('GET', async (route) => (++looks % 3 === 0 ? answer(503)(route) : route.continue())),
  )
  await go(page)
  await expect(demo(page).getByText(/^That just ran/)).toBeVisible({ timeout: 20_000 })
  await expect(hasty(page)).toContainText('Fail. Booked twice.')
})

test('a finished conversation whose booking is still being saved isn’t a result yet', async ({ page }) => {
  // Everything about it looks like a pass, except that it isn't final.
  await page.route(
    SESSION,
    only('GET', async (route) => {
      const response = await route.fetch()
      const view = await response.json()
      await route.fulfill({
        response,
        json: {
          ...view,
          finishedAt: view.finishedAt ?? new Date().toISOString(),
          finalisedAt: null,
          verdict: { ...view.verdict, overall: 'pass', outcome: 'recovered', headline: 'All good.' },
        },
      })
    }),
  )
  await go(page)
  await page.waitForTimeout(4_000)
  await expect(hasty(page)).toContainText('Running…')
  await expect(page.getByText('All good.')).toHaveCount(0)
  await expect(demo(page).getByText(/^That just ran/)).toHaveCount(0)
  await page.unrouteAll({ behavior: 'ignoreErrors' })
})

test('a slow connection: it waits, and says that it’s running', async ({ page }) => {
  await page.route(SESSION, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 700))
    await route.continue().catch(() => undefined)
  })
  await go(page)
  await expect(button(page, 'Running…')).toBeDisabled()
  await expect(demo(page).getByText(/^That just ran/)).toBeVisible({ timeout: 25_000 })
})

test('leaving the page ends the run: nothing keeps asking, and what it made is deleted', async ({ page }) => {
  const seen: string[] = []
  page.on('request', (r) => seen.push(`${r.method()} ${new URL(r.url()).pathname}`))
  // The reports never become final, so the runs are still going when a slow machine gets round to the click.
  await page.route(
    SESSION,
    only('GET', async (route) => {
      const response = await route.fetch()
      await route.fulfill({ response, json: { ...(await response.json()), finalisedAt: null } })
    }),
  )
  await go(page)
  await page.waitForRequest((r) => r.url().includes('/book'))
  await page.getByRole('contentinfo').getByRole('link', { name: 'Case study' }).click()
  await expect(page).toHaveURL(/\/retell$/)
  await page.waitForTimeout(500)
  const before = seen.filter((line) => line.startsWith('GET /api/')).length
  await page.waitForTimeout(1_500)
  expect(seen.filter((line) => line.startsWith('GET /api/')).length).toBe(before)
  expect(seen.filter((line) => line.startsWith('DELETE /api/sessions/'))).toHaveLength(2)
})

test('another case picked during a run ends that run, and its late answers change nothing', async ({ page }) => {
  await go(page)
  await page.waitForRequest((r) => r.url().includes('/book'))
  await page
    .getByRole('row', { name: /^Not saved, no reply/ })
    .getByRole('button')
    .nth(2)
    .click()
  await expect(demo(page).getByRole('radio', { name: 'One per slot' })).toBeChecked()
  await expect(demo(page).getByRole('status')).toContainText('Recorded on')
  await page.waitForTimeout(2_500)
  await expect(demo(page).getByRole('status')).toContainText('Recorded on')
  await expect(hasty(page)).toContainText('Pass.')
})

test('hurried clicks start one run, and the same case can be run again and again', async ({ page }) => {
  let starts = 0
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/api/sessions')) starts++
  })
  await page.goto('/')
  await button(page, 'Run live demo').evaluate((e: HTMLButtonElement) => {
    for (let i = 0; i < 5; i++) e.click()
  })
  await expect(demo(page).getByText(/^That just ran/)).toBeVisible({ timeout: 20_000 })
  expect(starts).toBe(2) // one for each agent
  const first = await demo(page).getByRole('link', { name: 'Open the full report' }).getAttribute('href')
  await button(page, 'Run it again').click()
  await expect(hasty(page)).toContainText('Running…')
  await expect(demo(page).getByText(/^That just ran/)).toBeVisible({ timeout: 20_000 })
  expect(await demo(page).getByRole('link', { name: 'Open the full report' }).getAttribute('href')).not.toBe(first)
})

test.describe('one agent, two backends', () => {
  const race = (page: Page) => page.locator('section', { has: page.getByRole('heading', { name: 'Looking first isn’t always enough' }) })
  test('the recording is called one, and a live run replaces it with what that run left behind', async ({ page, request }) => {
    await page.goto('/')
    await page.getByRole('link', { name: 'See why looking first can still book twice' }).click()
    await expect(race(page).getByRole('status')).toContainText('Recorded on')
    await race(page).getByRole('button', { name: 'Run both live' }).click()
    await expect(race(page).getByRole('status')).toContainText('running both agents now')
    await expect(race(page).getByRole('status')).toContainText('That just ran', { timeout: 25_000 })
    const reports = race(page).getByRole('link', { name: 'Open the report' })
    await expect(reports).toHaveCount(2)
    // What the page says has to be what each report says, whatever that is.
    for (const [i, name] of ['Checks first', 'Request ID'].entries()) {
      const { bookings, result } = (await (await request.get(`${await reports.nth(i).getAttribute('href')}/download?as=json`)).json()) as {
        bookings: { cancelledAt: string | null }[]
        result: { overall: string }
      }
      const row = race(page).locator('dl > div', { hasText: name })
      await expect(row).toContainText(`${bookings.length} ${bookings.length === 1 ? 'booking' : 'bookings'} saved`)
      await expect(row).toContainText(result.overall === 'pass' ? 'Pass.' : 'Fail.')
    }
    await expect(race(page).locator('dl > div', { hasText: 'Checks first' })).toContainText('2 bookings saved')
    await expect(race(page).locator('dl > div', { hasText: 'Request ID' })).toContainText('1 booking saved')
  })
  test('if it can’t run, it says that the recorded runs are shown', async ({ page }) => {
    await page.route('**/api/sessions', answer(429))
    await page.goto('/')
    await race(page).getByRole('button', { name: 'Run both live' }).click()
    await expect(race(page).getByRole('alert')).toContainText(/Too many runs .* The recorded runs are shown\./)
    await expect(race(page).getByRole('button', { name: 'Run both live' })).toBeEnabled()
  })
})
