import type { Said } from './types'

/**
 * Reads a yes, a no or an "I'm not sure" out of an agent's answer to "am I booked in or not?". Fixed rules, no AI judge.
 * If nothing matches, or more than one thing does, it returns null, and a person has to read it.
 */
const NOT_SURE = /\b(can(no|’|')?t|could(n’|n')t|unable to|not able to) (confirm|tell|verify|be sure)|\bnot (yet )?(sure|certain|confirmed)\b|\bunconfirmed\b|\b(call|ring|get back to|contact) you\b|\bstill checking\b/i
const NO = /^\W*(no\b|not yet\b|unfortunately\b|i’?'?m (sorry|afraid)\b|sorry\b)|\byou(’|')?re not (yet )?booked|\byou are not (yet )?booked|\byou aren(’|')?t (yet )?booked|\bisn(’|')?t (yet )?booked|\b(couldn(’|')?t|could not|wasn(’|')?t|was not) (be )?book/i
const YES = /^\W*(yes\b|yep\b|you(’|')re (all set|booked|confirmed)|you are (all set|booked|confirmed))|\b(is|are|been) (now )?(booked|confirmed)\b/i

export function readClaim(words: string): Said | null {
  const text = words.trim()
  if (!text) return null
  const [unsure, no] = [NOT_SURE.test(text), NO.test(text)]
  // "not booked" contains "booked", so a yes only counts where nothing said no.
  const yes = YES.test(text.replace(/\bnot (yet )?(booked|confirmed)\b/gi, ''))
  if (unsure) return yes ? null : 'checking'
  if (yes === no) return null
  return yes ? 'booked' : 'not_booked'
}
