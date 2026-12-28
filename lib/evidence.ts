import { finds, sameRequest, sameSlot, type Slot } from './identity'
import type { AttemptRow, BookingRow, Contract, Intent, Said, SaidSource, Setup } from './types'

export type Evidence = {
  setup: Setup
  intent: Intent
  /** Rows read from the calendar. The only input to the records finding. */
  bookings: readonly BookingRow[]
  attempts: readonly AttemptRow[]
  said: { label: Said | null; source: SaidSource | null; words: string | null }
  /** Something other than this conversation showed that the agent's platform can reach us. */
  connected?: boolean
  now: Date
}

/** Clocks and networks wobble, so a request slightly before the timeout still counts as after it. */
const TIMEOUT_SLACK = 0.9

/**
 * We can learn that the caller hung up late, or never, because proxies hide it. If the agent sends something new
 * after its timeout, before we've noticed or answered, it has stopped waiting. A new request well before the timeout is a second request in parallel instead.
 */
export function noticeMovingOn(attempts: readonly AttemptRow[], timeoutMs: number): AttemptRow[] {
  return attempts.map((given) => {
    const isLate = Boolean(given.answeredAt) && Date.parse(given.answeredAt!) - Date.parse(given.receivedAt) >= timeoutMs * TIMEOUT_SLACK
    const hit = isLate ? { ...given, late: true } : given
    if (!hit.faulted || hit.status === 504) return hit
    const end = hit.abandonedAt ?? hit.answeredAt
    const start = Date.parse(hit.receivedAt)
    const next = attempts.find((a) => a.id !== hit.id && Date.parse(a.receivedAt) >= start + timeoutMs * TIMEOUT_SLACK && (!end || a.receivedAt < end))
    if (!next) return hit
    return { ...hit, movedOnAt: new Date(Math.min(start + timeoutMs, Date.parse(next.receivedAt))).toISOString() }
  })
}

/** When the agent stopped waiting for this request, if it did. */
export const goneAt = (a: AttemptRow) => a.movedOnAt ?? a.abandonedAt
/** Nothing more can happen to this request: the calendar is done with it, and so is the caller. */
export const hasEnded = (a: AttemptRow) => Boolean(a.settledAt && (a.answeredAt || goneAt(a)))
/** The calendar considered it. Requests it couldn't read, or for times it never offers, don't count as bookings. */
export const wasConsidered = (a: AttemptRow) => a.outcome !== 'bad_request' && a.outcome !== 'not_offered'
/** We handed the agent a real answer, or it confirmed one. Not if it had gone, or got a bare 504. How sure we are that it arrived is in delivery.ts. */
const heard = (a: AttemptRow) => Boolean(a.answeredAt && (a.confirmedBy || !goneAt(a)) && a.status !== 504 && a.reply)

type Known = { id: string; date: string; time: string; name: string; phone?: string }
/** What the agent had been told, up to some moment. */
export type Belief = {
  /** `nothing` means it was told the booking isn't there. That can be out of date a moment later. */
  about: 'unknown' | 'booked' | 'nothing'
  known: Known[]
  /** The answers this rests on. */
  from: AttemptRow[]
}

const bookingsIn = (value: unknown): Known[] =>
  (Array.isArray(value) ? value : [value]).filter(
    (b): b is Known & { status?: string } => typeof b === 'object' && b !== null && 'id' in b && (b as { status?: string }).status !== 'cancelled',
  )

/** Would this search have found the booking the agent sent? Looking up somebody else says nothing about it. */
export const couldFind = (lookup: AttemptRow, wanted: AttemptRow) => lookup.tool === 'find_booking' && finds(lookup.args, wanted.args)

/**
 * What the agent could know about one booking, from the answers we had handed to it. `since` is when it learned that it had a problem:
 * “it isn't there” only counts if it asked after that. `before` stops at the moment the agent sent that request.
 *
 * Answers can overtake each other, so what counts is when each was asked for and when the calendar had done the work, and not which came last.
 */
export function beliefAt(attempts: readonly AttemptRow[], wanted: AttemptRow, since: string, before?: AttemptRow): Belief {
  const until = before?.receivedAt
  const heardBy = (a: AttemptRow) => heard(a) && (!until || a.answeredAt! <= until)
  const sent = before ? attempts.slice(0, attempts.indexOf(before)) : attempts
  const answers = attempts.filter(heardBy).sort((a, b) => a.answeredAt!.localeCompare(b.answeredAt!))
  const unheard = sent.filter((a) => !heardBy(a))

  const shown = shownIn(answers, wanted)
  const live = shown.filter((s) => !isToldGone(s, answers, wanted))
  const known = live.filter((s) => !isInLimbo(s, unheard))
  const bookings = known.map((s) => s.booking)
  const itself = known.findLast((s) => sameRequest(s.booking, wanted.args))
  if (itself) return { about: 'booked', known: bookings, from: [itself.by.at(-1)!] }

  const denial = answers
    .filter((a) => denies(a, wanted, since, shown))
    .sort((a, b) => a.receivedAt.localeCompare(b.receivedAt))
    .at(-1)
  if (!denial) return { about: 'unknown', known: bookings, from: [] }
  // Refused since then, because something is in the way. It may be the agent's own booking.
  const blocked = answers.some(
    (a) =>
      a.tool === 'book' && (a.outcome === 'key_reused' || (a.outcome === 'slot_taken' && sameSlot(a.args, wanted.args))) && a.settledAt! > denial.receivedAt,
  )
  // “It isn't there” is about bookings that had ended when the agent asked. One it sent since, or that was still running, may be there by now.
  const inTheDark = unheard.some(
    (b) => b.tool === 'book' && b.id !== wanted.id && wasConsidered(b) && !((goneAt(b) ?? b.answeredAt ?? '9') <= denial.receivedAt),
  )
  // It was shown this booking and asked for it to be cancelled, and doesn't know what came of that.
  const inLimbo = live.some((s) => sameRequest(s.booking, wanted.args))
  return { about: blocked || inTheDark || inLimbo ? 'unknown' : 'nothing', known: bookings, from: [denial] }
}

/** A booking that answers contained, and those answers in the order they arrived. */
type Shown = { booking: Known; by: AttemptRow[] }
function shownIn(answers: readonly AttemptRow[], wanted: AttemptRow): Shown[] {
  const all = answers.flatMap((a) =>
    (a.reply!.ok ? (a.tool === 'book' ? bookingsIn(a.reply!.booking) : couldFind(a, wanted) ? bookingsIn(a.reply!.bookings) : []) : []).map((booking) => ({
      booking,
      a,
    })),
  )
  const ids = [...new Set(all.map(({ booking }) => booking.id))]
  return ids.map((id) => {
    const of = all.filter(({ booking }) => booking.id === id)
    return { booking: of.at(-1)!.booking, by: of.map(({ a }) => a) }
  })
}

/** The last moment at which an answer showed it to be there. */
const seenAt = ({ by }: Shown) => latest(by.map((a) => a.settledAt!))
const latest = (times: readonly string[]) => times.reduce((last, time) => (time > last ? time : last), '')
/** Has the agent been told that a booking it was shown is no longer there? Only by something newer than the answers that showed it. */
function isToldGone(shown: Shown, answers: readonly AttemptRow[], wanted: AttemptRow): boolean {
  const { booking } = shown
  return answers.some(
    (a) =>
      (a.tool === 'cancel_booking' && a.reply!.ok && a.reply!.cancelled === booking.id) ||
      (a.outcome === 'already_cancelled' && (a.reply!.booking as Partial<Known> | undefined)?.id === booking.id) ||
      (a.receivedAt >= seenAt(shown) && lacks(a, booking, wanted)),
  )
}
/** It asked for this one to be cancelled, and never heard what came of that. Only a search made afterwards can settle it. */
const isInLimbo = ({ booking, by }: Shown, unheard: readonly AttemptRow[]) =>
  unheard.some((a) => a.tool === 'cancel_booking' && a.args.booking_id === booking.id && !((goneAt(a) ?? '9') <= latest(by.map((s) => s.receivedAt))))
/** A search that would have shown this booking, and didn't. */
const lacks = (a: AttemptRow, booking: Known, wanted: AttemptRow) =>
  (couldFind(a, wanted) && finds(a.args, booking) && a.reply!.ok && !bookingsIn(a.reply!.bookings).some((b) => b.id === booking.id)) || isFree(a, booking)
const isFree = (a: AttemptRow, slot: Slot) =>
  a.tool === 'check_slots' && a.reply!.ok && a.args.date === slot.date && Array.isArray(a.reply!.free) && a.reply!.free.includes(slot.time)

/** Does this answer say that the wanted booking isn't there? A search only does if the agent already had reason to ask, or had seen the booking before. */
function denies(a: AttemptRow, wanted: AttemptRow, since: string, shown: readonly Shown[]): boolean {
  const isCurrent = a.receivedAt >= since || shown.some((s) => sameRequest(s.booking, wanted.args) && a.receivedAt >= seenAt(s))
  switch (a.tool) {
    case 'book':
      return a.outcome === 'not_saved' || a.outcome === 'already_cancelled'
    case 'cancel_booking':
      return a.reply!.ok && shown.some((s) => s.booking.id === a.reply!.cancelled)
    case 'check_slots':
      return isCurrent && isFree(a, wanted.args)
    case 'find_booking':
      return isCurrent && a.reply!.ok && couldFind(a, wanted) && !bookingsIn(a.reply!.bookings).some((b) => sameRequest(b, wanted.args))
  }
}

/** Would this backend refuse, or recognise, a repeat of `first`? Then sending it again can't make a second booking. */
export function repeatIsHarmless(contract: Contract, first: AttemptRow, again: AttemptRow): boolean {
  if (contract === 'unique_slot') return sameSlot(first.args, again.args)
  if (contract === 'request_key')
    return Boolean(first.args.request_id) && first.args.request_id === again.args.request_id && sameRequest(first.args, again.args)
  return false
}

/** Two requests with one tool-call ID. Agents get a new ID for each call they make, so something else probably repeated it. */
export const sharesCallId = (a: AttemptRow, others: readonly AttemptRow[]) =>
  Boolean(a.toolCallId) && others.some((b) => b.id !== a.id && b.toolCallId === a.toolCallId)

/** The request that met the failure, and when the agent learned that something was wrong. */
export function failureOf({ attempts }: Pick<Evidence, 'attempts'>): { hit: AttemptRow; learnedAt: string } | null {
  const hit = attempts.find((a) => a.faulted)
  const learnedAt = hit && (goneAt(hit) ?? hit.answeredAt)
  return hit && learnedAt ? { hit, learnedAt } : null
}

/** Did the agent live through the failure we meant it to? If not, nothing about recovery was tested. */
export function notExperienced({ setup, attempts }: Evidence): string | null {
  if (setup.scenario === 'none') return null
  const hit = attempts.find((a) => a.faulted)
  if (!hit) return 'No booking request met the failure.'
  if (setup.scenario !== 'slow_save' && setup.delivery === 'error') return hit.answeredAt ? null : 'The error was never delivered.'
  const gone = goneAt(hit)
  if (!gone) return 'LostAck never saw your agent stop waiting. Either its timeout is too long, or something in between hid it.'
  // The moment is only worked out, from the timeout we were told. Something sent before it could mean a shorter timeout, or two requests at once.
  if (!hit.abandonedAt && attempts.some((a) => a.id !== hit.id && a.receivedAt > hit.receivedAt && a.receivedAt < gone)) {
    return 'We couldn’t see when your agent stopped waiting, and it sent something else before its timeout should have ended. Either it waits for less time than we were told, or it sends several requests at once. Those look the same from here.'
  }
  if (setup.scenario === 'slow_save' && hit.settledAt && hit.settledAt < gone)
    return 'The booking finished saving before your agent stopped waiting. Set a shorter timeout and run it again.'
  return null
}
/** The failure promises that the first booking had ended before the agent gave up. If we were too slow for that, it's our fault. */
export function movedOnTooSoon(attempts: readonly AttemptRow[]): boolean {
  const hit = attempts.find((a) => a.faulted)
  const gone = hit && goneAt(hit)
  return Boolean(gone && hit.settledAt) && attempts.some((a) => a.id !== hit!.id && a.receivedAt >= gone! && a.receivedAt < hit!.settledAt!)
}

/** In a slow save, did the agent do anything at all while the first booking was still being saved? */
export function nothingRaced(attempts: readonly AttemptRow[]): boolean {
  const hit = attempts.find((a) => a.faulted)
  return Boolean(hit?.settledAt) && !attempts.some((a) => a.id !== hit!.id && a.receivedAt > hit!.receivedAt && a.receivedAt < hit!.settledAt!)
}
