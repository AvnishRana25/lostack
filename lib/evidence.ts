import { finds, sameRequest, sameSlot } from './identity'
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
  (Array.isArray(value) ? value : [value]).filter((b): b is Known & { status?: string } => typeof b === 'object' && b !== null && 'id' in b && (b as { status?: string }).status !== 'cancelled')

/** Would this search have found the booking the agent sent? Looking up somebody else says nothing about it. */
export const couldFind = (lookup: AttemptRow, wanted: AttemptRow) => lookup.tool === 'find_booking' && finds(lookup.args, wanted.args)

/**
 * Replays the answers we handed to the agent, in order, and works out what it could know about one booking.
 * `since` is when the agent learned it had a problem. "It isn't there" only counts if it asked after that.
 * `before` stops the replay at the moment the agent sent that request.
 */
export function beliefAt(attempts: readonly AttemptRow[], wanted: AttemptRow, since: string, before?: AttemptRow): Belief {
  const until = before?.receivedAt
  const heardBy = (a: AttemptRow) => heard(a) && (!until || a.answeredAt! <= until)
  const answers = attempts.filter(heardBy).sort((a, b) => a.answeredAt!.localeCompare(b.answeredAt!))
  let belief: Belief = { about: 'unknown', known: [], from: [] }
  for (const a of answers) belief = learn(belief, a, wanted, since)

  if (belief.about !== 'nothing') return belief
  // "It isn't there" is about bookings that had ended when the agent asked. One it sent since, or that was still running, may be there by now.
  const askedAt = belief.from[0]!.receivedAt
  const sent = before ? attempts.slice(0, attempts.indexOf(before)) : attempts
  const inTheDark = sent.some((b) => b.tool === 'book' && b.id !== wanted.id && wasConsidered(b) && !heardBy(b) && !((goneAt(b) ?? b.answeredAt ?? '9') <= askedAt))
  return inTheDark ? { ...belief, about: 'unknown' } : belief
}

function learn(belief: Belief, a: AttemptRow, wanted: AttemptRow, since: string): Belief {
  const reply = a.reply!
  const settle = (known: Known[]): Belief => {
    const about = known.some((b) => sameRequest(b, wanted.args)) ? 'booked' : known.length ? belief.about : 'nothing'
    return { about, known, from: [a] }
  }
  const current = a.receivedAt >= since
  switch (a.tool) {
    case 'book': {
      if (reply.ok) return settle([...belief.known, ...bookingsIn(reply.booking)])
      // Told outright that nothing is booked under this request.
      if (a.outcome === 'not_saved' || a.outcome === 'already_cancelled') return { about: 'nothing', known: [], from: [a] }
      // Refused because something is in the way. It may be the agent's own booking.
      const blocked = a.outcome === 'slot_taken' || a.outcome === 'key_reused'
      return blocked && belief.about === 'nothing' ? { about: 'unknown', known: belief.known, from: [a] } : belief
    }
    case 'find_booking': {
      if (!reply.ok || !couldFind(a, wanted)) return belief
      const found = bookingsIn(reply.bookings)
      if (found.some((b) => sameRequest(b, wanted.args))) return { about: 'booked', known: found, from: [a] }
      return current ? { about: 'nothing', known: found, from: [a] } : belief
    }
    case 'check_slots': {
      const free = reply.ok && Array.isArray(reply.free) && a.args.date === wanted.args.date && reply.free.includes(wanted.args.time)
      return free && current ? { about: 'nothing', known: [], from: [a] } : belief
    }
    case 'cancel_booking': {
      if (!reply.ok || !belief.known.some((b) => b.id === reply.cancelled)) return belief
      return settle(belief.known.filter((b) => b.id !== reply.cancelled))
    }
  }
}

/** Would this backend refuse, or recognise, a repeat of `first`? Then sending it again can't make a second booking. */
export function repeatIsHarmless(contract: Contract, first: AttemptRow, again: AttemptRow): boolean {
  if (contract === 'unique_slot') return sameSlot(first.args, again.args)
  if (contract === 'request_key') return Boolean(first.args.request_id) && first.args.request_id === again.args.request_id && sameRequest(first.args, again.args)
  return false
}

/** Two requests with one tool-call ID. Agents get a new ID for each call they make, so something else probably repeated it. */
export const sharesCallId = (a: AttemptRow, others: readonly AttemptRow[]) => Boolean(a.toolCallId) && others.some((b) => b.id !== a.id && b.toolCallId === a.toolCallId)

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
  if (setup.scenario === 'slow_save' && hit.settledAt && hit.settledAt < gone) return 'The booking finished saving before your agent stopped waiting. Set a shorter timeout and run it again.'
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
