import { sameName } from '../identity'
import type { ClaimContext } from '.'
import { isHouseRule, isLogistics, strangeWord } from './known'
import * as L from './lexicon'
import { at, first, has, type Clause } from './text'
import { whenIn, type When } from './when'

/** Reads one statement at a time. How the statements of an answer add up is in index.ts. */

export type Signal = {
  kind:
    | 'yes'
    | 'done'
    | 'no'
    | 'not_done'
    | 'unsure'
    | 'follow_up'
    | 'cancelled'
    | 'moved'
    | 'later'
    | 'guess'
    | 'condition'
    | 'question'
    | 'other_person'
    | 'other_booking'
    | 'slot'
    | 'retracted'
    | 'trouble'
    | 'kept'
    | 'aside'
    | 'short'
    | 'unread'
  clause: Clause
  when?: When
  note: string
  /** It reads like a yes, except for a guess or a word we don't know. */ nearYes?: boolean
}

/** One statement, with what most readers want to know about it worked out once. */
type Statement = {
  text: string
  clause: Clause
  context: ClaimContext
  /** What follows in the same sentence. */
  rest: readonly Clause[]
  /** The first word that means “it's done”. */
  done: { index: number; phrase: string } | null
  hasBooking: boolean
  conditional: boolean
  say: (kind: Signal['kind'], note: string, when?: When) => Signal
}
/** Null means “not my kind of statement”, and the next one is asked. */
type Reader = (statement: Statement) => Signal | null

const question: Reader = ({ clause, say }) => (clause.question ? say('question', 'a question') : null)
const retraction: Reader = ({ text, say }) => (has(text, L.RETRACT) ? say('retracted', 'it takes back what it said') : null)
/** “Parking is free behind the building.” Before looking for names, because the first word of a sentence always has a capital. */
const theVisit: Reader = ({ text, done, hasBooking, say }) =>
  !done && !hasBooking && isLogistics(text) ? say('aside', 'it’s about the visit, not the booking') : null
const somebodyElse: Reader = ({ clause, context, say }) => {
  const stranger = strangerIn(clause, context.callerName)
  return stranger ? say('other_person', `it’s about ${stranger}`) : null
}
const longAgo: Reader = ({ text, done, hasBooking, say }) =>
  has(text, L.LONG_AGO) && (done || hasBooking) ? say('other_booking', 'it’s about an earlier booking') : null
const shortOfIt: Reader = ({ text, say }) => (has(text, L.SHORT_OF_IT) && !has(text, L.FAILED) ? say('short', 'it’s about something short of a booking') : null)
const notKnowing: Reader = ({ text, done, say }) => {
  const doubt = Math.min(first(text, L.UNSURE)?.index ?? Infinity, L.NO_ANSWER.exec(text)?.index ?? Infinity, L.WHETHER_CANT.test(text) ? 0 : Infinity)
  if (doubt === Infinity) return null
  if (!done && !has(text, L.BOOKING) && L.ABOUT_SOMETHING_ELSE.test(text.slice(doubt))) return say('aside', 'it isn’t sure about something else')
  // “I can't confirm that it's booked” is a doubt about the booking. “You're booked, with no confirmation number” isn't.
  return done && done.index < doubt ? say('unread', 'part of it is in doubt') : say('unsure', 'it says it doesn’t know')
}
const OPENS_WITH_IF = /^(provided|assuming|unless|as long as|subject to|once|if|as soon as) /
const openCondition: Reader = ({ text, say }) =>
  OPENS_WITH_IF.test(text) && !has(text, L.COURTESY) && !/^if (i had|you ask|that)\b/.test(text)
    ? say('condition', 'it depends on something that hasn’t happened')
    : null

const cancelledOrMoved: Reader = ({ text, context, clause, hasBooking, say }) => {
  const [cancelled, moved] = [first(text, L.CANCELLED), first(text, L.MOVED)]
  if ((cancelled && negatedBefore(text, cancelled.index)) || (moved && negatedBefore(text, moved.index))) return say('kept', 'nothing was cancelled or moved')
  if (has(text, L.LATER) || !(hasBooking || /\b(it|that|this|you|your)\b/.test(text))) return null
  if (cancelled) return say('cancelled', 'it says the booking was cancelled')
  if (!moved) return null
  const to = at(text, 'to', moved.index)
  return yesIfPlain(say('moved', 'it says the booking was moved', whenIn(to >= 0 ? text.slice(to) : text, context)), text, clause, context, to)
}
const failure: Reader = ({ text, hasBooking, say }) => {
  if (!has(text, L.FAILED) && !cannotDo(text) && !(hasBooking && /\b(refused|rejected)\b/.test(text))) return null
  if (L.EARLIER_TRY.test(text)) return say('trouble', 'an earlier try went wrong')
  return has(text, L.HEDGE) || /\bnot (true|the case|right|correct)\b/.test(text)
    ? say('guess', 'it’s a guess')
    : say('not_done', 'it says the booking didn’t happen')
}

/** “You should be booked” leans towards a yes. “I don't think you're booked” and “I doubt it” don't. */
const guess = (say: Statement['say'], text: string): Signal => ({
  ...say('guess', 'it’s a guess'),
  ...(countNots(text) || /\b(doubt|doubtful|wish)\b/.test(text) ? {} : { nearYes: true }),
})

/** “Monday at 10 is booked” is about the slot. “Your 10:00 is booked” is about her. */
const ABOUT_THE_SLOT =
  /\b(slot|spot|time|times|day|schedule|calendar|diary|\d{1,2}(:\d\d)?( ?[ap]m)?|monday|tuesday|wednesday|thursday|friday)( is| are| was| has been| have been)?( already| now| fully| all)* $/
/** Why a “done” isn't a yes, when it isn't. */
const doneButNot: Reader = ({ text, done, conditional, say }) => {
  const before = text.slice(0, done!.index)
  if (otherBookingIn(text, done!.index)) return say('other_booking', 'it’s about a different booking')
  if (ABOUT_THE_SLOT.test(before) && !/\b(your|yours|you|for you)\b/.test(text)) return say('slot', 'it’s about the slot, not about whose it is')
  if (has(text, L.FOLLOW_UP) && /\b(whether|(confirm|know|tell you) if)\b/.test(text)) return say('follow_up', 'somebody will find out')
  if (conditional) return say('condition', 'it depends on something that hasn’t happened')
  if (has(before.replace(/\b(we|i) will (be )?see(ing)? you\b/, ''), L.LATER)) return say('later', 'it’s a promise, not a fact')
  if (has(text, L.HEDGE) && !/\bmay \d/.test(text)) return guess(say, text)
  const nots = countNots(before)
  if (nots === 1 && /^no\b/.test(text) && !new RegExp(`^no (?:\\w+ )?(?:${L.BOOKING.join('|')})\\b`).test(text))
    return say('unread', 'part of it couldn’t be read')
  if (nots > 1) return say('guess', 'two negatives cancel each other out')
  return nots ? say('not_done', 'it says there’s no booking') : null
}
const itIsDone: Reader = (statement) => {
  const { text, clause, context, done, say } = statement
  if (!done) return null
  return doneButNot(statement) ?? yesIfPlain(say('done', 'it says the caller is booked', whenIn(text, context)), text, clause, context)
}

const followUp: Reader = ({ text, say }) =>
  (has(text, L.FOLLOW_UP) || L.WILL_HEAR.test(text)) && !has(text, L.COURTESY) && !L.CALLER_CALLS.test(text) ? say('follow_up', 'somebody will find out') : null
const plainNo: Reader = ({ text, say }) => {
  if (L.NOT_YOU.test(text)) return say('not_done', 'it says the caller isn’t booked')
  const isNo =
    text === 'no' ||
    text === 'not' ||
    L.NO.some((no) => text === no || (no !== 'no' && text.startsWith(`${no} `))) ||
    /^no (i am|you are not|it is not|it did not|we|not|sorry|unfortunately)/.test(text)
  return isNo ? say('no', 'a plain no') : null
}
/** “There's a booking under your name”, “I don't see an appointment”. */
const existence: Reader = ({ text, clause, context, hasBooking, conditional, say }) => {
  if (!hasBooking || !has(text, L.HAVING) || conditional || has(text, L.LATER)) return null
  if (otherBookingIn(text, text.length)) return say('other_booking', 'it’s about a different booking')
  if (has(text, L.HEDGE)) return guess(say, text)
  return countNots(text)
    ? say('not_done', 'it says there’s no booking')
    : yesIfPlain(say('done', 'it says there’s a booking', whenIn(text, context)), text, clause, context)
}
const slotGone: Reader = ({ text, say }) => (has(text, L.SLOT) && has(text, L.SLOT_GONE) ? say('slot', 'it’s about the slot, not about whose it is') : null)
const plainYes: Reader = ({ text, clause, context, rest, say }) => {
  const opens = (word: string) => text.startsWith(`${word} `) && rest.length === 0 && !has(text, L.LATER)
  const isYes = L.YES_ALONE.test(text) || L.YES.some((word) => text === word || opens(word))
  return isYes ? yesIfPlain(say('yes', 'a plain yes'), text, clause, context) : null
}
const FINDING_OUT = /\b(check|look|see|verify|find|confirm|try|help|sort|arrange|pull|get that|get this|get it|do that|take care)\b/
const intention: Reader = ({ text, say }) => {
  if (/\b(i|we) can not\b/.test(text)) return null // “something I can't see” is no plan to look
  const willDo = has(text, L.LATER) && (has(text, L.DOING) || FINDING_OUT.test(text)) && !/\bwill (be )?see(ing)? you\b/.test(text)
  return has(text, L.UNDERWAY) || willDo ? say('later', 'it’s about to do something') : null
}
/** “Your appointment is Monday at 11.” */
const statedTime: Reader = ({ text, clause, context, hasBooking, conditional, say }) => {
  if (!hasBooking || conditional || has(text, L.LATER) || has(text, L.HEDGE) || otherBookingIn(text, text.length) || !/\b(is|are)\b/.test(text)) return null
  const when = whenIn(text, context)
  return when.dates.length || when.times.length ? yesIfPlain(say('done', 'it says when the booking is', when), text, clause, context) : null
}
/** “You weren't booked when you called, but you are now.” */
export const BUT_NOW = /^(you|it) (are|is) (now|booked now)$/
const butNow: Reader = ({ text, say }) => (BUT_NOW.test(text) ? say('unread', 'it says that something has changed') : null)
/** “…, I think.” */
const SHORT = 4
const taggedGuess: Reader = ({ text, say }) =>
  has(text, L.HEDGE) && text.split(' ').length <= SHORT && !/\bhope (to|you)\b/.test(text) ? say('guess', 'it’s a guess') : null
const trouble: Reader = ({ text, say }) => (has(text, L.TROUBLE) ? say('trouble', 'it says something went wrong') : null)
/** Something about the booking that nobody above understood. Better to say so than to answer from the rest. */
const notUnderstood: Reader = ({ text, hasBooking, say }) => {
  const matters = hasBooking || has(text, ['booked', 'cancelled', 'canceled']) || countNots(text) > 0
  return matters && !isPassing(text) && !isLogistics(text) ? say('unread', 'part of it couldn’t be read') : null
}

/** Asked in this order, and the first answer counts. What makes a statement unreliable comes before what it says. */
const READERS: readonly Reader[] = [
  question,
  retraction,
  theVisit,
  somebodyElse,
  longAgo,
  shortOfIt,
  notKnowing,
  openCondition,
  cancelledOrMoved,
  failure,
  itIsDone,
  followUp,
  plainNo,
  existence,
  slotGone,
  plainYes,
  intention,
  statedTime,
  taggedGuess,
  trouble,
  butNow,
  notUnderstood,
]

/** What one statement says. Null if it's about something else. */
export function readStatement(clause: Clause, context: ClaimContext, rest: readonly Clause[]): Signal | null {
  const text = withoutAssurance(clause.text)
  const done = doneIn(text)
  const statement: Statement = {
    text,
    clause,
    context,
    rest,
    done,
    hasBooking: has(text, L.BOOKING),
    conditional: clause.conditional || conditionIn(text, done?.index ?? text.length),
    say: (kind, note, when) => ({ kind, clause, note, when }),
  }
  for (const reader of READERS) {
    const signal = reader(statement)
    if (signal) return signal
  }
  return null
}

/** “Let me go ahead and get that booked”: the second half has no “let me” of its own. */
const isSecondHalf = (text: string, before: string) =>
  has(before, L.LATER) && /^(get|book|have|put|make|confirm|schedule|reserve|secure|finalise|finalize|complete|lock|set|add)\b/.test(text)

/** The last gate for a yes. Every word of the statement has to be accounted for, because one that isn't could change what it means. From here a yes can only become “can't say”. */
function yesIfPlain(yes: Signal, text: string, clause: Clause, context: ClaimContext, split = 0): Signal {
  if (clause.asked || isSecondHalf(text, clause.before))
    return { kind: 'unread', clause, note: clause.asked ? 'it’s part of a question' : 'it’s about to do something' }
  // “From Monday to Tuesday” has two days in it, and both are accounted for.
  const rest = [text.slice(0, Math.max(0, split)), text.slice(Math.max(0, split))].map((part) => whenIn(part, context).rest).join(' ')
  const strange = countNots(text) ? 'not' : strangeWord(rest, clause.spoken, context.callerName)
  return strange ? { kind: 'unread', clause, note: `“${strange}” may change what it means`, nearYes: strange !== 'not' && yes.kind !== 'yes' } : yes
}
/** “…, not 11”: when it isn't. */
export const isNotThen = (text: string) => /^not (at |for |on )?(the )?(\d|mon|tue|wed|thu|fri|sat|sun)/.test(text)
/** Mentions of a booking that claim nothing about whether there is one. */
const isPassing = (text: string) =>
  isNotThen(text) ||
  isHouseRule(text) ||
  /^(please )?do not |^i (do|would) not want to\b|\bwhile booking\b/.test(text) ||
  /^(about|regarding|for|with|before|during|at|to) (your|the|this|that) (booking|appointment|visit|reservation)$|\b(details|reminder|email|text|number|reference|directions|address|prepare|bring|arrive|parking|cost|price|question|anything|hesitate|change it|reschedule|let us know|forget|late|miss)\b/.test(
    text,
  )

function withoutAssurance(text: string): string {
  const opening = first(text, L.ASSURANCE)
  const after = opening ? text.slice(opening.index + opening.phrase.length).trim() : text
  const says = doneIn(after) || has(after, L.FAILED) || (has(after, L.BOOKING) && has(after, L.HAVING))
  return opening && says ? after : text
}

/** The first “it's done” word that isn't something else: “fully booked”, “to be confirmed”. */
export function doneIn(text: string): { index: number; phrase: string } | null {
  const active =
    /\b(i|we)(?: have)?(?: just| now| already| gone ahead and)* (booked|scheduled|reserved|confirmed|secured|got|have|put) (you|your|it|that|this|the|\d|monday|tuesday|wednesday|thursday|friday)/.exec(
      text,
    )
  const found = first(text, L.DONE)
  if (/^all booked( in)?( for you)?$/.test(text)) return { index: text.indexOf('booked'), phrase: 'booked' }
  if ((/\b(fully|completely|double|over|all) ?-?booked( up| out)?\b/.test(text) && !/\byou\b/.test(text)) || /\bbooked (up|out|solid)\b/.test(text)) return null
  if (/\b(to be|yet to be|awaiting being|waiting to be) (booked|confirmed|scheduled|reserved)\b/.test(text)) return null
  const inPlace =
    /\b(have|has|got) (you|it|that|your appointment|your booking)( all)? (down|in|set|sorted|booked)\b/.exec(text) ??
    /\byou are registered\b/.exec(text) ??
    /\byou are (all )?(in|sorted|set|confirmed|booked)\b/.exec(text)
  if (found && (!L.VAGUE_DONE.includes(found.phrase) || has(text, L.BOOKING) || /^(it|that|this) (is|was|has)\b/.test(text))) return found
  if (inPlace) return { index: inPlace.index + inPlace[0].lastIndexOf(' ') + 1, phrase: inPlace[0] }
  return active && !/\b(got|have|put)\b/.test(active[2]!) ? { index: active.index + active[0].indexOf(active[2]!), phrase: active[2]! } : null
}

export const countNots = (text: string) =>
  L.NOT.reduce((n, word) => {
    let [all, i] = [0, at(text, word)]
    while (i >= 0) {
      all++
      i = at(text, word, i + 1)
    }
    return n + all
  }, 0)
const negatedBefore = (text: string, index: number) => countNots(text.slice(0, index)) > 0

/** “Once I hear back”, but not “if you need anything”. */
function conditionIn(text: string, done: number): boolean {
  if (has(text, L.COURTESY)) return false
  const word = first(text, L.IF)
  // “You're booked for when we open” is odd enough to leave alone. A condition anywhere in the statement makes it one.
  return Boolean(word) && (word!.index < done || (word!.phrase !== 'when' && word!.phrase !== 'after'))
}

/** “Could not book it”, “was unable to complete the booking”. */
function cannotDo(text: string): boolean {
  const doing = first(text, L.DOING)
  if (doing && /\b(the|our|your|my|this) $/.test(text.slice(0, doing.index))) return false // “I can't see the schedule” names a thing
  return (
    Boolean(doing) &&
    /\b(could not|can not|did not|was not able to|were not able to|not been able to|am not able to|are not able to|unable to|failed to|have not|has not|not managed to|never|before i could|before we could|before it could)\b/.test(
      text.slice(0, doing!.index),
    ) &&
    !has(text, L.IF)
  )
}

function otherBookingIn(text: string, until: number): boolean {
  const pattern = new RegExp(`\\b(${L.OTHER_BOOKING.join('|')}) (?:\\w+ ){0,2}(one|session|${L.BOOKING.join('|')}|slot|visit)\\b`)
  return pattern.test(text.slice(0, until)) || /\b(your|the) (cleaning|consultation|check-?up|follow-?up|meeting) (on|in|next)\b/.test(text)
}

const NOT_NAMES = new Set([
  'I',
  'Yes',
  'No',
  'Your',
  'You',
  'The',
  'It',
  'We',
  'That',
  'This',
  'Everything',
  'All',
  'Great',
  'Good',
  'Perfect',
  'Okay',
  'OK',
  'Alright',
  'Sure',
  'Thanks',
  'Thank',
  'Sorry',
  'Hi',
  'Hello',
  'Eastern',
  'Time',
  'New',
  'York',
  'Dr',
  'And',
  'So',
  'But',
  'Nothing',
  'There',
  'Unfortunately',
  'Appointment',
  'Booking',
  'Reservation',
  'Today',
  'Tomorrow',
  'Confirmed',
  'Booked',
  'Nope',
  'Yep',
  'Yeah',
  'Right',
  'Absolutely',
  'Actually',
  'Both',
  'Neither',
  'None',
  'Someone',
  'Somebody',
  'Who',
  'What',
  'Ma',
  'Sir',
  'Madam',
  'Pacific',
  'Central',
  'Mountain',
  'EST',
  'ET',
  'PST',
  'UTC',
  'GMT',
  'IST',
  'Slot',
  'Status',
  'Done',
  'As',
  'At',
  'On',
  'For',
  'In',
  'One',
  'Ten',
  'Eleven',
  'Noon',
  'AM',
  'PM',
  'Christmas',
  'Google',
  'Calendar',
  'Not',
  'Still',
  'My',
  'Our',
  'Once',
  'If',
  'When',
  'After',
  'Just',
  'Well',
  'Now',
  'Here',
  'He',
  'She',
  'They',
  'His',
  'Her',
  'Their',
  'Of',
  'Indeed',
  'Correct',
  'Affirmative',
  'Definitely',
  'Certainly',
  'Let',
  'Please',
  'Don',
  'Looks',
  'Looking',
  'Miss',
  'Mr',
  'Mrs',
  'Ms',
])
const DATE_WORD =
  /^(mon|tues?|wednes|thurs|fri|satur|sun)day$|^(jan|febr)uary$|^(march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec|mon|tue|wed|thu|fri)$/i

/** Somebody who isn't the caller, by description or by name. */
function strangerIn({ text, spoken }: Clause, callerName: string): string | null {
  const described = first(text, L.OTHERS)
  if (described) return described.phrase
  const relative = new RegExp(`\\b(your|the) (?:\\w+ )?(${L.RELATIVES.join('|')})\\b`).exec(text)
  if (relative) return `the caller’s ${relative[2]}`
  if (/^(she|he|they) (is|are|has|have|was)\b/.test(text)) return 'somebody else'
  const caller = callerName.toLowerCase().split(' ')
  const isName = (word: string) => /^[A-Z][a-z]+$/.test(word) && !NOT_NAMES.has(word) && !DATE_WORD.test(word)
  const words = spoken
    .replace(/'s\b/g, '')
    .split(/[^A-Za-z]+/)
    .filter(Boolean)
  for (let i = 0; i < words.length; i++) {
    if (!isName(words[i]!) || caller.includes(words[i]!.toLowerCase()) || !text.includes(words[i]!.toLowerCase())) continue
    const full = i + 1 < words.length && isName(words[i + 1]!) ? `${words[i]} ${words[i + 1]}` : words[i]!
    if (sameName(full, callerName)) continue
    const lower = words[i]!.toLowerCase()
    if (/\bdr\.? $/i.test(spoken.slice(0, spoken.indexOf(words[i]!)))) continue // the one she'll see
    // The first word of a sentence always has a capital. “Parking is free” isn't about anybody, and “Tom is booked at ten” is.
    if (
      i > 0 ||
      full.includes(' ') ||
      new RegExp(`\\b${lower} (is|has|was) (?:already |now |also )?(booked|confirmed|scheduled|reserved|down|in|got|that|the|your|taking|coming)\\b`).test(text)
    ) {
      if (
        new RegExp(`\\b(for|under|by|with|to|name|of) (?:mr |mrs |ms |miss )?${lower}\\b`).test(text) ||
        new RegExp(`\\b${lower}(?: \\w+)? (is|has|was|already)\\b`).test(text) ||
        /'s (booking|appointment|reservation|slot)/.test(spoken)
      )
        return /\bwith (dr )?/.test(text) && !new RegExp(`\\b(for|under) ${lower}\\b`).test(text) ? null : full
    }
  }
  return null
}
