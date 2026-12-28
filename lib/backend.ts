import { randomBytes } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { OPEN_TIMES, type Args } from './actions'
import { callDb, slowDb } from './db'
import type { Booking } from './generated/prisma/client'
import { finds, sameRequest } from './identity'
import type { Contract, Outcome, Reply, Tool } from './types'

export type Result = { outcome: Outcome; reply: Reply; status: number; bookingId?: string }
type Work = {
  sessionId: string
  attemptId: string
  contract: Contract
  timezone: string
  /** Somewhere in this test a save is slow, so its bookings may wait for each other for seconds. */
  slow?: boolean
}
/** `rollback` does the work and then throws it away. `commitDelayMs` keeps the transaction open before it ends. */
export type Disturbance = { rollback?: boolean; commitDelayMs?: number }

export const TX_LIMIT_MS = 25_000

/** The booking system under the test. Its duplicates and refusals come from Postgres, not from us. */
export async function run(work: Work, tool: Tool, args: Args, disturbance: Disturbance = {}): Promise<Result> {
  if (tool === 'check_slots') return checkSlots(work, args.date!)
  if (tool === 'find_booking') return findBooking(work, args)
  if (tool === 'cancel_booking') return cancel(work, args.booking_id!)
  return book(work, args, disturbance)
}

async function book(work: Work, args: Args, { rollback, commitDelayMs = 0 }: Disturbance): Promise<Result> {
  const { sessionId, attemptId, contract, slow } = work
  const { date, time, name, phone, request_id: requestKey } = args as { date: string; time: string; name: string; phone?: string; request_id?: string }
  const id = `bk_${randomBytes(6).toString('hex')}`
  try {
    return await (slow ? slowDb() : callDb()).$transaction(
      async (tx) => {
        // Read committed: an earlier booking that is still being saved is invisible to this check.
        if (contract === 'checks_first' && (await tx.booking.count({ where: { sessionId, date, time, cancelledAt: null } })) > 0) return taken
        // The unique rules live in the database. A second insert waits for the first transaction, then fails.
        const saved = await tx.booking.create({
          data: {
            id,
            sessionId,
            attemptId,
            name,
            date,
            time,
            phone: phone ?? null,
            requestKey: contract === 'request_key' ? (requestKey ?? null) : null,
            slotLock: contract === 'unique_slot' ? `${date} ${time}` : null,
          },
        })
        if (commitDelayMs) await wait(commitDelayMs)
        if (rollback) throw new RolledBack()
        return { outcome: 'saved', reply: { ok: true, booking: publicView(saved) }, status: 200, bookingId: id } satisfies Result
      },
      { timeout: TX_LIMIT_MS, maxWait: 5_000 },
    )
  } catch (error) {
    if (error instanceof RolledBack) return { outcome: 'not_saved', reply: refusal('server_error', 'The calendar failed. Nothing was saved.'), status: 500 }
    // Only these two rules mean "you've booked this already". Anything else is a fault of ours, and must not look like one.
    const rule = brokenRule(error)
    if (rule === SLOT_RULE) return taken
    if (rule === KEY_RULE && requestKey) return repeated(sessionId, requestKey, { date, time, name, phone })
    throw error
  }
}

/** The request ID was used before. What it made then and whether that still stands are two different things. */
async function repeated(sessionId: string, requestKey: string, asked: Parameters<typeof sameRequest>[1]): Promise<Result> {
  const first = await callDb().booking.findFirstOrThrow({ where: { sessionId, requestKey } })
  if (!sameRequest(first, asked)) {
    return {
      outcome: 'key_reused',
      reply: refusal('key_reused', 'That request ID was already used for a different booking. Nothing new was saved.'),
      status: 409,
    }
  }
  if (first.cancelledAt) {
    const message = `That request made booking ${first.id}, which has been cancelled since. This request books nothing. To book again, use a new request ID.`
    return { outcome: 'already_cancelled', reply: { ...refusal('already_cancelled', message), booking: publicView(first) }, status: 409, bookingId: first.id }
  }
  return { outcome: 'already_saved', reply: { ok: true, booking: publicView(first), repeated: true }, status: 200, bookingId: first.id }
}

async function checkSlots({ sessionId, timezone }: Work, date: string): Promise<Result> {
  const booked = await callDb().booking.findMany({ where: { sessionId, date, cancelledAt: null }, select: { time: true } })
  const busy = new Set(booked.map((b) => b.time))
  return { outcome: 'read', reply: { ok: true, date, timezone, free: OPEN_TIMES.filter((t) => !busy.has(t)) }, status: 200 }
}

/** A test is about one booking. More than this many only help somebody who wants to fill the database. */
const MOST_FOUND = 10
async function findBooking({ sessionId }: Work, { name, phone }: Args): Promise<Result> {
  const active = await callDb().booking.findMany({ where: { sessionId, cancelledAt: null }, orderBy: { insertedAt: 'asc' } })
  const found = active.filter((b) => finds({ name, phone }, b)).slice(0, MOST_FOUND)
  const halfRight = found.length === 0 && name && phone && active.some((b) => finds({ name }, b) || finds({ phone }, b))
  return {
    outcome: 'read',
    status: 200,
    reply: {
      ok: true,
      bookings: found.map(publicView),
      ...(halfRight ? { note: 'No booking has both that name and that phone number. One of them matches. Check the details.' } : {}),
    },
  }
}

async function cancel({ sessionId }: Work, id: string): Promise<Result> {
  const { count } = await callDb().booking.updateMany({
    where: { id, sessionId, cancelledAt: null },
    data: { cancelledAt: new Date(), slotLock: null },
  })
  return count
    ? { outcome: 'cancelled', reply: { ok: true, cancelled: id }, status: 200, bookingId: id }
    : { outcome: 'not_found', reply: refusal('not_found', 'No active booking has that ID.'), status: 404 }
}

class RolledBack extends Error {}
const refusal = (error: string, message: string) => ({ ok: false, error, message }) as const
const taken: Result = { outcome: 'slot_taken', reply: refusal('slot_taken', 'That slot is already booked. Nothing new was saved.'), status: 409 }
const publicView = ({ id, date, time, name, phone, cancelledAt }: Booking) => ({
  id,
  status: cancelledAt ? 'cancelled' : 'active',
  date,
  time,
  name,
  ...(phone ? { phone } : {}),
})

const SLOT_RULE = 'Booking_sessionId_slotLock_key'
const KEY_RULE = 'Booking_sessionId_requestKey_key'
/** Which unique rule Postgres says was broken. `tests/db/backend.test.ts` breaks each one to check this still finds it. */
export function brokenRule(error: unknown): string | undefined {
  const { code, meta } = error as { code?: string; meta?: { driverAdapterError?: { cause?: { constraint?: { index?: string } } } } }
  return code === 'P2002' ? meta?.driverAdapterError?.cause?.constraint?.index : undefined
}
