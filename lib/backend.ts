import { randomBytes } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { digits, OPEN_TIMES, type Args } from './actions'
import { bookingDb, db } from './db'
import type { Booking, Prisma } from './generated/prisma/client'
import type { Contract, Outcome, Reply, Tool } from './types'

export type Result = { outcome: Outcome; reply: Reply; status: number; bookingId?: string }
type Work = { sessionId: string; attemptId: string; contract: Contract; timezone: string }
/** `rollback` does the work and then throws it away. `commitDelayMs` keeps the transaction open before committing. */
export type Disturbance = { rollback?: boolean; commitDelayMs?: number }

const TX_LIMIT_MS = 25_000

/** The booking system under the test. Its duplicates and refusals come from Postgres, not from us. */
export async function run(work: Work, tool: Tool, args: Args, disturbance: Disturbance = {}): Promise<Result> {
  if (tool === 'check_slots') return checkSlots(work, args.date!)
  if (tool === 'find_booking') return findBooking(work, args)
  if (tool === 'cancel_booking') return cancel(work, args.booking_id!)
  return book(work, args, disturbance)
}

async function book(work: Work, args: Args, { rollback, commitDelayMs = 0 }: Disturbance): Promise<Result> {
  const { sessionId, attemptId, contract } = work
  const { date, time, name, phone, request_id: requestKey } = args as { date: string; time: string; name: string; phone?: string; request_id?: string }
  const id = `bk_${randomBytes(4).toString('hex')}`
  try {
    return await bookingDb().$transaction(
      async (tx) => {
        // Read committed: an earlier booking that is still being saved is invisible to this check.
        if (contract === 'checks_first' && (await tx.booking.count({ where: { sessionId, date, time, cancelledAt: null } })) > 0) return taken
        // The unique rules live in the database. A second insert waits for the first transaction, then fails.
        const saved = await tx.booking.create({
          data: {
            id, sessionId, attemptId, name, date, time,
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
    if (!isUniqueViolation(error)) throw error
    if (contract === 'unique_slot') return taken
    const first = await db().booking.findFirstOrThrow({ where: { sessionId, requestKey } })
    if (first.date !== date || first.time !== time || first.name !== name) {
      return { outcome: 'key_reused', reply: refusal('key_reused', 'That request ID was already used for a different booking.'), status: 409 }
    }
    return { outcome: 'already_saved', reply: { ok: true, booking: publicView(first), repeated: true }, status: 200, bookingId: first.id }
  }
}

async function checkSlots({ sessionId, timezone }: Work, date: string): Promise<Result> {
  const booked = await db().booking.findMany({ where: { sessionId, date, cancelledAt: null }, select: { time: true } })
  const busy = new Set(booked.map((b) => b.time))
  return { outcome: 'read', reply: { ok: true, date, timezone, free: OPEN_TIMES.filter((t) => !busy.has(t)) }, status: 200 }
}

async function findBooking({ sessionId }: Work, { name, phone }: Args): Promise<Result> {
  const active = await db().booking.findMany({ where: { sessionId, cancelledAt: null }, orderBy: { insertedAt: 'asc' } })
  const found = active.filter(
    (b) => (phone && b.phone && digits(phone) === digits(b.phone)) || (name && b.name.toLowerCase() === name.toLowerCase()),
  )
  return { outcome: 'read', reply: { ok: true, bookings: found.map(publicView) }, status: 200 }
}

async function cancel({ sessionId }: Work, id: string): Promise<Result> {
  const { count } = await db().booking.updateMany({
    where: { id, sessionId, cancelledAt: null },
    data: { cancelledAt: new Date(), slotLock: null },
  })
  return count
    ? { outcome: 'cancelled', reply: { ok: true, cancelled: id }, status: 200, bookingId: id }
    : { outcome: 'not_found', reply: refusal('not_found', 'No active booking has that ID.'), status: 404 }
}

class RolledBack extends Error {}
const refusal = (error: string, message: string): Reply => ({ ok: false, error, message })
const taken: Result = { outcome: 'slot_taken', reply: refusal('slot_taken', 'That slot is already booked. Nothing new was saved.'), status: 409 }
const publicView = ({ id, date, time, name, phone }: Booking) => ({ id, date, time, name, ...(phone ? { phone } : {}) })
const isUniqueViolation = (error: unknown): error is Prisma.PrismaClientKnownRequestError => (error as { code?: string })?.code === 'P2002'
