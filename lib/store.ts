import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import type { Answer, Incoming } from './adapters'
import { parseArgs, type Parsed } from './actions'
import { run, type Result } from './backend'
import { callDb, db } from './db'
import type { Attempt, Booking, Prisma, Session } from './generated/prisma/client'
import { redact } from './redact'
import { timing } from './scenarios'
import { SECRET_HEADER } from './secret'
import { storable } from './text'
import { isRealTest } from './limit'
import { log } from './log'
import * as metrics from './metrics'
import type {
  AttemptRow,
  BookingRow,
  Connection,
  Connections,
  Contract,
  Delivery,
  Intent,
  Origin,
  Platform,
  Reply,
  Said,
  SaidSource,
  Scenario,
  Setup,
  Sharing,
  Tool,
} from './types'
import { LONGEST_ANSWER } from './claim'
import { noticeMovingOn, type Evidence } from './evidence'
import type { Verdict } from './verdict'
import { verify } from './verify'

export const MAX_ATTEMPTS = 60
export const TOKEN_HOURS = 24
export const KEEP_DAYS = 7
/** Enough for a last answer, never a transcript: one letter more than is read, so that a longer one stays too long to read rather than losing its end. */
const MAX_WORDS = LONGEST_ANSWER + 1
const DAY_MS = 86_400_000

export class SessionError extends Error {
  constructor(
    readonly code: 'not_found' | 'finished' | 'started' | 'full' | 'no_secret',
    message: string,
  ) {
    super(message)
  }
}

export type SessionView = {
  slug: string
  origin: Origin
  setup: Setup
  intent: Intent
  sharing: Sharing
  connections: Connections
  /** A connection check is running, so calls aren't being judged. */
  probing: boolean
  /** Calls must carry a secret header. */
  secretHeader: boolean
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

export async function createSession(setup: Setup, intent: Intent, origin: Origin, timeoutMs?: number): Promise<{ token: string; key: string; slug: string }> {
  const key = secret(24)
  const created = await db().session.create({
    data: {
      ...setup,
      origin,
      timeoutMs,
      token: secret(24),
      ownerKey: key,
      slug: secret(9),
      customerName: intent.name,
      customerPhone: intent.phone,
      slotDate: intent.date,
      slotTime: intent.time,
      timezone: intent.timezone,
    },
    select: { token: true, slug: true },
  })
  isRealTest(created.token)
  return { ...created, key }
}

const NO_TEST = 'This test link doesn’t exist or has expired.'
const looksLikeKey = (key: unknown): key is string => typeof key === 'string' && /^[\w-]{20,64}$/.test(key)

/**
 * The only way to select a test by its owner's key. The key can come straight from a stranger, through a server action that accepts any JSON,
 * and Prisma reads an object as a filter and `undefined` as "all of them". So anything but a plain key stops here, whatever its type claims.
 * Tests started by a version with one secret for everything have no owner key, and are opened by their token.
 */
function owned(key: unknown) {
  if (!looksLikeKey(key)) throw new SessionError('not_found', NO_TEST)
  return { OR: [{ ownerKey: key }, { ownerKey: null, token: key }] }
}

function stillOpen(session: Session | null): Session {
  if (!session || expired(session.createdAt)) throw new SessionError('not_found', NO_TEST)
  return session
}
async function openByToken(token: string): Promise<Session> {
  const session = stillOpen(await callDb().session.findUnique({ where: { token } }))
  isRealTest(token)
  return session
}
const openByOwner = async (key: unknown) => stillOpen(await db().session.findFirst({ where: owned(key) }))

/** What the caller of our URL should experience once the backend's work is done. */
export type Handling = { attemptId: string; toolCallId?: string; result: Result; silence?: { delivery: Delivery; holdMs: number } }

/** The answer to a connection check. */
export type Probe = { probe: Answer[] }

const sameSecret = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))

const CONNECTED: Reply = {
  ok: true,
  connected: true,
  message: 'LostAck received this. It is only checking the connection, so nothing was booked or looked up.',
}

/** Notes that these actions can reach us. False if the check has just been switched off, in which case it's an ordinary call. */
async function recordConnection(session: Session, { calls, platform, conversationId }: Incoming): Promise<boolean> {
  const at = new Date().toISOString()
  const seen = Object.fromEntries(
    calls
      .filter((c) => !c.problem)
      .map((c) => [c.tool, { at, platform, hasIds: Boolean(c.toolCallId || conversationId), authenticated: Boolean(session.callKey) } satisfies Connection]),
  )
  return (
    (await callDb()
      .$executeRaw`UPDATE "Session" SET connections = connections || ${JSON.stringify(seen)}::jsonb WHERE id = ${session.id} AND probing AND "finishedAt" IS NULL`) >
    0
  )
}

type Planned = { id: string; tool: Tool; toolCallId?: string; parsed: Parsed }
/** The settings this request runs under, read in the same step that let it in. */
type Admitted = { scenario: Scenario; delivery: Delivery; contract: Contract; faultedBy: string | null }

/** Handles every call in one HTTP request at the same time, as a real backend would. */
export async function handle(token: string, incoming: Incoming, receivedAt: Date, secretGiven?: string | null): Promise<Handling[] | Probe> {
  const session = await openByToken(token)
  if (session.callKey && !sameSecret(session.callKey, secretGiven ?? ''))
    throw new SessionError('no_secret', `This test only accepts calls with its ${SECRET_HEADER} header.`)
  if (session.probing && (await recordConnection(session, incoming)))
    return { probe: incoming.calls.map((c) => ({ toolCallId: c.toolCallId, reply: CONNECTED, status: 200 })) }
  const calls = incoming.calls.map((call): Planned => ({
    id: randomUUID(),
    tool: call.tool,
    toolCallId: call.toolCallId,
    parsed: call.problem
      ? { ok: false, args: {}, outcome: 'bad_request', message: call.problem }
      : parseArgs(call.tool, call.args, session.customerPhone, session.id),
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
  const [admitted] = await callDb().$queryRaw<Admitted[]>`
    WITH admitted AS (
      UPDATE "Session" SET
        used = used + ${calls.length}::int,
        "faultedBy" = COALESCE("faultedBy", CASE WHEN scenario <> 'none' THEN ${booking}::text END)
      WHERE id = ${session.id} AND "finishedAt" IS NULL AND NOT probing AND "callKey" IS NOT DISTINCT FROM ${session.callKey}
        AND used + ${calls.length}::int <= ${MAX_ATTEMPTS}::int
      RETURNING id, scenario, delivery, contract, "faultedBy"
    ), written AS (
      INSERT INTO "Attempt" (id, "sessionId", platform, "conversationId", tool, "toolCallId", args, authenticated, "receivedAt")
      SELECT c.id, admitted.id, ${platform}, ${conversationId ?? null}, c.tool, c."toolCallId", c.args, ${Boolean(session.callKey)}::boolean, ${receivedAt.toISOString()}::timestamptz AT TIME ZONE 'UTC'
      FROM admitted, jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS c(n int, id text, tool text, "toolCallId" text, args jsonb)
      ORDER BY c.n
    )
    SELECT * FROM admitted`
  if (admitted) return admitted
  const now = await callDb().session.findUnique({ where: { id: session.id }, select: { finishedAt: true, probing: true, callKey: true } })
  if (!now) throw new SessionError('not_found', 'This test has been deleted.')
  if (now.finishedAt) throw new SessionError('finished', 'This test is finished. Start a new one.')
  if (now.probing || now.callKey !== session.callKey) throw new SessionError('started', 'The settings of this test have just changed. Send it again.')
  throw new SessionError('full', `A test takes up to ${MAX_ATTEMPTS} requests. Start a new one.`)
}

async function handleOne(session: Session, admitted: Admitted, { id: attemptId, tool, toolCallId, parsed }: Planned): Promise<Handling> {
  const disturbed = admitted.faultedBy === attemptId
  const { hold, slow } = timing(session.origin as Origin)
  const { scenario, delivery, contract } = admitted
  const from = performance.now()
  let result: Result
  try {
    result = parsed.ok
      ? await run(
          { sessionId: session.id, attemptId, contract, timezone: session.timezone, slow: scenario === 'slow_save' },
          tool,
          parsed.args,
          disturbed ? { rollback: scenario === 'unsaved_no_reply', commitDelayMs: scenario === 'slow_save' ? slow : 0 } : {},
        )
      : {
          outcome: parsed.outcome,
          reply: { ok: false, error: parsed.outcome === 'bad_request' ? 'bad_arguments' : parsed.outcome, message: parsed.message },
          status: 422,
        }
    await settle(attemptId, result)
    // How long an ordinary call takes. If this gets near an agent's patience, runs stop being fair.
    if (!disturbed && scenario !== 'slow_save') metrics.time('call', performance.now() - from)
  } catch (error) {
    // The owner deleted the test while this was going on. Nothing broke, and there is nothing left to write to.
    if (await isDeleted(session.id)) throw new SessionError('not_found', 'This test has been deleted.')
    metrics.count('call.broke')
    // Our fault, not the agent's. Writing that down is what stops the run from being judged.
    log.error('call.failed', error, { session: session.id, attempt: attemptId, tool })
    result = BROKEN
    await settle(attemptId, result).catch((again: unknown) => log.error('call.failure_not_recorded', again, { session: session.id, attempt: attemptId }))
    return { attemptId, toolCallId, result }
  }
  const silent = disturbed && scenario !== 'slow_save'
  return { attemptId, toolCallId, result, ...(silent ? { silence: { delivery, holdMs: hold } } : {}) }
}

/** If the database can't even say, it isn't known to be deleted. */
const isDeleted = (id: string) =>
  callDb()
    .session.count({ where: { id } })
    .then(
      (n) => n === 0,
      () => false,
    )

const BROKEN: Result = {
  outcome: 'lostack_error',
  status: 503,
  reply: { ok: false, error: 'lostack', message: 'LostAck itself had a problem. This was not part of the test.' },
}

const settle = (id: string, { outcome, reply, status, bookingId }: Result) =>
  callDb().attempt.update({ where: { id }, data: { settledAt: new Date(), outcome, reply: reply as Prisma.InputJsonObject, status, bookingId } })

export async function closeExchange(ids: string[], end: { answeredAt: Date } | { abandonedAt: Date; answeredAt?: null }, status?: number): Promise<void> {
  await callDb().attempt.updateMany({ where: { id: { in: ids } }, data: { ...end, ...(status ? { status } : {}) } })
}

/** Notes that answers arrived, as told by the other side. Only ones we handed over count, never an error we sent instead, only the first word on each, and never after the report is final. */
async function confirm(session: Prisma.SessionWhereInput, which: Prisma.AttemptWhereInput, by: 'client' | 'platform'): Promise<number> {
  const { count } = await callDb().attempt.updateMany({
    where: { ...which, answeredAt: { not: null }, status: { not: 504 }, confirmedAt: null, session: { ...session, finalisedAt: null } },
    data: { confirmedAt: new Date(), confirmedBy: by },
  })
  return count
}
/** From the agent's own program, by the IDs we sent along. */
export const confirmByClient = (token: string, ids: string[]) => confirm({ token }, { id: { in: ids } }, 'client')
/** From whoever ran the agent, by the IDs its platform gave the calls. One that was used twice can't say which of the two arrived. */
export async function confirmByPlatform(key: string, toolCallIds: string[]): Promise<number> {
  const session = await openByOwner(key)
  const rows = await db().attempt.findMany({ where: { sessionId: session.id, toolCallId: { in: toolCallIds } }, select: { id: true, toolCallId: true } })
  const once = rows.filter((row) => rows.filter((other) => other.toolCallId === row.toolCallId).length === 1)
  return confirm({ id: session.id }, { id: { in: once.map((row) => row.id) } }, 'platform')
}

/** Only before the first request. The count is on the session's own row, so a request being let in right now is seen too. */
async function beforeStart(key: string, data: Prisma.SessionUpdateManyMutationInput): Promise<void> {
  // The version before this one doesn't count, so its requests are looked for as well.
  const { count } = await db().session.updateMany({ where: { ...owned(key), finishedAt: null, used: 0, attempts: { none: {} } }, data })
  if (count === 0) throw new SessionError('started', 'This test has already started. Start a new one to change it.')
}
export const changeSetup = (key: string, setup: Setup) => beforeStart(key, setup)
/** While it's on, calls only prove that they arrive. */
export const checkConnection = (key: string, on: boolean) => beforeStart(key, { probing: on })
/** Asks every call for a second secret, sent in a header instead of the address. */
export const requireSecret = (key: string, on: boolean) => beforeStart(key, { callKey: on ? secret(24) : null })
/** The address agents call. Shown to the owner only. */
export const tokenOf = async (key: string) => (await db().session.findFirstOrThrow({ where: owned(key), select: { token: true } })).token
export const callKeyOf = async (key: string) => (await db().session.findFirst({ where: owned(key), select: { callKey: true } }))?.callKey ?? null

/** Stopping also replaces the address, so a link that was passed on never comes back to life. */
export async function setSharing(key: string, sharing: Sharing): Promise<void> {
  await db().session.updateMany({ where: owned(key), data: { sharing, ...(sharing === 'off' ? { slug: secret(9) } : {}) } })
}

/** Deletes the test, its requests and its bookings, now. */
export async function deleteTest(key: string): Promise<boolean> {
  const { count } = await db().session.deleteMany({ where: owned(key) })
  if (count) log.info('session.deleted', { by: 'owner' })
  return count > 0
}

/** Words copied from a transcript. They are evidence for a person to judge, so they never set a result by themselves. */
export async function addWords(key: string, words: string): Promise<void> {
  await openByOwner(key)
  const { count } = await db().session.updateMany({ where: { ...owned(key), finishedAt: null }, data: { saidWords: storable(words).slice(0, MAX_WORDS) } })
  if (count === 0) throw new SessionError('finished', 'This test is already finished.')
}

/**
 * Closes the test: from here no request is let in. Ones already inside may finish, and the report waits for them.
 * Pressing the button twice, or in two tabs, is fine as long as the answer is the same.
 */
export async function finish(key: string, said: Said | null, source: SaidSource, words?: string): Promise<{ slug: string }> {
  const session = await openByOwner(key)
  const { count } = await db().session.updateMany({
    where: { ...owned(key), finishedAt: null },
    data: {
      finishedAt: new Date(),
      probing: false,
      ...(said ? { said, saidSource: source } : {}),
      ...(words ? { saidWords: storable(words).slice(0, MAX_WORDS) } : {}),
    },
  })
  if (count === 0) {
    const first = await db().session.findUniqueOrThrow({ where: { id: session.id }, select: { said: true } })
    if (first.said !== said) throw new SessionError('finished', 'This test is already finished.')
  }
  // Freezes the report now if everything has ended. If not, the first look after that does.
  await read({ id: session.id })
  return { slug: session.slug }
}

/** Everything, for whoever started the test. Works until the test is deleted. */
export const viewByKey = async (key: string): Promise<SessionView | null> => (looksLikeKey(key) ? read(owned(key)) : null)
/** No more calls or answers are accepted, though the owner can still look. */
export const isExpired = ({ createdAt }: Pick<SessionView, 'createdAt'>) => expired(new Date(createdAt))

/** What anybody with the link may see. It exists only once a test is finished, and only while the owner shares it. */
export async function viewReport(slug: string): Promise<SessionView | null> {
  if (typeof slug !== 'string' || !/^[\w-]{8,40}$/.test(slug)) return null
  const view = await read({ slug })
  if (!view?.finishedAt || view.sharing === 'off' || new Date(view.createdAt) <= daysAgo(KEEP_DAYS)) return null
  return view.sharing === 'full' ? view : redact(view)
}

/**
 * A finished test is judged once, when its last request has ended. After that this returns what was saved then,
 * whatever happens to the rows or to the verifier later.
 */
type Where = { id: string } | { slug: string } | ReturnType<typeof owned>
async function read(where: Where): Promise<SessionView | null> {
  const row = await snapshot(where)
  if (!row) return null
  if (row.report) return fromReport(row, row.report as unknown as Report)

  const evidence = evidenceOf(row, new Date())
  const verdict = verify(evidence)
  if (!row.finishedAt || verdict.overall === 'settling') return toView(row, evidence, verdict, null)

  const finalisedAt = new Date()
  const report: Report = { evidence: { ...evidence, now: evidence.now.toISOString() }, verdict }
  const { count } = await db().session.updateMany({
    where: { id: row.id, finalisedAt: null },
    data: { finalisedAt, report: report as unknown as Prisma.InputJsonObject },
  })
  if (count) {
    metrics.count(`final.${verdict.overall}`)
    log.info('session.finalised', {
      session: row.id,
      outcome: verdict.outcome,
      attempts: row.attempts.length,
      bookings: row.bookings.length,
      verifier: verdict.version,
    })
    return toView(row, evidence, verdict, finalisedAt)
  }
  // Somebody else finalised it a moment earlier. Theirs is the report.
  const { report: first, finalisedAt: firstAt } = await db().session.findUniqueOrThrow({ where: { id: row.id }, select: { report: true, finalisedAt: true } })
  return fromReport({ ...row, finalisedAt: firstAt }, first as unknown as Report)
}

/** Everything the verdict was reached from, so anybody can reach it again with the same version. */
export type Report = { evidence: Omit<Evidence, 'now'> & { now: string }; verdict: Verdict }
type Row = Session & { attempts: Attempt[]; bookings: Booking[] }

/** Records and trace from one read-only snapshot, so the verifier can't see half of a change or make one. */
const snapshot = (where: Where): Promise<Row | null> =>
  db().$transaction(
    async (tx) => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`
      return tx.session.findFirst({ where, include: { attempts: { orderBy: { seq: 'asc' } }, bookings: { orderBy: { insertedAt: 'asc' } } } })
    },
    { isolationLevel: 'RepeatableRead' },
  )

function evidenceOf(row: Row, now: Date): Evidence {
  return {
    setup: { scenario: row.scenario as Scenario, delivery: row.delivery as Delivery, contract: row.contract as Contract },
    intent: { name: row.customerName, phone: row.customerPhone, date: row.slotDate, time: row.slotTime, timezone: row.timezone },
    attempts: noticeMovingOn(
      row.attempts.map((a) => toAttempt(a, row.faultedBy)),
      row.timeoutMs ?? timing(row.origin as Origin).timeout,
    ),
    bookings: row.bookings.map(toBooking),
    said: { label: row.said as Said | null, source: row.saidSource as SaidSource | null, words: row.saidWords },
    connected: Boolean((row.connections as Connections).book),
    now,
  }
}

const fromReport = (row: Row, { evidence, verdict }: Report) => toView(row, { ...evidence, now: new Date(evidence.now) }, verdict, row.finalisedAt)

const toView = (row: Row, { setup, intent, attempts, bookings, said }: Evidence, verdict: Verdict, finalisedAt: Date | null): SessionView => ({
  slug: row.slug,
  origin: row.origin as Origin,
  setup,
  intent,
  said,
  sharing: row.sharing as Sharing,
  connections: row.connections as Connections,
  probing: row.probing,
  secretHeader: Boolean(row.callKey),
  attempts: [...attempts],
  bookings: [...bookings],
  createdAt: row.createdAt.toISOString(),
  finishedAt: iso(row.finishedAt),
  finalisedAt: iso(finalisedAt),
  verdict,
})

const iso = (date: Date | null) => date?.toISOString() ?? null

const toBooking = ({ id, attemptId, name, phone, date, time, insertedAt, cancelledAt }: Booking): BookingRow => ({
  id,
  attemptId,
  name,
  phone,
  date,
  time,
  insertedAt: insertedAt.toISOString(),
  cancelledAt: iso(cancelledAt),
})

const toAttempt = (a: Attempt, faultedBy: string | null): AttemptRow => ({
  id: a.id,
  platform: a.platform as Platform,
  toolCallId: a.toolCallId,
  conversationId: a.conversationId,
  authenticated: a.authenticated,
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
  confirmedAt: iso(a.confirmedAt),
  confirmedBy: a.confirmedBy as AttemptRow['confirmedBy'],
  movedOnAt: null,
  faulted: a.id === faultedBy,
})
