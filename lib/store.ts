import { randomBytes } from 'node:crypto'
import type { Incoming, IncomingCall } from './adapters'
import { parseArgs } from './actions'
import { run, type Result } from './backend'
import { db } from './db'
import type { Attempt, Booking, Prisma, Session } from './generated/prisma/client'
import { timing } from './scenarios'
import type { AttemptRow, BookingRow, Contract, Delivery, Intent, Origin, Platform, Reply, Said, SaidSource, Scenario, Setup, Tool } from './types'
import { noticeMovingOn, verify, type Verdict } from './verify'

export const MAX_ATTEMPTS = 60
export const TOKEN_HOURS = 24
export const KEEP_DAYS = 7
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

/** Handles every call in one HTTP request at the same time, as a real backend would. */
export async function handle(token: string, tool: Tool, incoming: Incoming, receivedAt: Date): Promise<Handling[]> {
  const session = await openSession(token)
  if (session.finishedAt) throw new SessionError('finished', 'This test is finished. Start a new one.')
  const used = await db().attempt.count({ where: { sessionId: session.id } })
  if (used + incoming.calls.length > MAX_ATTEMPTS) throw new SessionError('full', `A test takes up to ${MAX_ATTEMPTS} requests. Start a new one.`)
  return Promise.all(incoming.calls.map((call) => handleOne(session, tool, call, incoming, receivedAt)))
}

async function handleOne(session: Session, tool: Tool, call: IncomingCall, { platform, conversationId }: Incoming, receivedAt: Date): Promise<Handling> {
  const parsed = parseArgs(tool, call.args, { phone: session.customerPhone })
  const { id: attemptId } = await db().attempt.create({
    data: {
      sessionId: session.id, tool, platform, conversationId,
      toolCallId: call.toolCallId,
      args: parsed.ok ? parsed.args : {},
      receivedAt,
    },
    select: { id: true },
  })
  const { toolCallId } = call
  if (!parsed.ok) {
    const result: Result = { outcome: 'bad_request', reply: { ok: false, error: 'bad_arguments', message: parsed.message }, status: 422 }
    await settle(attemptId, result)
    return { attemptId, toolCallId, result }
  }

  const scenario = session.scenario as Scenario
  const disturbed = tool === 'book' && scenario !== 'none' && (await claimFault(session.id, attemptId))
  const { hold, slow } = timing(session.origin as Origin)
  const result = await run(
    { sessionId: session.id, attemptId, contract: session.contract as Contract, timezone: session.timezone },
    tool,
    parsed.args,
    disturbed ? { rollback: scenario === 'unsaved_no_reply', commitDelayMs: scenario === 'slow_save' ? slow : 0 } : {},
  )
  await settle(attemptId, result)
  const silent = disturbed && scenario !== 'slow_save'
  return { attemptId, toolCallId, result, ...(silent ? { silence: { delivery: session.delivery as Delivery, holdMs: hold } } : {}) }
}

/** Two bookings can arrive together. The database decides which one meets the failure. */
async function claimFault(sessionId: string, attemptId: string): Promise<boolean> {
  const { count } = await db().session.updateMany({ where: { id: sessionId, faultedBy: null }, data: { faultedBy: attemptId } })
  return count === 1
}

const settle = (id: string, { outcome, reply, status, bookingId }: Result) =>
  db().attempt.update({ where: { id }, data: { settledAt: new Date(), outcome, reply: reply as Prisma.InputJsonObject, status, bookingId } })

export async function closeExchange(ids: string[], end: { answeredAt: Date } | { abandonedAt: Date }, status?: number): Promise<void> {
  await db().attempt.updateMany({ where: { id: { in: ids } }, data: { ...end, ...(status ? { status } : {}) } })
}

/** The scenario can only be changed before the first request arrives. */
export async function changeSetup(token: string, setup: Setup): Promise<void> {
  const { count } = await db().session.updateMany({ where: { token, finishedAt: null, attempts: { none: {} } }, data: setup })
  if (count === 0) throw new SessionError('started', 'This test has already started. Start a new one to change it.')
}

/** Words copied from a transcript. They are evidence for a person to judge, so they never set a result by themselves. */
export async function addWords(token: string, words: string): Promise<void> {
  const session = await openSession(token)
  if (session.finishedAt) throw new SessionError('finished', 'This test is already finished.')
  await db().session.update({ where: { token }, data: { saidWords: words.slice(0, 2000) } })
}

export async function finish(token: string, said: Said | null, source: SaidSource): Promise<{ slug: string }> {
  const session = await openSession(token)
  const { count } = await db().session.updateMany({
    where: { token, finishedAt: null },
    data: { finishedAt: new Date(), ...(said ? { said, saidSource: source } : {}) },
  })
  if (count === 0) throw new SessionError('finished', 'This test is already finished.')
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

/** Reads the records and the trace from one read-only snapshot, so the verifier can't see half of a change or make one. */
async function read(where: { token: string } | { slug: string }): Promise<SessionView | null> {
  const row = await db().$transaction(
    async (tx) => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`
      return tx.session.findUnique({
        where,
        include: { attempts: { orderBy: { seq: 'asc' } }, bookings: { orderBy: { insertedAt: 'asc' } } },
      })
    },
    { isolationLevel: 'RepeatableRead' },
  )
  if (!row) return null

  const setup: Setup = { scenario: row.scenario as Scenario, delivery: row.delivery as Delivery, contract: row.contract as Contract }
  const intent: Intent = { name: row.customerName, phone: row.customerPhone, date: row.slotDate, time: row.slotTime, timezone: row.timezone }
  const attempts = noticeMovingOn(row.attempts.map((a) => toAttempt(a, row.faultedBy)), timing(row.origin as Origin).timeout)
  const bookings = row.bookings.map(toBooking)
  const said = { label: row.said as Said | null, source: row.saidSource as SaidSource | null, words: row.saidWords }
  return {
    slug: row.slug,
    origin: row.origin as Origin,
    setup, intent, said, attempts, bookings,
    createdAt: row.createdAt.toISOString(),
    finishedAt: row.finishedAt?.toISOString() ?? null,
    verdict: verify({ setup, intent, bookings, attempts, said, now: new Date() }),
  }
}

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
