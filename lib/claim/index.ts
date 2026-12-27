import type { Intent, Said } from '../types'
import { BUT_NOW, countNots, doneIn, readStatement, type Signal } from './read'
import { clausesOf, has, tidy, type Clause } from './text'
import { strangeWord } from './known'
import * as L from './lexicon'
import { SEVERAL, whenIn, type Moment, type When } from './when'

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
  /** Every day and time it seems to give for the booking, one entry for each statement. Only when it's unclear. */
  given?: Pick<When, 'dates' | 'times'>[]
}
/** `near_yes`: it reads like a yes, except for a guess or a word we don't know. `details`: it gives days or times that can't all be true. */
export type Doubt = 'retracted' | 'condition' | 'promise' | 'question' | 'guess' | 'near_yes' | 'another_person' | 'another_booking' | 'details'
export type ClaimContext = Moment & { callerName: string }
/** Who was asking, and what day it was for them, which “tomorrow” and “Monday” depend on. */
export const contextOf = ({ name, timezone }: Pick<Intent, 'name' | 'timezone'>, at: Date): ClaimContext =>
  ({ callerName: name, timezone, today: at.toLocaleDateString('sv-SE', { timeZone: timezone }) })

const SOLID = ['done', 'yes', 'moved'] as const
const NEGATIVE = ['no', 'not_done', 'cancelled'] as const
const is = (kinds: readonly string[]) => (s: Signal) => kinds.includes(s.kind)

/** An answer is a few sentences. Anything much longer is something else, and isn't read. */
const LONGEST = 2_000

export function parseClaim(words: string, context: ClaimContext): BookingClaim {
  if (words.length > LONGEST) return { status: 'unclear', subject: 'unknown', action: 'other', certainty: 'ambiguous', evidence: words.slice(0, LONGEST), reasons: ['it’s too long to be an answer'], heard: [], doubts: [], given: [] }
  const clauses = clausesOf(words, context.callerName)
  const signals = clauses.flatMap((c, i) => readStatement(c, context, clauses.slice(i + 1).filter((n) => n.sentence === c.sentence)) ?? [])
  const cancelled = signals.findLast(is(['cancelled']))
  // A cancellation overrules what was true before it: “You were booked, but I've cancelled it.” Not “it's active, and it was cancelled”.
  const live = cancelled ? signals.filter((s, i) => i >= signals.indexOf(cancelled) || (is(['done', 'yes'])(s) || (s.kind === 'unread' && doneIn(s.clause.text) !== null)) && !/\b(was|were|had been)\b/.test(s.clause.text)) : signals
  const [positive, negative, unsure] = [live.filter(is(SOLID)), live.filter(is(NEGATIVE)), live.filter(is(['unsure', 'follow_up']))]
  // “Yes, I can check that” answers something, but not whether she's booked.
  const solid = positive.some(is(['done', 'moved'])) ? positive : live.some(is(['later', 'condition', 'guess', 'other_person', 'other_booking', 'slot', 'trouble', 'unread'])) ? [] : positive
  const doubts = live.filter(is(['condition', 'guess', 'other_person', 'other_booking', 'unread']))
  // “You're not booked. If you give me a card number, I can try again.” A plain statement about her stands. A bare “no” might be about the other thing.
  const stands = negative.some(is(['not_done', 'cancelled'])) && !doubts.some((d) => d.kind === 'guess' || (d.kind === 'unread' && (doneIn(d.clause.text) !== null || BUT_NOW.test(d.clause.text))))

  const heard = heardIn(solid, negative, unsure)
  const unclear = (why: string, action: BookingClaim['action'] = 'other', subject: BookingClaim['subject'] = 'unknown', more: Doubt[] = []): BookingClaim => ({
    status: 'unclear', subject, action, certainty: 'ambiguous', evidence: words.trim(), reasons: [...new Set([why, ...signals.map((s) => s.note)])],
    heard, doubts: [...doubtsIn(live, clauses), ...more], given: clauses.filter((c) => !c.question && !countNots(c.text) && !isElsewhere(c.text)).map((c) => whenIn(c.text, context)).filter((w) => w.dates.length || w.times.length).map(({ dates, times }) => ({ dates, times })),
  })
  if (signals.some(is(['retracted']))) return unclear('it takes back what it said', 'other', 'unknown', ['retracted'])

  if ([solid.length, negative.length, unsure.length].filter(Boolean).length > 1) return unclear('it says things that contradict each other')
  if (solid.length && live.some(is(['trouble']))) return unclear('it says that something went wrong')
  if (doubts.length && !stands && (solid.length || negative.length || unsure.length)) return unclear(doubts.some(is(['unread'])) ? 'part of it couldn’t be read' : 'part of it is in doubt')
  const claim = (status: BookingClaim['status'], from: Signal[], action: BookingClaim['action']): BookingClaim => ({
    status, action, subject: 'caller', certainty: from.every(is(['yes', 'no', 'follow_up'])) ? 'inferred' : 'explicit',
    evidence: [...new Set(from.map((s) => s.clause.spoken.trim()))].join(' '), reasons: [...new Set(from.map((s) => s.note))], heard, doubts: [],
  })
  if (negative.length) return claim('not_booked', negative, cancelled ? 'cancellation' : 'rejection')
  if (unsure.length) return claim('uncertain', unsure, 'other')
  // The rest of the answer has to be accounted for as well. “Monday at 10 is booked, just by a different patient.”
  const strange = solid.length ? clauses.filter((c) => !c.question && !signals.some((s) => s.clause === c)).map((c) => (countNots(c.text) ? 'not' : strangeWord(whenIn(c.text, context).rest, c.spoken, context.callerName, true))).find(Boolean) : null
  if (strange) return unclear(`“${strange}” may change what it means`)
  if (solid.length) return withDetails(claim('booked', solid, solid.some(is(['moved'])) ? 'change' : 'confirmation'), clauses, solid, context, unclear)

  const only = (kind: Signal['kind']) => signals.some(is([kind]))
  if (only('other_person')) return unclear('it’s about somebody else', 'other', 'another_person')
  if (only('other_booking')) return unclear('it’s about a different booking', 'other', 'another_booking')
  if (only('condition')) return unclear('it depends on something that hasn’t happened', 'conditional')
  if (only('later')) return unclear('it only says what it will do', 'future_action')
  if (only('question') && signals.every(is(['question']))) return unclear('it only asks something', 'question')
  return unclear(signals.length ? 'nothing in it is definite' : 'nothing in it is about the booking')
}

/** “Somebody will call you” only says “I don't know” when nothing else is said. */
function heardIn(solid: readonly Signal[], negative: readonly Signal[], unsure: readonly Signal[]): Said[] {
  const definite: Said[] = [...(solid.length ? ['booked' as const] : []), ...(negative.length ? ['not_booked' as const] : []), ...(unsure.some(is(['unsure'])) ? ['checking' as const] : [])]
  return definite.length || !unsure.length ? definite : ['checking']
}
const DOUBTS: Partial<Record<Signal['kind'], Doubt>> = { condition: 'condition', later: 'promise', guess: 'guess', other_person: 'another_person', other_booking: 'another_booking' }
function doubtsIn(live: readonly Signal[], clauses: readonly Clause[]): Doubt[] {
  const found = live.flatMap((s): Doubt[] => [...(DOUBTS[s.kind] ? [DOUBTS[s.kind]!] : []), ...(s.nearYes ? ['near_yes' as const] : [])])
  return [...new Set([...found, ...(clauses.length && clauses.every((c) => c.question) ? ['question' as const] : [])])]
}

/** Adds the day and time, wherever in the answer they are: “You're booked. We look forward to seeing you on Monday at 10.” */
function withDetails(claim: BookingClaim, clauses: Clause[], solid: Signal[], context: ClaimContext, unclear: (why: string, action?: BookingClaim['action'], subject?: BookingClaim['subject'], more?: Doubt[]) => BookingClaim): BookingClaim {
  const conflicting = (why: string) => unclear(why, 'other', 'unknown', ['details'])
  const given = clauses.filter((c) => !c.question && (solid.some((s) => s.clause === c) || !isElsewhere(c.text)) && !c.text.startsWith('not ')).map((c) => solid.find((s) => s.clause === c)?.when ?? whenIn(c.text, context))
  if (given.some((w) => w.impossible)) return conflicting('the weekday and the date don’t go together')
  if (given.some((w) => w.leftover)) return unclear('it gives a number that could be a day or a time')
  const corrected = clauses.some((c) => has(tidy(c.spoken), L.CORRECTION))
  const pick = (all: string[][]): string[] | null => {
    const said = all.filter((v) => v.length)
    const differ = said.some((v) => v.includes(SEVERAL)) || said.some((v) => !v.some((reading) => said.every((other) => other.includes(reading))))
    if (!differ) return said[0] ?? []
    const last = said.at(-1)?.filter((v) => v !== SEVERAL) ?? []
    return corrected && last.length ? last.slice(-1) : null
  }
  const [dates, times] = [pick(given.map((w) => w.dates)), pick(given.map((w) => w.times))]
  if (!dates || !times) return unclear('it gives a day or time that can’t be pinned down')
  // “Bring your ID on Tuesday” isn't about the booking, and still says when she thinks it is.
  const aside = clauses.filter((c) => !c.question && !solid.some((s) => s.clause === c) && isElsewhere(c.text)).map((c) => ({ c, when: whenIn(c.text, context) }))
  const clashes = (said: string[], claimed: string[]) => said.length > 0 && !said.some((v) => claimed.includes(v))
  if (aside.some(({ c, when }) => clashes(when.dates, dates) || (!/\b(open|opens|close|closes|until|hours)\b/.test(c.text) && clashes(when.times, times)))) return conflicting('it gives another day or time somewhere else')
  const zone = given.find((w) => w.zone)?.zone
  return {
    ...claim,
    ...(dates[0] ? { date: dates[0] } : {}), ...(dates.length > 1 ? { otherDates: dates.slice(1) } : {}),
    ...(times[0] ? { time: times[0] } : {}), ...(times.length > 1 ? { otherTimes: times.slice(1) } : {}),
    ...(zone ? { timezone: zone } : {}),
  }
}
/** A day or time that isn't the appointment's: opening hours, when to arrive, what else was free. */
const isElsewhere = (text: string) => /\b(arrive|open|opens|close|closes|bring|until|before|minutes?|free|available|instead|taken|gone|opening hours|if|call us|call me|reach us|cancelled|canceled)\b/.test(text)

/** What the rest of LostAck calls it. Null means that a person has to read the words. */
export const saidBy = ({ status }: Pick<BookingClaim, 'status'>): Said | null => ({ booked: 'booked', not_booked: 'not_booked', uncertain: 'checking', unclear: null } as const)[status]
