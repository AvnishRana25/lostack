import { randomBytes, randomUUID } from 'node:crypto'
import type { Incoming } from './adapters'
import { parseArgs, type Parsed } from './actions'
import { run, type Result } from './backend'
import { db } from './db'
import type { Attempt, Booking, Prisma, Session } from './generated/prisma/client'
import { timing } from './scenarios'
import type { AttemptRow, BookingRow, Contract, Delivery, Intent, Origin, Platform, Reply, Said, SaidSource, Scenario, Setup, Tool } from './types'
import { noticeMovingOn, type Evidence } from './evidence'
import type { Verdict } from './verdict'
import { verify } from './verify'

export const MAX_ATTEMPTS = 60
export const TOKEN_HOURS = 24
export const KEEP_DAYS = 7
/** Enough for a last answer. Never a transcript. */
const MAX_WORDS = 2000
const DAY_MS = 86_400_000

export class SessionError extends Error {
  constructor(readonly code: 'not_found' | 'finished' | 'started' | 'full', message: string) {
    super(message)
  }
}

export type SessionView = {
  slug: string
  origin: Origin
  setup: Setup
  intent: Intent
  said: { label: Said | null; source: SaidSource | null; words: string | null }
  createdAt: string
  finishedAt: string | null
  /** Set once every request has ended. The report never changes after this. */
  finalisedAt: string | null
  attempts: AttemptRow[]
  bookings: BookingRow[]
  verdict: Verdict
}

const secret = (bytes: number) => randomBytes(bytes).toString('base64url')
const daysAgo = (days: number) => new Date(Date.now() - days * DAY_MS)
const expired = (createdAt: Date) => createdAt.getTime() < Date.now() - TOKEN_HOURS * 3_600_000

/** Deletes tests older than a week, with their requests and bookings. The server runs it every hour. */
export const tidy = () => db().session.deleteMany({ where: { createdAt: { lt: daysAgo(KEEP_DAYS) } } })

export async function createSession(setup: Setup, intent: Intent, origin: Origin): Promise<{ token: string; slug: string }> {
  return db().session.create({
    data: {
      ...setup,
      origin,
      token: secret(24),
      slug: secret(9),
      customerName: intent.name,
      customerPhone: intent.phone,
      slotDate: intent.date,
      slotTime: intent.time,
      timezone: intent.timezone,
    },
    select: { token: true, slug: true },
  })
}

async function openSession(token: string): Promise<Session> {
  const session = await db().session.findUnique({ where: { token } })
  if (!session || expired(session.createdAt)) throw new SessionError('not_found', 'This test link doesn’t exist or has expired.')
  return session
}

/** What the caller of our URL should experience once the backend's work is done. */
export type Handling = { attemptId: string; toolCallId?: string; result: Result; silence?: { delivery: Delivery; holdMs: number } }

type Planned = { id: string; tool: Tool; toolCallId?: string; parsed: Parsed }
/** The settings this request runs under, read in the same step that let it in. */
type Admitted = { scenario: Scenario; delivery: Delivery; contract: Contract; faultedBy: string | null }

/** Handles every call in one HTTP request at the same time, as a real backend would. */
export async function handle(token: string, incoming: Incoming, receivedAt: Date): Promise<Handling[]> {
  const session = await openSession(token)
  const calls = incoming.calls.map((call): Planned => ({
    id: randomUUID(), tool: call.tool, toolCallId: call.toolCallId,
    parsed: call.problem ? { ok: false, args: {}, outcome: 'bad_request', message: call.problem } : parseArgs(call.tool, call.args, session.customerPhone, session.id),
  }))
  const admitted = await admit(session, calls, incoming, receivedAt)
  return Promise.all(calls.map((call) => handleOne(session, admitted, call)))
}

/**
 * Lets requests in, or refuses them. One statement checks that the test is open and has room, counts the requests, picks the one
 * that will meet the failure, and writes them down. It holds the session's row for that long only, so a test can't close or change
 * between the check and the writing. The bookings themselves run afterwards, without any lock on the session, and still race.
 */
async function admit(session: Session, calls: readonly Planned[], { platform, conversationId }: Incoming, receivedAt: Date): Promise<Admitted> {
  const booking = calls.find((c) => c.tool === 'book' && c.parsed.ok)?.id ?? null
  const rows = calls.map(({ id, tool, toolCallId, parsed }, n) => ({ n, id, tool, toolCallId, args: parsed.args }))
  const [admitted] = await db().$queryRaw<Admitted[]>`
    WITH admitted AS (
      UPDATE "Session" SET
        used = used + ${calls.length}::int,
        "faultedBy" = COALESCE("faultedBy", CASE WHEN scenario <> 'none' THEN ${booking}::text END)
      WHERE id = ${session.id} AND "finishedAt" IS NULL AND used + ${calls.length}::int <= ${MAX_ATTEMPTS}::int
      RETURNING id, scenario, delivery, contract, "faultedBy"
    ), written AS (
      INSERT INTO "Attempt" (id, "sessionId", platform, "conversationId", tool, "toolCallId", args, "receivedAt")
      SELECT c.id, admitted.id, ${platform}, ${conversationId ?? null}, c.tool, c."toolCallId", c.args, ${receivedAt.toISOString()}::timestamptz AT TIME ZONE 'UTC'
      FROM admitted, jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS c(n int, id text, tool text, "toolCallId" text, args jsonb)
      ORDER BY c.n
    )
    SELECT * FROM admitted`
  if (admitted) return admitted
  const { finishedAt } = await db().session.findUniqueOrThrow({ where: { id: session.id }, select: { finishedAt: true } })
  if (finishedAt) throw new SessionError('finished', 'This test is finished. Start a new one.')
  throw new SessionError('full', `A test takes up to ${MAX_ATTEMPTS} requests. Start a new one.`)
}

async function handleOne(session: Session, admitted: Admitted, { id: attemptId, tool, toolCallId, parsed }: Planned): Promise<Handling> {
  const disturbed = admitted.faultedBy === attemptId
  const { hold, slow } = timing(session.origin as Origin)
  const { scenario, delivery, contract } = admitted
  let result: Result
  try {
    result = parsed.ok
      ? await run(
          { sessionId: session.id, attemptId, contract, timezone: session.timezone }, tool, parsed.args,
          disturbed ? { rollback: scenario === 'unsaved_no_reply', commitDelayMs: scenario === 'slow_save' ? slow : 0 } : {},
        )
      : { outcome: parsed.outcome, reply: { ok: false, error: parsed.outcome === 'bad_request' ? 'bad_arguments' : parsed.outcome, message: parsed.message }, status: 422 }
    await settle(attemptId, result)
  } catch (error) {
    // Our fault, not the agent's. Writing that down is what stops the run from being judged.
    console.error('LostAck failed while handling a call', { attemptId, tool, error })
    result = BROKEN
    await settle(attemptId, result).catch((again: unknown) => console.error('Its failure could not be recorded either', { attemptId, error: again }))
    return { attemptId, toolCallId, result }
  }
  const silent = disturbed && scenario !== 'slow_save'
  return { attemptId, toolCallId, result, ...(silent ? { silence: { delivery, holdMs: hold } } : {}) }
}

const BROKEN: Result = { outcome: 'lostack_error', status: 503, reply: { ok: false, error: 'lostack', message: 'LostAck itself had a problem. This was not part of the test.' } }

const settle = (id: string, { outcome, reply, status, bookingId }: Result) =>
  db().attempt.update({ where: { id }, data: { settledAt: new Date(), outcome, reply: reply as Prisma.InputJsonObject, status, bookingId } })

export async function closeExchange(ids: string[], end: { answeredAt: Date } | { abandonedAt: Date }, status?: number): Promise<void> {
  await db().attempt.updateMany({ where: { id: { in: ids } }, data: { ...end, ...(status ? { status } : {}) } })
}

/** Only before the first request. The count is on the session's own row, so a request being let in right now is seen too. */
export async function changeSetup(token: string, setup: Setup): Promise<void> {
  const { count } = await db().session.updateMany({ where: { token, finishedAt: null, used: 0 }, data: setup })
  if (count === 0) throw new SessionError('started', 'This test has already started. Start a new one to change it.')
}

/** Words copied from a transcript. They are evidence for a person to judge, so they never set a result by themselves. */
export async function addWords(token: string, words: string): Promise<void> {
  await openSession(token)
  const { count } = await db().session.updateMany({ where: { token, finishedAt: null }, data: { saidWords: words.slice(0, MAX_WORDS) } })
  if (count === 0) throw new SessionError('finished', 'This test is already finished.')
}

/**
 * Closes the test: from here no request is let in. Ones already inside may finish, and the report waits for them.
 * Pressing the button twice, or in two tabs, is fine as long as the answer is the same.
 */
export async function finish(token: string, said: Said | null, source: SaidSource, words?: string): Promise<{ slug: string }> {
  const session = await openSession(token)
  const { count } = await db().session.updateMany({
    where: { token, finishedAt: null },
    data: { finishedAt: new Date(), ...(said ? { said, saidSource: source } : {}), ...(words ? { saidWords: words.slice(0, MAX_WORDS) } : {}) },
  })
  if (count === 0) {
    const first = await db().session.findUniqueOrThrow({ where: { token }, select: { said: true } })
    if (first.said !== said) throw new SessionError('finished', 'This test is already finished.')
  }
  // Freezes the report now if everything has ended. If not, the first look after that does.
  await read({ token })
  return { slug: session.slug }
}

export async function viewByToken(token: string): Promise<SessionView | null> {
  const view = await read({ token })
  return view && !expired(new Date(view.createdAt)) ? view : null
}

/** Reports exist only once a test is finished. */
export async function viewReport(slug: string): Promise<SessionView | null> {
  const view = await read({ slug })
  return view?.finishedAt && new Date(view.createdAt) > daysAgo(KEEP_DAYS) ? view : null
}

/**
 * A finished test is judged once, when its last request has ended. After that this returns what was saved then,
 * whatever happens to the rows or to the verifier later.
 */
async function read(where: { token: string } | { slug: string }): Promise<SessionView | null> {
  const row = await snapshot(where)
  if (!row) return null
  if (row.report) return fromReport(row, row.report as unknown as Report)

  const evidence = evidenceOf(row, new Date())
  const verdict = verify(evidence)
  if (!row.finishedAt || verdict.overall === 'settling') return toView(row, evidence, verdict, null)

  const finalisedAt = new Date()
  const report: Report = { evidence: { ...evidence, now: evidence.now.toISOString() }, verdict }
  const { count } = await db().session.updateMany({ where: { id: row.id, finalisedAt: null }, data: { finalisedAt, report: report as unknown as Prisma.InputJsonObject } })
  if (count) return toView(row, evidence, verdict, finalisedAt)
  // Somebody else finalised it a moment earlier. Theirs is the report.
  const { report: first, finalisedAt: firstAt } = await db().session.findUniqueOrThrow({ where: { id: row.id }, select: { report: true, finalisedAt: true } })
  return fromReport({ ...row, finalisedAt: firstAt }, first as unknown as Report)
}

/** Everything the verdict was reached from, so anybody can reach it again with the same version. */
export type Report = { evidence: Omit<Evidence, 'now'> & { now: string }; verdict: Verdict }
type Row = Session & { attempts: Attempt[]; bookings: Booking[] }

/** Records and trace from one read-only snapshot, so the verifier can't see half of a change or make one. */
const snapshot = (where: { token: string } | { slug: string }): Promise<Row | null> =>
  db().$transaction(
    async (tx) => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`
      return tx.session.findUnique({ where, include: { attempts: { orderBy: { seq: 'asc' } }, bookings: { orderBy: { insertedAt: 'asc' } } } })
    },
    { isolationLevel: 'RepeatableRead' },
  )

function evidenceOf(row: Row, now: Date): Evidence {
  return {
    setup: { scenario: row.scenario as Scenario, delivery: row.delivery as Delivery, contract: row.contract as Contract },
    intent: { name: row.customerName, phone: row.customerPhone, date: row.slotDate, time: row.slotTime, timezone: row.timezone },
    attempts: noticeMovingOn(row.attempts.map((a) => toAttempt(a, row.faultedBy)), timing(row.origin as Origin).timeout),
    bookings: row.bookings.map(toBooking),
    said: { label: row.said as Said | null, source: row.saidSource as SaidSource | null, words: row.saidWords },
    now,
  }
}

const fromReport = (row: Row, { evidence, verdict }: Report) => toView(row, { ...evidence, now: new Date(evidence.now) }, verdict, row.finalisedAt)

const toView = (row: Row, { setup, intent, attempts, bookings, said }: Evidence, verdict: Verdict, finalisedAt: Date | null): SessionView => ({
  slug: row.slug,
  origin: row.origin as Origin,
  setup, intent, said,
  attempts: [...attempts], bookings: [...bookings],
  createdAt: row.createdAt.toISOString(),
  finishedAt: iso(row.finishedAt),
  finalisedAt: iso(finalisedAt),
  verdict,
})

const iso = (date: Date | null) => date?.toISOString() ?? null

const toBooking = ({ id, attemptId, name, phone, date, time, insertedAt, cancelledAt }: Booking): BookingRow => ({
  id, attemptId, name, phone, date, time, insertedAt: insertedAt.toISOString(), cancelledAt: iso(cancelledAt),
})

const toAttempt = (a: Attempt, faultedBy: string | null): AttemptRow => ({
  id: a.id,
  platform: a.platform as Platform,
  toolCallId: a.toolCallId,
  conversationId: a.conversationId,
  tool: a.tool as Tool,
  args: a.args as Record<string, string>,
  receivedAt: a.receivedAt.toISOString(),
  settledAt: iso(a.settledAt),
  outcome: a.outcome as AttemptRow['outcome'],
  reply: a.reply as Reply | null,
  status: a.status,
  bookingId: a.bookingId,
  answeredAt: iso(a.answeredAt),
  abandonedAt: iso(a.abandonedAt),
  movedOnAt: null,
  faulted: a.id === faultedBy,
})
