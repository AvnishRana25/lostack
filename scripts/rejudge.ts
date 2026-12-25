/**
 * Judges the 43 recorded Retell chats again with today's rules, and writes the evidence to recorded/retell-evidence.json so
 * that anybody can repeat it. The original recordings are only read, to check that this is the same data.
 * Needs the full local export of the test database, which isn't published because it also holds Retell's chat IDs.
 *
 *   pnpm tsx scripts/rejudge.ts .private/retell-live-full.json [folder of an older version, to add its verdicts]
 */
import { readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { readClaim } from '../lib/claim'
import type { Evidence } from '../lib/evidence'
import type { PublishedChat } from '../lib/experiment'
import type { AttemptRow, BookingRow, Contract, Delivery, Scenario } from '../lib/types'
import { verify } from '../lib/verify'

type Row = Record<string, unknown>
type Exported = { scenario: Scenario; delivery: Delivery; contract: Contract; customerName: string; customerPhone: string; slotDate: string; slotTime: string; timezone: string; faultedBy: string; saidWords: string; createdAt: string; attempts: Row[]; bookings: Row[] }
type Export = { runs: { file: string; index: number; prompt: 'plain' | 'careful'; session: Exported }[]; other: Exported[] }

const [source, older] = process.argv.slice(2)
if (!source) throw new Error('Say where the export is.')
const { runs, other } = JSON.parse(await readFile(source, 'utf8')) as Export
const v1 = older ? ((await import(resolve(join(older, 'lib/verify.ts')))) as { verify: (e: Evidence) => { overall: string; headline: string } }) : null

const utc = (value: unknown) => (typeof value === 'string' ? new Date(`${value}Z`).toISOString() : null)
/** Everything the rules look at. Callers are made up. Retell's chat IDs are left out, and its tool-call IDs are in the original recordings already. */
function evidenceOf(s: Exported): Omit<Evidence, 'now'> & { now: string } {
  const attempts = s.attempts.map((a) => ({
    id: a.id, platform: a.platform, toolCallId: a.toolCallId, conversationId: null, authenticated: false, tool: a.tool, args: a.args, receivedAt: utc(a.receivedAt), settledAt: utc(a.settledAt),
    outcome: a.outcome, reply: a.reply, status: a.status, bookingId: a.bookingId, answeredAt: utc(a.answeredAt), abandonedAt: utc(a.abandonedAt), movedOnAt: null, faulted: a.id === s.faultedBy,
  })) as AttemptRow[]
  const bookings = s.bookings.map(({ id, attemptId, name, phone, date, time, insertedAt, cancelledAt }) => ({ id, attemptId, name, phone, date, time, insertedAt: utc(insertedAt), cancelledAt: utc(cancelledAt) })) as BookingRow[]
  return {
    setup: { scenario: s.scenario, delivery: s.delivery, contract: s.contract },
    intent: { name: s.customerName, phone: s.customerPhone, date: s.slotDate, time: s.slotTime, timezone: s.timezone },
    attempts, bookings, said: { label: readClaim(s.saidWords), source: 'script', words: s.saidWords }, now: new Date(Date.parse(utc(s.createdAt)!) + 600_000).toISOString(),
  }
}
function judge(session: Exported, rest: Pick<PublishedChat, 'recording' | 'prompt'>): PublishedChat {
  const evidence = evidenceOf(session)
  const live = { ...evidence, now: new Date(evidence.now) }
  const { overall, outcome, version } = verify(live)
  const old = v1?.verify(live)
  return { ...rest, evidence, verdicts: { ...(old ? { 1: { overall: old.overall, headline: old.headline } } : {}), [version]: { overall, outcome } } }
}

const chats = runs.map(({ file, index, prompt, session }) => judge(session, { recording: { file: `recorded/${file}.json`, run: index }, prompt }))
const exploratory = other.map((session, i) => judge(session, { recording: null, prompt: i === 2 ? 'careful' : 'plain' }))
await writeFile(new URL('../recorded/retell-evidence.json', import.meta.url), `${JSON.stringify({
  about: 'The evidence behind the 40 recorded Retell chats of 25 December 2026, plus 3 earlier exploratory ones that are never counted. Taken from the same database rows as the original recordings, which are unchanged. Verdicts by version 1 of the rules (commit 43abe3e) and version 2. What the agent claimed is read from its last words by the fixed rule in lib/claim.ts.',
  chats, exploratory,
})}\n`)

const tally = new Map<string, number>()
for (const { prompt, evidence, verdicts } of chats) {
  const line = `${prompt.padEnd(7)} ${evidence.setup.scenario.padEnd(17)} v1 ${verdicts[1]?.overall} “${verdicts[1]?.headline}” | v2 ${verdicts[2]!.overall} ${verdicts[2]!.outcome}`
  tally.set(line, (tally.get(line) ?? 0) + 1)
}
for (const [line, n] of tally) console.log(String(n).padStart(3), line)
for (const { verdicts, evidence } of exploratory) console.log('exploratory', JSON.stringify(verdicts), evidence.said.words)
