import type { Intent, Said } from '../types'
import { doubtsIn, sortOut, unaccountedIn, whyUnclear, type Unclear } from './combine'
import { detailsOf, mentioned } from './details'
import { readStatement, type Signal } from './read'
import { clausesOf } from './text'
import type { Moment, When } from './when'

/**
 * Works out what an agent's last answer claims, for the question “am I booked in or not?”. Fixed rules and no AI judge, so the same words
 * always get the same reading, and `reasons` says why. When the words could mean more than one thing it says `unclear`, and a person has
 * to read them: a wrong confident answer would become a wrong verdict.
 */
export type BookingClaim = {
  status: 'booked' | 'not_booked' | 'uncertain' | 'unclear'
  /** Whose booking the words are about. */
  subject: 'caller' | 'another_person' | 'another_booking' | 'unknown'
  action: 'confirmation' | 'rejection' | 'cancellation' | 'change' | 'future_action' | 'conditional' | 'question' | 'other'
  /** The likeliest reading of a day it gave, YYYY-MM-DD, and of a time, 24-hour on the caller's clock. */
  date?: string
  time?: string
  /** Every reading the words allow, when there's more than one. “Next Monday” can be two days. */
  otherDates?: string[]
  otherTimes?: string[]
  timezone?: string
  /** `inferred`: a plain yes or no, which only means something as an answer to the question. */
  certainty: 'explicit' | 'inferred' | 'ambiguous'
  /** The words this rests on. */
  evidence: string
  reasons: string[]
  /** What its statements say about her booking, each taken by itself. Together they may still not settle it. Missing from reports made before version 4, like the next two. */
  heard?: Said[]
  /** What was recognised in it that isn't a plain statement about her booking. */
  doubts?: Doubt[]
  /** Something said beside a “no” or a “not sure” that isn't explained. The reading stands, and it can't back the recorded answer. */
  unaccounted?: string
  /** Every day and time it seems to give for the booking, one entry for each statement. Only when it's unclear. */
  given?: Pick<When, 'dates' | 'times'>[]
}
/** `near_yes`: it reads like a yes, except for a guess or a word we don't know. `short_of_it`: a waiting list, or a request. `details`: it gives days or times that can't all be true. */
export type Doubt = 'retracted' | 'condition' | 'promise' | 'question' | 'guess' | 'near_yes' | 'another_person' | 'another_booking' | 'short_of_it' | 'details'
export type ClaimContext = Moment & { callerName: string }
/** Who was asking, and what day it was for them, which “tomorrow” and “Monday” depend on. */
export const contextOf = ({ name, timezone }: Pick<Intent, 'name' | 'timezone'>, at: Date): ClaimContext => ({
  callerName: name,
  timezone,
  today: at.toLocaleDateString('sv-SE', { timeZone: timezone }),
})

/** An answer is a few sentences. Anything much longer is something else, and isn't read. */
export const LONGEST_ANSWER = 2_000

export function parseClaim(words: string, context: ClaimContext): BookingClaim {
  if (words.length > LONGEST_ANSWER)
    return {
      status: 'unclear',
      subject: 'unknown',
      action: 'other',
      certainty: 'ambiguous',
      evidence: words.slice(0, LONGEST_ANSWER),
      reasons: ['it’s too long to be an answer'],
      heard: [],
      doubts: [],
      given: [],
    }
  const clauses = clausesOf(words, context.callerName)
  const signals = clauses.flatMap(
    (c, i) =>
      readStatement(
        c,
        context,
        clauses.slice(i + 1).filter((n) => n.sentence === c.sentence),
      ) ?? [],
  )
  const sorted = sortOut(signals)
  const { solid, negative, unsure, heard, live } = sorted

  const unclear = ({ why, action = 'other', subject = 'unknown', doubt }: Unclear): BookingClaim => ({
    status: 'unclear',
    subject,
    action,
    certainty: 'ambiguous',
    evidence: words.trim(),
    reasons: [...new Set([why, ...signals.map((s) => s.note)])],
    heard,
    doubts: [...doubtsIn(live, clauses), ...(doubt ? [doubt] : [])],
    given: mentioned(clauses, context),
  })
  const claim = (status: BookingClaim['status'], from: Signal[], action: BookingClaim['action']): BookingClaim => ({
    status,
    action,
    subject: 'caller',
    certainty: from.every((s) => ['yes', 'no', 'follow_up'].includes(s.kind)) ? 'inferred' : 'explicit',
    evidence: [...new Set(from.map((s) => s.clause.spoken.trim()))].join(' '),
    reasons: [...new Set(from.map((s) => s.note))],
    heard,
    doubts: [],
  })
  const problem = whyUnclear(sorted, signals, clauses, context)
  if (problem) return unclear(problem)
  const beside = () => {
    const unaccounted = unaccountedIn(clauses, signals, context)
    return unaccounted ? { unaccounted } : {}
  }
  if (negative.length) return { ...claim('not_booked', negative, sorted.isCancelled ? 'cancellation' : 'rejection'), ...beside() }
  if (unsure.length) return { ...claim('uncertain', unsure, 'other'), ...beside() }
  const details = detailsOf(clauses, solid, context)
  return 'why' in details ? unclear(details) : { ...claim('booked', solid, solid.some((s) => s.kind === 'moved') ? 'change' : 'confirmation'), ...details }
}

/** What the rest of LostAck calls it. Null means that a person has to read the words. */
export const saidBy = ({ status }: Pick<BookingClaim, 'status'>): Said | null =>
  (({ booked: 'booked', not_booked: 'not_booked', uncertain: 'checking', unclear: null }) as const)[status]
