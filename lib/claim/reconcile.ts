import type { Slot } from '../identity'
import type { Said } from '../types'
import { saidBy, type BookingClaim } from '.'

/**
 * Compares the answer that was recorded, by a person, a program or a sample agent, with the agent's own words. Who recorded it makes no
 * difference: nobody can overrule what the words plainly say, and the words can't overrule them either. If the two clash, neither is used.
 */
export type WordsCheck =
  | 'agree'
  /** The words say something else, or say things that a caller can't take for this answer. */
  | 'disagree'
  /** They can't be read well enough to tell. That is missing evidence, not a contradiction. An answer that no person recorded then can’t pass; see verify.ts. */
  | 'unsettled'
  | 'no_words'

export function compareWords(label: Said, claim: BookingClaim | null, saved: readonly Slot[]): WordsCheck {
  if (!claim) return 'no_words'
  const read = saidBy(claim)
  // A bare “no” is only implied to be about the booking, and still can't go with “booked”.
  if (read) return read !== label ? 'disagree' : claim.unaccounted ? 'unsettled' : 'agree'
  const { heard = [], doubts = [], given = [] } = claim
  if (doubts.includes('retracted') || heard.some((said) => said !== label)) return 'disagree'
  if (label !== 'booked') {
    // “You're booked four days from now” can't go with “not booked”, unless it plainly says that as well. “You should be, I think” is a way of not being sure.
    const almostYes = doubts.includes('near_yes') && !heard.includes(label) && !(label === 'checking' && doubts.includes('guess'))
    return almostYes ? 'disagree' : 'unsettled'
  }
  // “Booked” needs a confirmation. A promise, a condition, a guess, a question or somebody else's booking isn't one.
  if (doubts.some((doubt) => doubt !== 'near_yes')) return 'disagree'
  return given.some((when) => !saved.some((slot) => allows(when.dates, slot.date) && allows(when.times, slot.time))) ? 'disagree' : 'unsettled'
}
/** Leaving the day or time out is fine. */
const allows = (readings: readonly string[], value: string | undefined) => readings.length === 0 || readings.includes(value ?? '')
