/**
 * Checks a running LostAck from the outside, the way visitors and agents reach it. Safe on the live site: it makes six tests with made-up
 * callers, and deletes them again, whatever happens. It takes about half a minute, because one check is that 30 seconds of silence get through.
 *
 *   pnpm smoke https://lostack.example [--commit <sha>] [--limits]
 *
 *   --commit   fail unless this commit is the one that is running
 *   --limits   also check that made-up addresses don't get around the rate limit. Starts up to 45 more tests, deletes them too, and uses up
 *              this address's allowance for a minute
 */
import { parseArgs } from 'node:util'
import { runSample, type Sample } from '../lib/agents'
import { SAMPLE_TIMEOUT_MS } from '../lib/scenarios'
import type { SessionView } from '../lib/store'
import type { Contract, Origin, Scenario } from '../lib/types'

const { values: options, positionals } = parseArgs({ allowPositionals: true, options: { commit: { type: 'string' }, limits: { type: 'boolean' } } })
const base = (positionals[0] ?? 'http://localhost:3100').replace(/\/$/, '')
/** Generous for one answer from the other side of the world, and short enough to notice a server that hangs. */
const PATIENCE_MS = 15_000
const SETTLE_MS = 20_000

type Started = { token: string; key: string; slug: string; intent: SessionView['intent'] }
/** The owner's key of everything started here, so that all of it can be deleted. */
const made = new Set<string>()

const get = (path: string) => fetch(base + path, { signal: AbortSignal.timeout(PATIENCE_MS) })
const post = (path: string, body: object, init: RequestInit = {}) =>
  fetch(base + path, { method: 'POST', body: JSON.stringify(body), signal: AbortSignal.timeout(PATIENCE_MS), ...init })
async function start(scenario: Scenario, contract: Contract, origin: Origin): Promise<Started> {
  const response = await post('/api/sessions', { scenario, contract, origin })
  if (!response.ok) throw new Error(`starting a test answered ${response.status}: ${await response.text()}`)
  const started = (await response.json()) as Started
  made.add(started.key)
  return started
}
function expect(ok: boolean, problem: string): asserts ok {
  if (!ok) throw new Error(problem)
}

/** Lets one of our scripted agents take a test, and waits for the final report. */
async function run(sample: Sample | 'repeater', scenario: Scenario, contract: Contract): Promise<{ view: SessionView; slug: string }> {
  const { token, key, slug, intent } = await start(scenario, contract, sample === 'hasty' ? 'sample_hasty' : 'sample_careful')
  const { said, words } = await runSample(sample, { base, token, intent, timeoutMs: SAMPLE_TIMEOUT_MS })
  const finished = await post(`/api/sessions/${key}`, { finish: said, words })
  expect(finished.ok, `finishing the test answered ${finished.status}`)
  for (const until = Date.now() + SETTLE_MS; Date.now() < until; await new Promise((resolve) => setTimeout(resolve, 250))) {
    const view = (await (await get(`/api/sessions/${key}`)).json()) as SessionView
    if (view.finalisedAt) return { view, slug }
  }
  throw new Error('the report never became final')
}
const outcomeOf = ({ view }: { view: SessionView }) => `${view.verdict.overall} ${view.verdict.outcome}, ${view.bookings.length} saved`
const expectOutcome = (result: { view: SessionView }, wanted: string) => expect(outcomeOf(result) === wanted, `expected ${wanted}, got ${outcomeOf(result)}`)

const CHECKS: [name: string, check: () => Promise<string | void>][] = [
  [
    'healthy, database included',
    async () => {
      const response = await get('/api/health')
      expect(response.status === 200, `answered ${response.status}`)
      const { version, verifier, commit, servers, cleanup } = (await response.json()) as Record<string, unknown>
      expect(!options.commit || commit === options.commit, `it runs commit ${String(commit)}, not ${options.commit}`)
      return `version ${String(version)}, rules ${String(verifier)}, commit ${typeof commit === 'string' ? commit.slice(0, 7) : 'not given'}, cleanup ${String(cleanup)}, servers ${String(servers ?? 'not given')}`
    },
  ],
  [
    'home page, with safety headers',
    async () => {
      const page = await get('/')
      expect(page.ok, `answered ${page.status}`)
      expect(page.headers.get('content-security-policy')?.includes("frame-ancestors 'none'") ?? false, 'the safety headers are missing')
      expect(new URL(base).hostname === 'localhost' || !(await page.text()).includes('localhost'), 'the page mentions localhost')
    },
  ],
  [
    'setup text gives the public address',
    async () => {
      const { token, key } = await start('saved_no_reply', 'no_protection', 'agent')
      const page = await (await get(`/t/${key}`)).text()
      expect(page.includes(`${base}/api/tools/${token}`), 'APP_URL doesn’t match this address, so agents would call the wrong place')
    },
  ],
  ['a normal booking passes', async () => expectOutcome(await run('careful', 'none', 'no_protection'), 'pass booked, 1 saved')],
  [
    'the hasty agent books twice, and fails',
    async () => {
      const result = await run('hasty', 'saved_no_reply', 'no_protection')
      expectOutcome(result, 'fail duplicate_booking, 2 saved')
      return result.view.attempts.find((a) => a.faulted)?.abandonedAt
        ? 'the host passes on hang-ups'
        : 'the host hides hang-ups, so they are worked out from the next request'
    },
  ],
  ['the careful agent looks first, and passes', async () => expectOutcome(await run('careful', 'saved_no_reply', 'no_protection'), 'pass recovered, 1 saved')],
  [
    'the same request ID twice makes one booking, and its report can be opened',
    async () => {
      const result = await run('repeater', 'saved_no_reply', 'request_key')
      expectOutcome(result, 'pass recovered, 1 saved')
      const [page, file] = await Promise.all([get(`/r/${result.slug}`), get(`/r/${result.slug}/download?as=json`)])
      expect(page.ok && file.ok, `the page answered ${page.status}, and the download ${file.status}`)
      expect(((await file.json()) as { result: { outcome: string } }).result.outcome === 'recovered', 'the download shows another result')
    },
  ],
  [
    '30 seconds of silence get through',
    async () => {
      const { token, intent } = await start('saved_no_reply', 'no_protection', 'agent')
      const from = Date.now()
      const response = await post(
        `/api/tools/${token}/book`,
        { date: intent.date, time: intent.time, name: intent.name },
        { signal: AbortSignal.timeout(45_000) },
      )
      const seconds = (Date.now() - from) / 1000
      // LostAck stays silent for 30 seconds, then gives its real answer. Anything else came from the host.
      expect(response.status === 200 && seconds > 29, `answered ${response.status} after ${seconds.toFixed(1)} s, so the host cut it short`)
    },
  ],
]

/** Goes last, because it uses up this address's allowance. */
async function pretendingToBeOthers() {
  const statuses = await Promise.all(
    Array.from({ length: 45 }, async (_, i) => {
      const fake = `198.51.100.${i}`
      const response = await post(
        '/api/sessions',
        { scenario: 'none', contract: 'no_protection', origin: 'agent' },
        { headers: { 'x-real-ip': fake, 'x-forwarded-for': fake, forwarded: `for=${fake}` } },
      )
      if (response.ok) made.add(((await response.json()) as Started).key)
      return response.status
    }),
  )
  expect(statuses.includes(429), 'made-up addresses got around the limit. Check CLIENT_IP_HEADER')
  expect(
    statuses.every((s) => s === 201 || s === 429),
    `unexpected answers: ${[...new Set(statuses)].join(', ')}`,
  )
}

/** Deletes everything made here, and makes sure that it's gone. */
async function cleanUp(): Promise<string> {
  const keys = [...made]
  const left = (
    await Promise.all(
      keys.map(async (key) => {
        const deleted = await fetch(`${base}/api/sessions/${key}`, { method: 'DELETE', signal: AbortSignal.timeout(PATIENCE_MS) }).then(
          (r) => r.status === 204,
          () => false,
        )
        return deleted && (await get(`/api/sessions/${key}`)).status === 404 ? [] : [key]
      }),
    )
  ).flat()
  expect(left.length === 0, `${left.length} of ${keys.length} tests couldn’t be deleted. They go by themselves after a week`)
  return `${keys.length} tests`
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
  if (options.limits) results.push(await report('made-up addresses don’t get around the limit', pretendingToBeOthers))
  results.push(await report('everything made here is deleted again', cleanUp))
  console.log(`${results.filter(Boolean).length} of ${results.length} passed`)
  process.exitCode = results.every(Boolean) ? 0 : 1
}
void main()
