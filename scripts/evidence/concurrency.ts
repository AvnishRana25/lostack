/**
 * How LostAck holds up when 1, 5, 10, 20 and 30 things happen at once, over real HTTP and a real Postgres. Two questions at each level:
 * are the bookings right, and how long does an answer take? Rows are counted with SQL of its own, never with LostAck's, and each verdict is
 * compared with those rows. Everything it makes is deleted again. About a minute.
 *
 * Only for a LostAck on this computer, started with LOSTACK_NO_LIMITS=1. It would be an attack on anything public.
 *
 *   pnpm evidence:concurrency [http://localhost:3100] [--json]
 */
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '../../lib/generated/prisma/client'
import type { SessionView } from '../../lib/store'
import { CONTRACTS, type Contract } from '../../lib/types'

try {
  process.loadEnvFile()
} catch {
  // Variables may be set directly.
}
const base = process.argv.slice(2).find((arg) => !arg.startsWith('--')) ?? 'http://localhost:3100'
if (!['localhost', '127.0.0.1'].includes(new URL(base).hostname)) throw new Error('This is only for a LostAck on this computer.')
const sql = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL!, max: 2 }) })

const LEVELS = [1, 5, 10, 20, 30]
/** Simultaneous bookings for the same slot. LostAck takes at most six calls of one test at a time. */
const BURST = 5
const ROUNDS = 6
const STEADY_MS = 3_000

type Started = { token: string; key: string; intent: SessionView['intent'] }
const post = (path: string, body: object) => fetch(base + path, { method: 'POST', body: JSON.stringify(body), signal: AbortSignal.timeout(30_000) })
async function start(contract: Contract): Promise<Started> {
  const response = await post('/api/sessions', { scenario: 'none', contract, origin: 'agent' })
  if (!response.ok) throw new Error(`Starting a test answered ${response.status}. Was LostAck started with LOSTACK_NO_LIMITS=1?`)
  return (await response.json()) as Started
}
const keys: string[] = []

/** The rows of one test, counted without any of LostAck's code. */
async function rowsOf(token: string): Promise<number> {
  const [row] = await sql.$queryRaw<
    { n: number }[]
  >`SELECT count(*)::int AS n FROM "Booking" b JOIN "Session" s ON s.id = b."sessionId" WHERE s.token = ${token} AND b."cancelledAt" IS NULL`
  return row!.n
}
const percentile = (sorted: readonly number[], share: number) => Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))] ?? 0)

/** As many bookings at once as the level says, in bursts of five for the same slot. */
async function race(level: number, contract: Contract) {
  const size = Math.min(level, BURST)
  const result = { bursts: 0, rows: 0, duplicated: 0, wrongRows: 0, failed: 0, wrongVerdicts: 0 }
  const burst = async () => {
    const { token, key, intent } = await start(contract)
    keys.push(key)
    const ask = { date: intent.date, time: intent.time, name: intent.name, phone: intent.phone, request_id: 'the-same' }
    const answers = await Promise.all(
      Array.from({ length: size }, () =>
        post(`/api/tools/${token}/book`, ask).then(
          async (r) => ({ status: r.status, body: (await r.json()) as { ok?: boolean } }),
          () => ({ status: 0, body: {} as { ok?: boolean } }),
        ),
      ),
    )
    const rows = await rowsOf(token)
    await post(`/api/sessions/${key}`, { judged: 'booked' })
    const { verdict } = (await (await fetch(`${base}/api/sessions/${key}`)).json()) as SessionView
    result.bursts++
    result.rows += rows
    result.duplicated += rows > 1 ? 1 : 0
    // A plain insert has to save all of them, and the two protected backends exactly one. A check before saving may do either.
    const expected = contract === 'no_protection' ? rows === size : contract === 'checks_first' ? rows >= 1 && rows <= size : rows === 1
    result.wrongRows += expected ? 0 : 1
    result.failed += answers.filter((a) => a.status === 0 || a.status >= 500).length
    result.wrongVerdicts += verdict.overall === (rows === 1 ? 'pass' : 'fail') ? 0 : 1
  }
  for (let round = 0; round < ROUNDS; round++) await Promise.all(Array.from({ length: Math.max(1, Math.round(level / BURST)) }, burst))
  return result
}

/** That many callers, each with a test of its own, asking one thing after another. */
async function steady(level: number) {
  const took: number[] = []
  let failed = 0
  const until = performance.now() + STEADY_MS
  const from = performance.now()
  await Promise.all(
    Array.from({ length: level }, async () => {
      while (performance.now() < until) {
        const { token, key, intent } = await start('request_key')
        keys.push(key)
        for (const [tool, args] of [
          ['check_slots', { date: intent.date }],
          ['book', { date: intent.date, time: intent.time, name: intent.name, request_id: 'one' }],
          ['find_booking', { name: intent.name }],
          ['book', { date: intent.date, time: intent.time, name: intent.name, request_id: 'one' }],
        ] as const) {
          const sent = performance.now()
          const ok = await post(`/api/tools/${token}/${tool}`, args).then(
            async (r) => {
              await r.arrayBuffer()
              return r.ok
            },
            () => false,
          )
          took.push(performance.now() - sent)
          failed += ok ? 0 : 1
        }
      }
    }),
  )
  took.sort((a, b) => a - b)
  return {
    answers: took.length,
    perSecond: Math.round(took.length / ((performance.now() - from) / 1000)),
    p50: percentile(took, 0.5),
    p95: percentile(took, 0.95),
    p99: percentile(took, 0.99),
    max: Math.round(took.at(-1) ?? 0),
    failed,
  }
}

/** How many of LostAck's own connections are busy, looked at ten times a second. */
async function watchConnections<T>(work: Promise<T>): Promise<{ result: T; busiest: number; open: number }> {
  let [busiest, open, done] = [0, 0, false]
  const watching = (async () => {
    while (!done) {
      const [row] = await sql.$queryRaw<
        { busy: number; open: number }[]
      >`SELECT count(*) FILTER (WHERE state <> 'idle')::int AS busy, count(*)::int AS open FROM pg_stat_activity WHERE datname = current_database() AND application_name LIKE 'lostack %'`
      ;[busiest, open] = [Math.max(busiest, row!.busy), Math.max(open, row!.open)]
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
  })()
  const result = await work.finally(() => {
    done = true
  })
  await watching
  return { result, busiest, open }
}

const results = []
for (const level of LEVELS) {
  const { result: speed, busiest, open } = await watchConnections(steady(level))
  const races: { contract: Contract; race: Awaited<ReturnType<typeof race>> }[] = []
  for (const contract of CONTRACTS) races.push({ contract, race: await race(level, contract) }) // one backend after another, so that the level means what it says
  results.push({ level, speed, connections: { busiest, open }, races })
}
const deleted = await Promise.all(
  Array.from({ length: 8 }, async (_, worker) => {
    let n = 0
    for (let i = worker; i < keys.length; i += 8) n += (await fetch(`${base}/api/sessions/${keys[i]}`, { method: 'DELETE' })).status === 204 ? 1 : 0
    return n
  }),
)
const cleaned = { made: keys.length, deleted: deleted.reduce((a, b) => a + b, 0) }

if (process.argv.includes('--json')) console.log(JSON.stringify({ results, cleaned }, null, 2))
else {
  console.log(
    'One request after another, from this many callers at once\n  at once  answers  per second   p50   p95   p99   max ms  failed  busiest connections',
  )
  for (const { level, speed: s, connections: c } of results)
    console.log(
      `  ${String(level).padStart(7)}${String(s.answers).padStart(9)}${String(s.perSecond).padStart(12)}${[s.p50, s.p95, s.p99, s.max].map((n) => String(n).padStart(6)).join('')}${String(s.failed).padStart(11)}${`${c.busiest} of ${c.open}`.padStart(21)}`,
    )
  console.log(
    `\nThe same booking sent up to ${BURST} times at once\n  at once  backend         bursts  rows  duplicated  wrong rows  failed answers  verdicts that contradict the rows`,
  )
  for (const { level, races } of results)
    for (const { contract, race: r } of races)
      console.log(
        `  ${String(level).padStart(7)}  ${contract.padEnd(14)}${String(r.bursts).padStart(8)}${String(r.rows).padStart(6)}${String(r.duplicated).padStart(12)}${String(r.wrongRows).padStart(12)}${String(r.failed).padStart(16)}${String(r.wrongVerdicts).padStart(35)}`,
      )
  console.log(`\n${cleaned.deleted} of ${cleaned.made} tests made here were deleted again`)
}
await sql.$disconnect()
const wrong = results.some(({ races, speed }) => speed.failed || races.some(({ race: r }) => r.wrongRows || r.failed || r.wrongVerdicts))
process.exitCode = wrong || cleaned.deleted !== cleaned.made ? 1 : 0
