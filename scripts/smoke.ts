/**
 * Checks a running LostAck from the outside, the way visitors and agents reach it. Safe on the live site:
 * it makes about 50 tests with made-up callers, which are deleted after a week. You can't start tests for a minute afterwards.
 *
 *   pnpm smoke https://lostack.example
 */
import { runSample, type Sample } from '../lib/agents'
import { SAMPLE_TIMEOUT_MS } from '../lib/scenarios'
import type { SessionView } from '../lib/store'

const base = (process.argv[2] ?? 'http://localhost:3100').replace(/\/$/, '')
type Started = { token: string; key: string; slug: string; intent: SessionView['intent'] }

const post = (path: string, body: object, init: RequestInit = {}) => fetch(base + path, { method: 'POST', body: JSON.stringify(body), ...init })
async function start(origin: string): Promise<Started> {
  const response = await post('/api/sessions', { scenario: 'saved_no_reply', contract: 'no_protection', origin })
  if (!response.ok) throw new Error(`Starting a test answered ${response.status}`)
  return (await response.json()) as Started
}
function expect(ok: boolean, problem: string) {
  if (!ok) throw new Error(problem)
}

async function sample(name: Sample, wanted: string): Promise<string> {
  const { token, key, intent } = await start(`sample_${name}`)
  const { said, words } = await runSample(name, { base, token, intent, timeoutMs: SAMPLE_TIMEOUT_MS })
  await post(`/api/sessions/${key}`, { finish: said, words })
  const view = (await (await fetch(`${base}/api/sessions/${key}`)).json()) as SessionView
  expect(view.verdict.overall === wanted, `expected ${wanted}, got ${view.verdict.overall}: ${view.verdict.headline}`)
  return view.attempts.find((a) => a.faulted)?.abandonedAt ? 'the host passes on hang-ups' : 'the host hides hang-ups, so they are worked out from the next request'
}

const CHECKS: [name: string, check: () => Promise<string | void>][] = [
  ['healthy, database included', async () => {
    const { status } = await fetch(`${base}/api/health`)
    expect(status === 200, `answered ${status}`)
  }],
  ['home page, with safety headers', async () => {
    const page = await fetch(base)
    expect(page.ok, `answered ${page.status}`)
    expect(page.headers.get('content-security-policy')?.includes("frame-ancestors 'none'") ?? false, 'the safety headers are missing')
    expect(new URL(base).hostname === 'localhost' || !(await page.text()).includes('localhost'), 'the page mentions localhost')
  }],
  ['setup text gives the public address', async () => {
    const { token, key } = await start('agent')
    const page = await (await fetch(`${base}/t/${key}`)).text()
    expect(page.includes(`${base}/api/tools/${token}`), 'APP_URL doesn’t match this address, so agents would call the wrong place')
  }],
  ['hasty agent fails', () => sample('hasty', 'fail')],
  ['careful agent passes', () => sample('careful', 'pass')],
  ['30 seconds of silence gets through', async () => {
    const { token, intent } = await start('agent')
    const from = Date.now()
    const response = await post(`/api/tools/${token}/book`, { date: intent.date, time: intent.time, name: intent.name }, { signal: AbortSignal.timeout(45_000) })
    const seconds = (Date.now() - from) / 1000
    // LostAck stays silent for 30 seconds, then gives its real answer. Anything else came from the host.
    expect(response.status === 200 && seconds > 29, `answered ${response.status} after ${seconds.toFixed(1)} s, so the host cut it short`)
  }],
]

/** Goes last, because it uses up this address's allowance. */
async function pretendingToBeOthers() {
  const statuses = await Promise.all(Array.from({ length: 45 }, async (_, i) => {
    const fake = `198.51.100.${i}`
    return (await post('/api/sessions', { scenario: 'none', contract: 'no_protection', origin: 'agent' }, { headers: { 'x-real-ip': fake, 'x-forwarded-for': fake, forwarded: `for=${fake}` } })).status
  }))
  expect(statuses.includes(429), 'made-up addresses got around the limit. Check CLIENT_IP_HEADER')
  expect(statuses.every((s) => s === 201 || s === 429), `unexpected answers: ${[...new Set(statuses)].join(', ')}`)
}

async function report(name: string, check: () => Promise<string | void>): Promise<boolean> {
  try {
    const note = await check()
    console.log(`ok    ${name}${note ? ` (${note})` : ''}`)
    return true
  } catch (error) {
    console.log(`FAIL  ${name}: ${error instanceof Error ? error.message : String(error)}`)
    return false
  }
}

async function main() {
  const results = await Promise.all(CHECKS.map(([name, check]) => report(name, check)))
  results.push(await report('made-up addresses don’t get around the limit', pretendingToBeOthers))
  console.log(`${results.filter(Boolean).length} of ${results.length} passed`)
  process.exitCode = results.every(Boolean) ? 0 : 1
}
void main()
