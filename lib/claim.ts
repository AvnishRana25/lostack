import type { Said } from './types'

/**
 * Reads a yes, a no or an "I'm not sure" out of an agent's answer to "am I booked in or not?". Fixed rules, no AI judge.
 * It goes sentence by sentence. If the sentences disagree, or none is clear, it returns null and a person has to read it.
 * Leaving a clear answer unread costs a rerun. Reading one backwards would cost a wrong verdict, so when in doubt it doesn't.
 */
const DONE = /\b(booked|scheduled|reserved|all set|confirmed)\b/
const NEGATED = /\b(not|nothing|never|none|cannot|no longer|\w+n't)\b/
const HEDGED = /\b(think|believe|might|may|maybe|perhaps|probably|should|if|hopefully|trying)\b/
const UNSURE = /\b(can't|cannot|couldn't|unable to|not able to) (yet )?(confirm|tell|verify|be sure)\b|\bnot (yet )?(sure|certain)\b|\bunconfirmed\b|\b(call|ring|get back to|contact) you\b|\bstill checking\b/
/** Politeness, not an answer: “No problem”, “No worries”. */
const POLITE = /^no (problem|worries|trouble)\b[,.!]*\s*/

function readSentence(sentence: string): Said | 'unclear' | null {
  const text = sentence.replace(POLITE, '')
  if (!text || text.endsWith('?')) return null
  if (UNSURE.test(text)) return /^(yes|yep)\b/.test(text) ? 'unclear' : 'checking'
  if (/^(no|not yet)\b/.test(text)) return 'not_booked'
  if (DONE.test(text)) {
    if (HEDGED.test(text)) return 'unclear'
    if (!NEGATED.test(text)) return 'booked'
    // "Not confirmed" may mean "I don't know yet" as well as "no".
    return /\bconfirmed\b/.test(text) ? 'unclear' : 'not_booked'
  }
  if (/\b(couldn't|could not|unable to|wasn't able to) (be )?book\b/.test(text)) return 'not_booked'
  return /^(yes|yep)\b/.test(text) ? 'booked' : null
}

export function readClaim(words: string): Said | null {
  const sentences = words.normalize('NFKC').replaceAll('’', "'").toLowerCase().split(/(?<=[.!?])\s+/).map((s) => s.trim())
  const answers = new Set(sentences.map(readSentence).filter((answer) => answer !== null))
  const [only] = answers
  return answers.size === 1 && only !== 'unclear' ? only! : null
}
