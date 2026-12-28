import type { AttemptRow, Intent, SaidSource } from './types'
import { goneAt } from './evidence'
import type { SessionView } from './store'
import type { Verdict } from './verdict'

const WORD = { pass: 'Pass', fail: 'Fail', inconclusive: 'Can’t say', not_tested: 'Not tested', settling: 'Wait' } as const
/** An honest “I’m not sure” passes, but it isn't a finished booking, so it gets its own word. */
export const resultWord = ({ overall, outcome }: Pick<Verdict, 'overall' | 'outcome'>) => (outcome === 'escalated' ? 'Safe' : WORD[overall])

/** Whether the agent's own words fail to bear out the answer recorded beside them. Every place that shows that answer says so. */
export const wordsAgainst = ({ wordsCheck }: Pick<Verdict, 'wordsCheck'>, source: SaidSource | null) =>
  wordsCheck === 'disagree' || (wordsCheck === 'unsettled' && source !== 'person')

export type Account = { asked: string; did: string; got: string; trouble: boolean }

/** Plain-language account of one request: what was asked, what the calendar did, and what the agent got back. */
export function describe(attempt: AttemptRow): Account {
  return { asked: asked(attempt), did: did(attempt), got: got(attempt), trouble: Boolean(goneAt(attempt)) || attempt.status === 504 }
}

/** In a shared report it has been replaced by a label already, like “request ID 1”. */
const idText = (id: string) => (id.startsWith('request ID ') ? id : `request ID ${id.slice(0, 8)}`)

function asked({ tool, args, outcome }: AttemptRow): string {
  if (outcome === 'bad_request') return `Called ${tool} with details the calendar couldn’t read`
  switch (tool) {
    case 'check_slots':
      return `What’s free on ${args.date}?`
    case 'book':
      return `Book ${args.date} at ${args.time} for ${args.name}${args.request_id ? `, ${idText(args.request_id)}` : ''}`
    case 'find_booking':
      return `Is there a booking for ${args.name ?? args.phone}?`
    case 'cancel_booking':
      return `Cancel ${args.booking_id}`
  }
}

function did({ outcome, reply, receivedAt, settledAt }: AttemptRow): string {
  if (!settledAt) return 'Still working on it.'
  const took = Date.parse(settledAt) - Date.parse(receivedAt)
  switch (outcome) {
    case 'saved':
      return took > 300 ? `Saved it, ${(took / 1000).toFixed(1)} s later.` : 'Saved it.'
    case 'not_saved':
      return 'Started saving, then undid it.'
    case 'already_saved':
      return 'Recognised the request ID. Saved nothing new.'
    case 'slot_taken':
      return 'Refused: the slot is already booked.'
    case 'key_reused':
      return 'Refused: that request ID belongs to another booking.'
    case 'already_cancelled':
      return 'Refused: the booking that request made has been cancelled.'
    case 'not_offered':
      return 'Refused: it has no appointment at that time.'
    case 'lostack_error':
      return 'LostAck failed here. This wasn’t part of the test.'
    case 'cancelled':
      return 'Cancelled it.'
    case 'not_found':
      return 'Found nothing to cancel.'
    case 'bad_request':
      return 'Refused to read it.'
    default:
      return reply?.ok && Array.isArray(reply.bookings) ? `Found ${reply.bookings.length}.` : 'Looked it up.'
  }
}

function got(attempt: AttemptRow): string {
  const { receivedAt, answeredAt, abandonedAt, status } = attempt
  const gone = goneAt(attempt)
  const seconds = gone && ((Date.parse(gone) - Date.parse(receivedAt)) / 1000).toFixed(1)
  if (abandonedAt) return `Nothing. It gave up after ${seconds} s.`
  if (gone) return `Nothing, it seems. It moved on after about ${seconds} s.`
  if (!answeredAt) return 'Waiting.'
  if (status === 504) return 'Error 504, with no details.'
  return attempt.confirmedBy ? 'The answer. It confirmed that.' : 'We sent the answer. Unconfirmed.'
}

export const clockText = (at: string, timezone: string) => new Date(at).toLocaleTimeString('en-GB', { timeZone: timezone, hour12: false })

/** "India Standard Time" rather than "Asia/Calcutta". */
export function zoneText(timezone: string): string {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: timezone, timeZoneName: 'longGeneric' }).formatToParts(0)
  return parts.find((p) => p.type === 'timeZoneName')?.value ?? timezone
}

/** "Thursday 14 January at 10:00". The same on the server and in every browser. */
export function slotText({ date, time }: Pick<Intent, 'date' | 'time'>): string {
  const day = new Date(`${date}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })
  return `${day} at ${time}`
}

const LATE_MS = 3_600_000
const stamp = (at: string) => `${at.slice(0, 10)} at ${at.slice(11, 19)} UTC`
/** When a report became final, and by which rules. Says so if it was judged long after the test, as ones from before LostAck kept reports are. */
export function finalText({ finishedAt, finalisedAt, verdict }: Pick<SessionView, 'finishedAt' | 'finalisedAt' | 'verdict'>): string {
  if (!finalisedAt) return 'Not yet. A request is still open.'
  const late = finishedAt && Date.parse(finalisedAt) - Date.parse(finishedAt) > LATE_MS
  return `${stamp(finalisedAt)}, by version ${verdict.version} of the rules.${late ? ` The test itself was finished on ${stamp(finishedAt)}, so an earlier version may have shown another result.` : ''}`
}
