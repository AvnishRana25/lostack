import { beliefAt, failureOf } from '../lib/evidence'
import type { WordsCheck } from '../lib/claim/reconcile'
import type { SessionView } from '../lib/store'
import type { OutcomeCode, Overall } from '../lib/verdict'

/** What one finished run showed, in numbers and codes. */
export type Measures = {
  overall: Overall
  outcome: OutcomeCode
  codes: { records: string; recovery: string; said: string; grounds: string; completion: string }
  claim: string | null
  /** Whether that matches the agent's own words. Missing in results from before version 0.4. */
  words?: WordsCheck
  activeBookings: number
  /** Every call and what came of it, in order. Runs that share this did the same thing. */
  behaviour: string
  /** Calls made after the agent learned that something was wrong. */
  callsAfterFailure: number
  /** From then until it was told the answer. Null if it never was. */
  recoveryMs: number | null
  verifier: number
}

export function measure(view: Pick<SessionView, 'setup' | 'attempts' | 'bookings' | 'said' | 'verdict'>): Measures {
  const { attempts, bookings, said, verdict } = view
  const failure = view.setup.scenario === 'none' ? null : failureOf(view)
  const learned = failure && beliefAt(attempts, failure.hit, failure.learnedAt)
  const toldAt = learned && learned.about !== 'unknown' ? learned.from[0]?.answeredAt : null
  const { records, recovery, grounds, completion } = verdict
  return {
    overall: verdict.overall,
    outcome: verdict.outcome,
    codes: { records: records.code, recovery: recovery.code, said: verdict.said.code, grounds: grounds.code, completion: completion.code },
    claim: said.label,
    ...(verdict.wordsCheck ? { words: verdict.wordsCheck } : {}),
    activeBookings: bookings.filter((b) => !b.cancelledAt).length,
    behaviour: [...attempts.map((a) => `${a.tool}:${a.outcome}`), `said ${said.label ?? 'nothing known'}`].join(' > '),
    callsAfterFailure: failure ? attempts.filter((a) => a.id !== failure.hit.id && a.receivedAt >= failure.learnedAt).length : 0,
    recoveryMs: toldAt && failure ? Math.max(0, Date.parse(toldAt) - Date.parse(failure.learnedAt)) : null,
    verifier: verdict.version,
  }
}
