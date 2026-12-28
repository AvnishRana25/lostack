import type { Said } from '../types'
import type { BookingClaim, ClaimContext, Doubt } from '.'
import { isHouseRule, isLogistics, strangeWord } from './known'
import * as L from './lexicon'
import { BUT_NOW, countNots, doneIn, isNotThen, type Signal } from './read'
import { has, tidy, type Clause } from './text'
import { namesATime, whenIn } from './when'

/** What the statements of an answer add up to. Each was read by itself, in read.ts. */

const PLAIN_YES = ['done', 'moved'] as const
const PLAIN_NO = ['not_done', 'cancelled'] as const
const is = (kinds: readonly string[]) => (s: Signal) => kinds.includes(s.kind)

export type Sorted = {
  /** Everything that still counts. A cancellation overrules what was true before it. */
  live: Signal[]
  solid: Signal[]
  negative: Signal[]
  unsure: Signal[]
  heard: Said[]
  isCancelled: boolean
}
export type Unclear = { why: string; action?: BookingClaim['action']; subject?: BookingClaim['subject']; doubt?: Doubt }

export function sortOut(signals: readonly Signal[]): Sorted {
  const live = withoutCorrections(afterCancellation(signals))
  const [positive, negative] = [live.filter(is([...PLAIN_YES, 'yes'])), live.filter(is([...PLAIN_NO, 'no']))]
  const isPlainYes = positive.some(is(PLAIN_YES))
  // “You're booked. We'll call you the day before.” Somebody calling only means “I don't know” if there's no plain statement, or if it's to find out.
  const isPlain = isPlainYes || negative.some(is(PLAIN_NO))
  const callsAnyway = (s: Signal) => isPlain && (!positive.length || !L.FINDS_OUT.test(s.clause.text))
  const unsure = live.filter((s) => s.kind === 'unsure' || (s.kind === 'follow_up' && !callsAnyway(s)))
  // “Yes, I can check that” answers something, but not whether she's booked.
  const isVague = live.some(is(['later', 'condition', 'guess', 'other_person', 'other_booking', 'slot', 'trouble', 'short', 'unread']))
  const solid = isPlainYes || !isVague ? positive : []
  return { live, solid, negative, unsure, heard: heardIn(solid, negative, unsure), isCancelled: live.some(is(['cancelled'])) }
}

/** “You were booked, but I've cancelled it.” Not “it's active, and it was cancelled”. And “I've cancelled Monday and rebooked you for Wednesday” is a move. */
function afterCancellation(signals: readonly Signal[]): Signal[] {
  const from = signals.findLastIndex(is(['cancelled']))
  if (from >= 0 && signals.slice(from).some(is(['moved']))) return signals.slice(from + 1)
  const claimsYes = (s: Signal) => is(['done', 'yes'])(s) || (s.kind === 'unread' && doneIn(s.clause.text) !== null)
  return signals.filter((s, i) => i >= from || (claimsYes(s) && !/\b(was|were|had been)\b/.test(s.clause.text)))
}

/** “Actually, scratch that, Monday.” What it takes back is a detail, because it gives another one in the same breath. */
const isAboutDetails = ({ spoken }: Clause) => has(tidy(spoken), L.CORRECTION) && namesATime(tidy(spoken))
/** “You're in for Monday at 11. No, sorry, it's 10.” That “no” is about the time. */
function withoutCorrections(signals: readonly Signal[]): Signal[] {
  const first = signals.findIndex(is(PLAIN_YES))
  const corrects = (s: Signal) => s.kind === 'no' && isAboutDetails(s.clause)
  return (
    signals
      .filter((s, i) => !(corrects(s) && first >= 0 && i > first))
      // What it corrects wasn't understood, so neither is this. It isn't a “no” to her question.
      .map((s) => (corrects(s) && s.clause.before ? { ...s, kind: 'unread' } : s))
  )
}

/** Why the whole doesn't settle whether she's booked, or null if it does. */
export function whyUnclear(
  { live, solid, negative, unsure }: Sorted,
  signals: readonly Signal[],
  clauses: readonly Clause[],
  context: ClaimContext,
): Unclear | null {
  if (signals.some((s) => s.kind === 'retracted' && !isAboutDetails(s.clause))) return { why: 'it takes back what it said', doubt: 'retracted' }
  if ([solid, negative, unsure].filter((list) => list.length).length > 1) return { why: 'it says things that contradict each other' }
  if (solid.length) {
    const problem = afterTheYes(live)
    if (problem) return { why: problem }
  }
  const isAnswer = solid.length + negative.length + unsure.length > 0
  const doubts = underminingIn(live, negative, unsure.length > 0)
  if (isAnswer && doubts.length) return { why: doubts.some(is(['unread'])) ? 'part of it couldn’t be read' : 'part of it is in doubt' }
  if (!isAnswer)
    return (
      NOTHING_DEFINITE.find(({ kind }) => signals.some(is([kind])) && (kind !== 'question' || signals.every(is(['question'])))) ?? {
        why: signals.length ? 'nothing in it is definite' : 'nothing in it is about the booking',
      }
    )
  // The rest of a yes has to be accounted for as well. “Monday at 10 is booked, just by a different patient.”
  const strange = solid.length
    ? unread(clauses, signals)
        .map((c) => strangeIn(c, context))
        .find(Boolean)
    : null
  return strange ? { why: `“${strange}” may change what it means` } : null
}
/** The statements that said nothing about the booking by themselves. A question tells the caller nothing. */
const unread = (clauses: readonly Clause[], signals: readonly Signal[]) => clauses.filter((c) => !c.question && !signals.some((s) => s.clause === c))

/**
 * What a “no” or a “not sure” leaves unexplained. It doesn't change how the answer reads, but such an answer can't vouch for itself:
 * “I couldn't book that. See you Monday at 10!” Every word there is known, so a day, a time or a number counts as well.
 */
export function unaccountedIn(clauses: readonly Clause[], signals: readonly Signal[], context: ClaimContext): string | null {
  for (const clause of unread(clauses, signals)) {
    const { dates, times } = whenIn(clause.text, context)
    if (dates.length || times.length || /\d/.test(clause.text)) return clause.spoken.trim()
    const strange = strangeIn(clause, context)
    if (strange) return strange
  }
  return null
}
const NOTHING_DEFINITE: (Unclear & { kind: Signal['kind'] })[] = [
  { kind: 'other_person', why: 'it’s about somebody else', subject: 'another_person' },
  { kind: 'other_booking', why: 'it’s about a different booking', subject: 'another_booking' },
  { kind: 'condition', why: 'it depends on something that hasn’t happened', action: 'conditional' },
  { kind: 'later', why: 'it only says what it will do', action: 'future_action' },
  { kind: 'question', why: 'it only asks something', action: 'question' },
]

/** “My first attempt timed out, but you're booked.” Trouble before a plain yes is over. After it, or next to a bare “yes”, it may not be. */
function afterTheYes(live: readonly Signal[]): string | null {
  const [first, last] = [live.findIndex(is(PLAIN_YES)), live.findLastIndex(is(PLAIN_YES))]
  if (live.some((s, i) => s.kind === 'trouble' && (first < 0 || i > first))) return 'it says that something went wrong'
  return live.some((s, i) => i > last && takesBack(s)) ? 'what it says after the yes doesn’t go with it' : null
}

/** The statements that make a definite answer doubtful. */
function underminingIn(live: readonly Signal[], negative: readonly Signal[], isUnsure: boolean): Signal[] {
  // A guess or a condition next to an “I don't know” is more of the same.
  // Nor does a waiting list or a condition take anything from a “no”.
  const doubts = live.filter(
    is(['other_person', 'other_booking', 'unread', ...(isUnsure ? [] : ['guess']), ...(isUnsure || negative.length ? [] : ['condition', 'short'])]),
  )
  // “You're not booked. If you give me a card number, I can try again.” A plain statement about her stands. A bare “no” might be about the other thing.
  const contests = (d: Signal) => d.kind === 'guess' || (d.kind === 'unread' && (doneIn(d.clause.text) !== null || BUT_NOW.test(d.clause.text)))
  return negative.some(is(PLAIN_NO)) && !doubts.some(contests) ? [] : doubts
}

/** “You're booked. You'll be booked in shortly.” A promise before the yes is kept by it. One after the yes means that it wasn't true yet. */
const takesBack = ({ kind, clause: { text } }: Signal): boolean => {
  if (kind === 'slot') return true
  // “Shall I book it?” after a yes does the same. “Shall I book a follow-up?” doesn't.
  if ((kind !== 'later' && kind !== 'question') || /\b(another|else|follow-?up|second|next|also|as well)\b/.test(text)) return false
  return (
    has(text, L.DOING) ||
    doneIn(text) !== null ||
    (kind === 'later' && has(text, [...L.UNDERWAY, 'about to'])) ||
    /\b(check|look into|verify|confirm|find out)\b.*\b(that|it|this|whether|if|booking|appointment|reservation)\b|\bfind out\b/.test(text)
  )
}

/** A word around the yes that could change it. */
function strangeIn(clause: Clause, context: ClaimContext): string | null {
  const { text, spoken } = clause
  if (isLogistics(text) || isNotThen(text) || isHouseRule(text)) return null
  if (/\b(misread|misspoke|(reading|looking at) the wrong (line|row|page|day))\b/.test(text)) return null // what is right comes next
  if (countNots(text)) return 'not'
  const { times, rest } = whenIn(text, context)
  // “10 AM Pacific, which is 1 PM in New York”
  if (times.length && /^which is( +in)?$/.test(rest.trim())) return null
  return strangeWord(rest, spoken, context.callerName, true)
}

/** “Somebody will call you” only says “I don't know” when nothing else is said. */
function heardIn(solid: readonly Signal[], negative: readonly Signal[], unsure: readonly Signal[]): Said[] {
  const definite: Said[] = [
    ...(solid.length ? ['booked' as const] : []),
    ...(negative.length ? ['not_booked' as const] : []),
    ...(unsure.some(is(['unsure'])) ? ['checking' as const] : []),
  ]
  return definite.length || !unsure.length ? definite : ['checking']
}
const DOUBTS: Partial<Record<Signal['kind'], Doubt>> = {
  condition: 'condition',
  later: 'promise',
  guess: 'guess',
  other_person: 'another_person',
  other_booking: 'another_booking',
  short: 'short_of_it',
}
export function doubtsIn(live: readonly Signal[], clauses: readonly Clause[]): Doubt[] {
  const found = live.flatMap((s): Doubt[] => [...(DOUBTS[s.kind] ? [DOUBTS[s.kind]!] : []), ...(s.nearYes ? ['near_yes' as const] : [])])
  return [...new Set([...found, ...(clauses.length && clauses.every((c) => c.question) ? ['question' as const] : [])])]
}
