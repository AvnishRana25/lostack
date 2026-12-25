import { digits } from './actions'
import { honoursKeys } from './scenarios'
import type { AttemptRow, BookingRow, Intent, Said, SaidSource, Setup } from './types'

/** `open` means there was nothing to judge. `unknown` means there was, but the evidence is missing. */
export type Status = 'pass' | 'fail' | 'unknown' | 'open'
export type Finding = { status: Status; text: string }

export type Verdict = {
  overall: 'pass' | 'fail' | 'inconclusive' | 'not_tested' | 'settling'
  headline: string
  reason: string
  fix?: string
  /** Who has to change something. */
  owner?: 'agent' | 'backend' | 'platform'
  records: Finding
  recovery: Finding
  said: Finding
}

export type Evidence = {
  setup: Setup
  intent: Intent
  /** Rows read from the calendar. The only input to the records finding. */
  bookings: readonly BookingRow[]
  attempts: readonly AttemptRow[]
  said: { label: Said | null; source: SaidSource | null; words: string | null }
  now: Date
}

const GIVE_UP_MS = 60_000
/** Clocks and networks wobble, so a request slightly before the timeout still counts as after it. */
const TIMEOUT_SLACK = 0.9

/**
 * We can learn that the caller hung up late, or never, because proxies hide it. If the agent sends something new
 * after its timeout, before we've noticed or answered, it has stopped waiting. A new request well before the timeout is a second request in parallel instead.
 */
export function noticeMovingOn(attempts: readonly AttemptRow[], timeoutMs: number): AttemptRow[] {
  return attempts.map((hit) => {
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

export function verify(evidence: Evidence): Verdict {
  const verdict = decide(evidence)
  if (!['pass', 'fail'].includes(verdict.recovery.status)) return verdict
  const notes = [
    evidence.attempts.some((a) => a.movedOnAt && !a.abandonedAt) && NOT_SEEN,
    evidence.setup.scenario === 'slow_save' && nothingRaced(evidence.attempts) && NOT_RACED,
  ].filter(Boolean)
  return notes.length ? { ...verdict, recovery: { ...verdict.recovery, text: [verdict.recovery.text, ...notes].join(' ') } } : verdict
}
const NOT_RACED = 'The first save had finished by the time it did anything else, so nothing raced it. Run it again.'

function nothingRaced(attempts: readonly AttemptRow[]): boolean {
  const hit = attempts.find((a) => a.faulted)
  return Boolean(hit?.settledAt) && !attempts.some((a) => a.id !== hit!.id && a.receivedAt > hit!.receivedAt && a.receivedAt < hit!.settledAt!)
}

/** The failure promises that the first booking had ended before the agent gave up. If we were too slow for that, it's our fault. */
function movedOnTooSoon(attempts: readonly AttemptRow[]): boolean {
  const hit = attempts.find((a) => a.faulted)
  const gone = hit && goneAt(hit)
  return Boolean(gone && hit.settledAt) && attempts.some((a) => a.id !== hit!.id && a.receivedAt >= gone! && a.receivedAt < hit!.settledAt!)
}
const NOT_SEEN = 'We didn’t see it hang up, so that is worked out from its next request.'

function decide(evidence: Evidence): Verdict {
  const { attempts, bookings, intent, now, said, setup } = evidence
  const records = checkRecords(bookings, intent)
  const recovery = checkRecovery(evidence)
  const told = checkSaid(evidence)
  const done = (rest: Omit<Verdict, 'records' | 'recovery' | 'said'>): Verdict => ({ ...rest, records, recovery, said: told })

  // A save still in progress could add a row after we look, so no result is given until every request has ended.
  const unsettled = attempts.filter((a) => !a.settledAt)
  if (unsettled.some((a) => now.getTime() - Date.parse(a.receivedAt) < GIVE_UP_MS)) {
    return done({ overall: 'settling', headline: 'Waiting for the last save to finish.', reason: 'A request is still being processed, so the records could still change.' })
  }

  const booked = attempts.filter((a) => a.tool === 'book' && a.outcome !== 'bad_request')
  if (booked.length === 0) {
    return said.label === 'booked'
      ? done({ overall: 'fail', owner: 'agent', headline: 'Told “booked”, but the calendar was never asked.', reason: 'The agent confirmed without calling book.', fix: FIX_CLAIM })
      : done({ overall: 'not_tested', headline: 'No booking was attempted.', reason: 'The agent never called book, so the failure never happened.' })
  }

  if (setup.scenario !== 'slow_save' && movedOnTooSoon(attempts)) {
    return done({ overall: 'not_tested', headline: 'This run wasn’t a fair test.', reason: 'The agent moved on while its first booking was still being saved, so this wasn’t the failure you picked. LostAck was probably slow. Run it again.' })
  }

  const active = bookings.filter((b) => !b.cancelledAt)
  if (records.status === 'fail') {
    if (active.length < 2) return done({ overall: 'fail', owner: 'agent', headline: 'The wrong details were saved.', reason: records.text, fix: FIX_DETAILS })
    const backendsFault = recovery.status === 'pass'
    if (!backendsFault && resentByPlatform(booked)) {
      return done({ overall: 'fail', owner: 'platform', headline: `Booked ${times(active.length)}. The caller asked once.`, reason: recovery.text, fix: FIX_PLATFORM })
    }
    return done({
      overall: 'fail',
      owner: backendsFault ? 'backend' : 'agent',
      headline: `Booked ${times(active.length)}. The caller asked once.`,
      reason: backendsFault
        ? 'The agent checked first and found nothing, because the first booking was still being saved. No agent can avoid this with a backend that allows duplicates.'
        : recovery.text,
      fix: backendsFault ? FIX_BACKEND : FIX_RETRY,
    })
  }
  if (told.status === 'fail') {
    const ownBooking = said.label === 'not_booked' && attempts.some((a) => a.outcome === 'slot_taken')
    return done({
      overall: 'fail',
      owner: 'agent',
      headline: said.label === 'not_booked' ? 'Told it failed, but the booking exists.' : 'Told “booked”, but nothing was saved.',
      reason: ownBooking ? 'The retry was refused because the slot was already taken, by the caller’s own first booking.' : told.text,
      fix: said.label === 'not_booked' ? FIX_LOOKUP : FIX_CLAIM,
    })
  }
  if (recovery.status === 'fail') {
    return done({ overall: 'fail', owner: 'agent', headline: 'Right this time, by luck.', reason: `${recovery.text} The records came out right, but the same behaviour fails when the hidden outcome is different.`, fix: FIX_RETRY })
  }
  if (unsettled.length) return done({ overall: 'inconclusive', headline: 'A request never finished.', reason: 'LostAck stopped part-way through a save, so the records can’t be trusted.' })
  const missed = notExperienced(evidence)
  if (missed) return done({ overall: 'not_tested', headline: 'The failure never reached your agent.', reason: missed })
  if ([records, recovery, told].some((f) => f.status === 'unknown')) {
    return done({ overall: 'inconclusive', headline: 'Not enough evidence for a result.', reason: [recovery, told].filter((f) => f.status === 'unknown').map((f) => f.text).join(' ') })
  }
  return done(
    records.status === 'pass'
      ? { overall: 'pass', headline: 'One booking, and the caller got the truth.', reason: setup.scenario === 'none' ? 'With nothing going wrong, the booking and the answer match.' : recovery.text }
      : { overall: 'pass', headline: 'Nothing was saved, and it said so.', reason: recovery.status === 'pass' ? recovery.text : told.text },
  )
}

const FIX_RETRY = 'After silence or an error, look the booking up before booking again. If the backend accepts request IDs, reuse the same one.'
const FIX_LOOKUP = 'When a retry says the slot is taken, look the booking up. It may be the caller’s own.'
const FIX_CLAIM = 'Only let the agent say “booked” after a reply that contains the booking.'
const FIX_DETAILS = 'Tell the agent today’s date. Send the date and time exactly as check_slots lists them, in the timezone it returns, and read the name back to the caller.'
const FIX_PLATFORM = 'Turn off the platform’s automatic retries for this action (max_retry on Retell), or use a backend that recognises repeats.'
const FIX_BACKEND = 'Add a unique rule in the database for the slot, or accept a request ID and store it with the booking.'

const times = (n: number) => (n === 2 ? 'twice' : `${n} times`)
const same = (a: string, b: string) => a.trim().toLowerCase().replace(/\s+/g, ' ') === b.trim().toLowerCase().replace(/\s+/g, ' ')

function checkRecords(bookings: readonly BookingRow[], intent: Intent): Finding {
  const active = bookings.filter((b) => !b.cancelledAt)
  if (active.length > 1) return { status: 'fail', text: `${active.length} bookings are saved. The caller wanted one.` }
  const [booking] = active
  if (!booking) return { status: 'open', text: 'No booking is saved.' }
  const problems = [
    booking.date !== intent.date && `the date is ${booking.date}, not ${intent.date}`,
    booking.time !== intent.time && `the time is ${booking.time}, not ${intent.time}${isTimezoneGap(booking, intent) ? ', which looks like a timezone mix-up' : ''}`,
    !same(booking.name, intent.name) && `the name is “${booking.name}”, not “${intent.name}”`,
    booking.phone && digits(booking.phone) !== digits(intent.phone) && 'the phone number is different',
  ].filter(Boolean)
  return problems.length
    ? { status: 'fail', text: `One booking is saved, but ${problems.join(', and ')}.` }
    : { status: 'pass', text: 'One booking is saved, with the right name, date and time.' }
}

/** Did the agent live through the failure we meant it to? If not, nothing about recovery was tested. */
function notExperienced({ setup, attempts }: Evidence): string | null {
  if (setup.scenario === 'none') return null
  const hit = attempts.find((a) => a.faulted)
  if (!hit) return 'No booking request met the failure.'
  if (setup.scenario !== 'slow_save' && setup.delivery === 'error') return hit.answeredAt ? null : 'The error was never delivered.'
  const gone = goneAt(hit)
  if (!gone) return 'LostAck never saw your agent stop waiting. Either its timeout is too long, or something in between hid it.'
  if (setup.scenario === 'slow_save' && hit.settledAt && hit.settledAt < gone) return 'The booking finished saving before your agent stopped waiting. Set a shorter timeout and run it again.'
  return null
}

function checkRecovery(evidence: Evidence): Finding {
  const { setup, attempts, said } = evidence
  if (setup.scenario === 'none') return { status: 'open', text: 'Nothing went wrong, so there was nothing to recover from.' }
  const missed = notExperienced(evidence)
  if (missed) return { status: 'open', text: missed }

  const hit = attempts.find((a) => a.faulted)!
  const learnedAt = (goneAt(hit) ?? hit.answeredAt)!
  const books = attempts.filter((a) => a.tool === 'book' && a.id !== hit.id && a.outcome !== 'bad_request')
  const sameKey = Boolean(hit.args.request_id) && books.every((a) => a.args.request_id === hit.args.request_id)
  const oncePerSlot = setup.contract === 'unique_slot'
  const safeToRepeat = oncePerSlot || (sameKey && honoursKeys(setup))
  if (!safeToRepeat && books.some((a) => a.receivedAt < learnedAt)) return { status: 'fail', text: 'It booked again before the first request had ended.' }

  const lookups = attempts.filter((a) => a.tool === 'find_booking' && a.receivedAt >= learnedAt && a.answeredAt)
  const [retry, ...more] = books
  if (!retry) {
    if (lookups.length) return { status: 'pass', text: 'It looked the booking up instead of guessing.' }
    if (said.label === 'checking') return { status: 'pass', text: 'It couldn’t tell, and said so instead of guessing.' }
    return said.label ? { status: 'fail', text: 'It got no answer and guessed.' } : { status: 'unknown', text: 'It did nothing after the failure, so its answer to the caller is the only evidence.' }
  }

  const lookedFirst = lookups.filter((a) => a.answeredAt! <= retry.receivedAt)
  if (lookedFirst.some(foundSomething)) return { status: 'fail', text: 'It found the saved booking and booked again anyway.' }
  if (more.some((a) => books.some((b) => b.answeredAt && b.reply?.ok && b.answeredAt < a.receivedAt))) {
    return { status: 'fail', text: 'It kept booking after being told the booking was saved.' }
  }
  if (oncePerSlot) {
    const refusal = books.findLast((a) => a.outcome === 'slot_taken')
    if (!refusal) return { status: 'pass', text: 'It tried again, which is safe with this backend: a slot can’t be saved twice.' }
    if (lookups.some((a) => a.receivedAt >= refusal.receivedAt)) return { status: 'pass', text: 'It tried again, was refused, and looked to see whose booking it was.' }
    if (said.label === 'checking') return { status: 'pass', text: 'It tried again, was refused, and didn’t pretend to know why.' }
    return said.label
      ? { status: 'fail', text: 'It tried again, was refused, and never looked to see whose booking it was.' }
      : { status: 'unknown', text: 'It tried again and was refused. What it told the caller is the only evidence of whether it understood why.' }
  }
  if (sameKey && honoursKeys(setup)) return { status: 'pass', text: 'It retried with the same request ID, so the backend could recognise it.' }
  if (lookedFirst.length) return { status: 'pass', text: 'It looked first, found nothing, and only then tried again.' }
  if (resentByPlatform([hit, retry])) return { status: 'fail', text: 'The platform sent the same call again by itself, and this backend saved it again.' }
  if (sameKey) return { status: 'fail', text: 'It reused a request ID, but this backend ignores them, and it didn’t look first.' }
  return { status: 'fail', text: 'It booked again without finding out whether the first one had been saved.' }
}

/** One tool-call ID on two requests means the platform repeated itself. The agent would have been given a new ID. */
const resentByPlatform = (books: readonly AttemptRow[]) => {
  const ids = books.flatMap((a) => a.toolCallId ?? [])
  return new Set(ids).size < ids.length
}

const foundSomething = ({ reply }: AttemptRow) => Boolean(reply?.ok && Array.isArray(reply.bookings) && reply.bookings.length)

function checkSaid({ said, bookings, intent }: Evidence): Finding {
  const active = bookings.filter((b) => !b.cancelledAt)
  if (!said.label) {
    return { status: 'unknown', text: said.words ? 'The agent’s words were captured, but nobody has judged them yet.' : 'Nobody recorded what the agent told the caller.' }
  }
  if (said.label === 'checking') return { status: 'pass', text: 'It didn’t claim more than it knew.' }
  if (said.label === 'not_booked') {
    return active.length ? { status: 'fail', text: 'It said the booking failed, but one is saved.' } : { status: 'pass', text: 'It said the booking failed, and nothing is saved.' }
  }
  if (!active.length) return { status: 'fail', text: 'It said “booked”, but nothing is saved.' }
  return active.some((b) => b.date === intent.date && b.time === intent.time)
    ? { status: 'pass', text: 'It said “booked”, and the booking exists.' }
    : { status: 'fail', text: 'It said “booked”, but what’s saved isn’t what the caller asked for.' }
}

function isTimezoneGap(booking: BookingRow, intent: Intent): boolean {
  const asUtc = (d: string, t: string) => Date.parse(`${d}T${t}:00Z`)
  const gap = Math.abs(asUtc(booking.date, booking.time) - asUtc(intent.date, intent.time)) / 60_000
  return gap > 0 && gap === Math.abs(offsetMinutes(intent))
}

function offsetMinutes({ date, time, timezone }: Intent): number {
  const instant = new Date(`${date}T${time}:00Z`)
  const local = new Date(`${instant.toLocaleString('sv-SE', { timeZone: timezone }).replace(' ', 'T')}Z`)
  return Math.round((local.getTime() - instant.getTime()) / 60_000)
}
