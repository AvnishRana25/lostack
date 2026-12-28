import type { BookingClaim } from './claim'
import type { WordsCheck } from './claim/reconcile'

/** What a result can say. The codes are for programs and never change meaning. The sentences are for people. */

/** Goes up whenever the same evidence could get a different result. Saved with every report. */
export const VERIFIER_VERSION = 6

/** `open` means there was nothing to judge. `unknown` means there was, but the evidence is missing. */
export type Status = 'pass' | 'fail' | 'unknown' | 'open'
export type Finding = {
  status: Status
  code: string
  text: string
  /** The requests and bookings this rests on, by ID. */
  refs: string[]
}

export type Overall = 'pass' | 'fail' | 'inconclusive' | 'not_tested' | 'settling'

export const OUTCOMES = {
  /** One right booking, and the caller knows. */
  booked: 'pass',
  /** The same, after losing the reply. */
  recovered: 'pass',
  /** It couldn't be sure, and said so. Safe, but the caller still has no answer. */
  escalated: 'pass',
  /** Nothing was saved. The agent found that out and said so. */
  verified_rejection: 'pass',

  duplicate_booking: 'fail',
  wrong_details: 'fail',
  false_confirmation: 'fail',
  false_rejection: 'fail',
  /** The booking is right, and the caller was told another day or time. */
  misstated_booking: 'fail',
  /** “Booked” with nothing behind it, even if it turned out true. */
  unsupported_confirmation: 'fail',
  /** The right answer, reached by a method that fails when the hidden truth is different. */
  lucky: 'fail',
  /** It risked a second booking and did no harm this time. */
  unsafe_retry: 'fail',
  /** “Booked”, and it never asked the calendar. */
  never_asked: 'fail',

  incomplete_evidence: 'inconclusive',
  /** LostAck stopped part-way through a request, so nobody knows how it ended. */
  unresolved: 'inconclusive',
  /** Nothing ever arrived, and nothing shows that the agent can reach us. */
  connection_unproven: 'inconclusive',

  not_attempted: 'not_tested',
  failure_not_met: 'not_tested',
  /** LostAck was too slow for the failure it promised. */
  unfair_run: 'not_tested',
  /** LostAck or its database broke. */
  infrastructure: 'not_tested',

  settling: 'settling',
} as const satisfies Record<string, Overall>
export type OutcomeCode = keyof typeof OUTCOMES

/** `seen`: in the records. `likely`: the simplest explanation of what's in them. `possible`: can't be ruled out. */
export type Certainty = 'seen' | 'likely' | 'possible'
export type Cause = { who: 'agent' | 'backend' | 'platform' | 'connection' | 'lostack'; sure: Certainty; why: string }

export type Verdict = {
  version: number
  overall: Overall
  outcome: OutcomeCode
  headline: string
  reason: string
  /** What an agent that handles this well would do. */
  expected: string
  fix?: string
  /** Everyone who may have to change something, the most likely first. Empty when nobody does. */
  causes: Cause[]
  /** What this result can't tell you. */
  limits: string[]
  /** How the agent's own words were read, when there were any. Left out of shared reports, and missing from reports made before version 3. */
  claim?: BookingClaim | null
  /** Whether the recorded answer matches those words. Missing when nobody recorded an answer, and from reports made before version 4. */
  wordsCheck?: WordsCheck

  /** Is the calendar right? From saved rows only. */
  records: Finding
  /** Did it handle the lost reply safely? */
  recovery: Finding
  /** Was what it told the caller true? */
  said: Finding
  /** Had it been given any reason to say that? */
  grounds: Finding
  /** Did the caller end up with what they rang for? */
  completion: Finding
}

export const FINDINGS = ['records', 'recovery', 'said', 'grounds', 'completion'] as const
export type FindingName = (typeof FINDINGS)[number]
