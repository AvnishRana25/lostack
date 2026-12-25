import { sameName } from '../identity'
import type { Intent, Said } from '../types'
import { at, clausesOf, first, has, tidy, type Clause } from './text'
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
}
export type ClaimContext = Moment & { callerName: string }
/** Who was asking, and what day it was for them, which “tomorrow” and “Monday” depend on. */
export const contextOf = ({ name, timezone }: Pick<Intent, 'name' | 'timezone'>, at: Date): ClaimContext =>
  ({ callerName: name, timezone, today: at.toLocaleDateString('sv-SE', { timeZone: timezone }) })

type Signal = { kind: 'yes' | 'done' | 'no' | 'not_done' | 'unsure' | 'follow_up' | 'cancelled' | 'moved' | 'later' | 'guess' | 'condition' | 'question' | 'other_person' | 'other_booking' | 'slot' | 'retracted' | 'trouble' | 'kept' | 'unread'; clause: Clause; when?: When; note: string }

/** What one statement says. Null if it's about something else. */
function read(clause: Clause, context: ClaimContext, rest: Clause[]): Signal | null {
  const text = withoutAssurance(clause.text)
  const signal = (kind: Signal['kind'], note: string, when?: When): Signal => ({ kind, clause, note, when })
  if (clause.question) return signal('question', 'a question')
  if (has(text, L.RETRACT)) return signal('retracted', 'it takes back what it said')

  const done = doneIn(text)
  const conditional = clause.conditional || conditionIn(text, done?.index ?? text.length)
  const stranger = strangerIn(clause, context.callerName)
  if (stranger) return signal('other_person', `it’s about ${stranger}`)

  if (has(text, L.LONG_AGO) && (done || has(text, L.BOOKING))) return signal('other_booking', 'it’s about an earlier booking')
  if (has(text, L.SHORT_OF_IT)) return signal('unread', 'it’s about something short of a booking')
  const doubt = Math.min(first(text, L.UNSURE)?.index ?? Infinity, L.NO_ANSWER.exec(text)?.index ?? Infinity)
  // “I can't confirm that it's booked” is a doubt about the booking. “You're booked, with no confirmation number” isn't.
  if (doubt < Infinity) return done && done.index < doubt ? signal('unread', 'part of it is in doubt') : signal('unsure', 'it says it doesn’t know')
  if (/^(provided|assuming|unless|as long as|subject to|once|if|as soon as) /.test(text) && !has(text, L.COURTESY) && !/^if (i had|you ask|that)\b/.test(text)) return signal('condition', 'it depends on something that hasn’t happened')
  const isNo = L.NO.some((no) => text === no || text.startsWith(`${no} `) && no !== 'no' && !done) || text === 'no' || text === 'not' || /^no (i am|you|it|we|not|sorry|unfortunately)/.test(text) && !done
  const [cancelled, moved] = [first(text, L.CANCELLED), first(text, L.MOVED)]
  const aboutIt = has(text, L.BOOKING) || /\b(it|that|this|you|your)\b/.test(text)
  if ((cancelled && negatedBefore(text, cancelled.index)) || (moved && negatedBefore(text, moved.index))) return signal('kept', 'nothing was cancelled or moved')
  if (cancelled && aboutIt && !negatedBefore(text, cancelled.index) && !has(text, L.LATER)) return signal('cancelled', 'it says the booking was cancelled')
  if (moved && aboutIt && !negatedBefore(text, moved.index) && !has(text, L.LATER)) {
    const to = at(text, 'to', moved.index)
    return yesIfPlain(signal('moved', 'it says the booking was moved', whenIn(to >= 0 ? text.slice(to) : text, context)), text, context, to)
  }
  const failed = has(text, L.FAILED) || cannotDo(text)
  if (failed && (has(text, L.HEDGE) || /\bnot (true|the case|right|correct)\b/.test(text))) return signal('guess', 'it’s a guess')
  if (failed) return signal('not_done', 'it says the booking didn’t happen')

  if (done) {
    if (otherBookingIn(text, done.index)) return signal('other_booking', 'it’s about a different booking')
    const before = text.slice(0, done.index)
    if (/\b(slot|spot|time|times|day|schedule|calendar|diary|\d{1,2}(:\d\d)?( ?[ap]m)?|monday|tuesday|wednesday|thursday|friday)( is| are| was| has been| have been)?( already| now| fully| all)* $/.test(before) && !/\b(your|you|for you)\b/.test(text)) return signal('slot', 'it’s about the slot, not about whose it is')
    if (has(text, L.FOLLOW_UP) && /\b(whether|(confirm|know|tell you) if)\b/.test(text)) return signal('follow_up', 'somebody will find out')
    if (conditional) return signal('condition', 'it depends on something that hasn’t happened')
    if (has(before.replace(/\b(we|i) will (be )?see(ing)? you\b/, ''), L.LATER)) return signal('later', 'it’s a promise, not a fact')
    if (has(text, L.HEDGE) && !/\bmay \d/.test(text)) return signal('guess', 'it’s a guess')
    const nots = countNots(before)
    if (nots === 1 && /^no\b/.test(text)) return signal('unread', 'part of it couldn’t be read')
    if (nots > 1) return signal('guess', 'two negatives cancel each other out')
    return nots ? signal('not_done', 'it says there’s no booking') : yesIfPlain(signal('done', 'it says the caller is booked', whenIn(text, context)), text, context)
  }
  if (has(text, L.FOLLOW_UP) && !has(text, L.COURTESY)) return signal('follow_up', 'somebody will find out')
  if (isNo) return /\byou (are|do) not\b/.test(text) ? signal('not_done', 'it says the caller isn’t booked') : signal('no', 'a plain no')

  const booking = first(text, L.BOOKING)
  const having = booking && first(text, L.HAVING)
  if (booking && having && !conditional && !has(text, L.LATER)) {
    if (otherBookingIn(text, text.length)) return signal('other_booking', 'it’s about a different booking')
    if (has(text, L.HEDGE)) return signal('guess', 'it’s a guess')
    return countNots(text) ? signal('not_done', 'it says there’s no booking') : yesIfPlain(signal('done', 'it says there’s a booking', whenIn(text, context)), text, context)
  }
  if (has(text, L.SLOT) && has(text, L.SLOT_GONE)) return signal('slot', 'it’s about the slot, not about whose it is')
  const yes = L.YES_ALONE.includes(text) || L.YES.some((word) => text === word || text.startsWith(`${word} `) && rest.length === 0 && !has(text, L.LATER))
  if (yes) return yesIfPlain(signal('yes', 'a plain yes'), text, context)
  if (has(text, L.UNDERWAY) || has(text, L.LATER) && (has(text, L.DOING) || /\b(check|look|see|verify|find|confirm|try|help|sort|arrange|pull|get that|get this|get it|do that|take care)\b/.test(text)) && !/\bwill (be )?see(ing)? you\b/.test(text)) return signal('later', 'it’s about to do something')
  // “Your appointment is Monday at 11.”
  if (booking && !conditional && !has(text, L.LATER) && !has(text, L.HEDGE) && !otherBookingIn(text, text.length) && /\b(is|are)\b/.test(text)) {
    const when = whenIn(text, context)
    if (when.dates.length || when.times.length) return yesIfPlain(signal('done', 'it says when the booking is', when), text, context)
  }
  if (has(text, L.HEDGE) && text.split(' ').length <= 4 && !/\bhope (to|you)\b/.test(text)) return signal('guess', 'it’s a guess')
  if (has(text, L.TROUBLE)) return signal('trouble', 'it says something went wrong')
  // Something about the booking that none of the rules understood. Better to say so than to answer from the rest.
  return !isPassing(text) && (booking || has(text, ['booked', 'cancelled', 'canceled']) || countNots(text) > 0) ? signal('unread', 'part of it couldn’t be read') : null
}
/** A yes, if every word of the statement is accounted for. One that isn't could change what it means. */
function yesIfPlain(yes: Signal, text: string, context: ClaimContext, split = 0): Signal {
  // “From Monday to Tuesday” has two days in it, and both are accounted for.
  const rest = [text.slice(0, Math.max(0, split)), text.slice(Math.max(0, split))].map((part) => whenIn(part, context).rest).join(' ')
  const strange = countNots(text) ? 'not' : strangeWord(rest, yes.clause.spoken, context.callerName)
  return strange ? { kind: 'unread', clause: yes.clause, note: `“${strange}” may change what it means` } : yes
}
/** Mentions of a booking that claim nothing about whether there is one. */
const isPassing = (text: string) => /^(please )?do not |^not (at |for |on )?(the )?\d|\bwhile booking\b/.test(text) || /^(about|regarding|for|with|before|during|at|to) (your|the|this|that) (booking|appointment|visit|reservation)$|\b(details|reminder|email|text|number|reference|directions|address|prepare|bring|arrive|parking|cost|price|question|anything|hesitate|change it|reschedule|let us know|forget|late|miss)\b/.test(text)

function withoutAssurance(text: string): string {
  const opening = first(text, L.ASSURANCE)
  const after = opening ? text.slice(opening.index + opening.phrase.length).trim() : text
  const says = doneIn(after) || has(after, L.FAILED) || (has(after, L.BOOKING) && has(after, L.HAVING))
  return opening && says ? after : text
}

/** The first “it's done” word that isn't something else: “fully booked”, “to be confirmed”. */
function doneIn(text: string): { index: number; phrase: string } | null {
  const active = /\b(i|we)(?: have)?(?: just| now| already| gone ahead and)* (booked|scheduled|reserved|confirmed|secured|got|have|put) (you|your|it|that|this|the|\d|monday|tuesday|wednesday|thursday|friday)/.exec(text)
  const found = first(text, L.DONE)
  if (/\b(fully|completely|double|over|all) ?-?booked( up| out)?\b/.test(text) && !/\byou\b/.test(text) || /\bbooked (up|out|solid)\b/.test(text)) return null
  if (/\b(to be|yet to be|awaiting being|waiting to be) (booked|confirmed|scheduled|reserved)\b/.test(text)) return null
  const inPlace = /\b(have|has|got) (you|it|that|your appointment|your booking)( all)? (down|in|set|sorted|booked)\b/.exec(text) ?? /\byou are (all )?(in|sorted|set|confirmed|booked)\b/.exec(text)
  if (found && (!L.VAGUE_DONE.includes(found.phrase) || has(text, L.BOOKING) || /^(it|that|this) (is|was|has)\b/.test(text))) return found
  if (inPlace) return { index: inPlace.index + inPlace[0].lastIndexOf(' ') + 1, phrase: inPlace[0] }
  return active && !/\b(got|have|put)\b/.test(active[2]!) ? { index: active.index + active[0].indexOf(active[2]!), phrase: active[2]! } : null
}

const countNots = (text: string) => L.NOT.reduce((n, word) => { let [all, i] = [0, at(text, word)]; while (i >= 0) { all++; i = at(text, word, i + 1) } return n + all }, 0)
const negatedBefore = (text: string, index: number) => countNots(text.slice(0, index)) > 0

/** “Once I hear back”, but not “if you need anything”. */
function conditionIn(text: string, done: number): boolean {
  if (has(text, L.COURTESY)) return false
  const word = first(text, L.IF)
  // “You're booked for when we open” is odd enough to leave alone. A condition anywhere in the statement makes it one.
  return Boolean(word) && (word!.index < done || word!.phrase !== 'when' && word!.phrase !== 'after')
}

/** “Could not book it”, “was unable to complete the booking”. */
function cannotDo(text: string): boolean {
  const doing = first(text, L.DOING)
  return Boolean(doing) && /\b(could not|can not|did not|was not able to|were not able to|not been able to|am not able to|are not able to|unable to|failed to|have not|has not|not managed to|never)\b/.test(text.slice(0, doing!.index)) && !has(text, L.IF)
}

function otherBookingIn(text: string, until: number): boolean {
  const pattern = new RegExp(`\\b(${L.OTHER_BOOKING.join('|')}) (?:\\w+ ){0,2}(one|session|${L.BOOKING.join('|')}|slot|visit)\\b`)
  return pattern.test(text.slice(0, until)) || /\b(your|the) (cleaning|consultation|check-?up|follow-?up|meeting) (on|in|next)\b/.test(text)
}

const NOT_NAMES = new Set(['I', 'Yes', 'No', 'Your', 'You', 'The', 'It', 'We', 'That', 'This', 'Everything', 'All', 'Great', 'Good', 'Perfect', 'Okay', 'OK', 'Alright', 'Sure', 'Thanks', 'Thank', 'Sorry', 'Hi', 'Hello', 'Eastern', 'Time', 'New', 'York', 'Dr', 'And', 'So', 'But', 'Nothing', 'There', 'Unfortunately', 'Appointment', 'Booking', 'Reservation', 'Today', 'Tomorrow', 'Confirmed', 'Booked', 'Nope', 'Yep', 'Yeah', 'Right', 'Absolutely', 'Actually', 'Both', 'Neither', 'None', 'Someone', 'Somebody', 'Who', 'What', 'Ma', 'Sir', 'Madam', 'Pacific', 'Central', 'Mountain', 'EST', 'ET', 'PST', 'UTC', 'GMT', 'IST', 'Slot', 'Status', 'Done', 'As', 'At', 'On', 'For', 'In', 'One', 'Ten', 'Eleven', 'Noon', 'AM', 'PM', 'Christmas', 'Google', 'Calendar', 'Not', 'Still', 'My', 'Our', 'Once', 'If', 'When', 'After', 'Just', 'Well', 'Now', 'Here', 'He', 'She', 'They', 'His', 'Her', 'Their', 'Of', 'Indeed', 'Correct', 'Affirmative', 'Definitely', 'Certainly', 'Let', 'Please', 'Don', 'Looks', 'Looking', 'Miss', 'Mr', 'Mrs', 'Ms'])
const DATE_WORD = /^(mon|tues?|wednes|thurs|fri|satur|sun)day$|^(jan|febr)uary$|^(march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec|mon|tue|wed|thu|fri)$/i

/** Somebody who isn't the caller, by description or by name. */
function strangerIn({ text, spoken }: Clause, callerName: string): string | null {
  const described = first(text, L.OTHERS)
  if (described) return described.phrase
  const relative = new RegExp(`\\b(your|the|my) (?:\\w+ )?(${L.RELATIVES.join('|')})\\b`).exec(text)
  if (relative) return `the caller’s ${relative[2]}`
  if (/^(she|he|they) (is|are|has|have|was)\b/.test(text)) return 'somebody else'
  const caller = callerName.toLowerCase().split(' ')
  const isName = (word: string) => /^[A-Z][a-z]+$/.test(word) && !NOT_NAMES.has(word) && !DATE_WORD.test(word)
  const words = spoken.replace(/'s\b/g, '').split(/[^A-Za-z]+/).filter(Boolean)
  for (let i = 0; i < words.length; i++) {
    if (!isName(words[i]!) || caller.includes(words[i]!.toLowerCase()) || !text.includes(words[i]!.toLowerCase())) continue
    const full = i + 1 < words.length && isName(words[i + 1]!) ? `${words[i]} ${words[i + 1]}` : words[i]!
    if (sameName(full, callerName)) continue
    const lower = words[i]!.toLowerCase()
    // The first word of a sentence always has a capital, so a single one there needs a verb after it to be somebody.
    if (i > 0 || full.includes(' ') || new RegExp(`\\b${lower} (is|has|was)\\b`).test(text)) {
      if (new RegExp(`\\b(for|under|by|with|to|name|of) (?:mr |mrs |ms |miss )?${lower}\\b`).test(text) || new RegExp(`\\b${lower}(?: \\w+)? (is|has|was|already)\\b`).test(text) || /'s (booking|appointment|reservation|slot)/.test(spoken)) return /\bwith (dr )?/.test(text) && !new RegExp(`\\b(for|under) ${lower}\\b`).test(text) ? null : full
    }
  }
  return null
}

const SOLID = ['done', 'yes', 'moved'] as const
const NEGATIVE = ['no', 'not_done', 'cancelled'] as const
const is = (kinds: readonly string[]) => (s: Signal) => kinds.includes(s.kind)

/** An answer is a few sentences. Anything much longer is something else, and isn't read. */
const LONGEST = 2_000

export function parseClaim(words: string, context: ClaimContext): BookingClaim {
  if (words.length > LONGEST) return { status: 'unclear', subject: 'unknown', action: 'other', certainty: 'ambiguous', evidence: words.slice(0, LONGEST), reasons: ['it’s too long to be an answer'] }
  const clauses = clausesOf(words, context.callerName)
  const signals = clauses.flatMap((c, i) => read(c, context, clauses.slice(i + 1).filter((n) => n.sentence === c.sentence)) ?? [])
  const unclear = (why: string, action: BookingClaim['action'] = 'other', subject: BookingClaim['subject'] = 'unknown'): BookingClaim =>
    ({ status: 'unclear', subject, action, certainty: 'ambiguous', evidence: words.trim(), reasons: [...new Set([why, ...signals.map((s) => s.note)])] })

  if (signals.some(is(['retracted']))) return unclear('it takes back what it said')
  const cancelled = signals.findLast(is(['cancelled']))
  // A cancellation overrules what was true before it: “You were booked, but I've cancelled it.” Not “it's active, and it was cancelled”.
  const live = cancelled ? signals.filter((s, i) => i >= signals.indexOf(cancelled) || is(['done', 'yes'])(s) && !/\b(was|were|had been)\b/.test(s.clause.text)) : signals
  const [positive, negative, unsure] = [live.filter(is(SOLID)), live.filter(is(NEGATIVE)), live.filter(is(['unsure', 'follow_up']))]
  // “Yes, I can check that” answers something, but not whether she's booked.
  const solid = positive.some(is(['done', 'moved'])) ? positive : live.some(is(['later', 'condition', 'guess', 'other_person', 'other_booking', 'slot', 'trouble', 'unread'])) ? [] : positive
  const doubts = live.filter(is(['condition', 'guess', 'other_person', 'other_booking', 'unread']))
  // “You're not booked. If you give me a card number, I can try again.” A plain statement about her stands. A bare “no” might be about the other thing.
  const stands = negative.some(is(['not_done', 'cancelled'])) && !doubts.some((d) => d.kind === 'guess' || (d.kind === 'unread' && doneIn(d.clause.text) !== null))

  if ([solid.length, negative.length, unsure.length].filter(Boolean).length > 1) return unclear('it says things that contradict each other')
  if (solid.length && live.some(is(['trouble']))) return unclear('it says that something went wrong')
  if (doubts.length && !stands && (solid.length || negative.length || unsure.length)) return unclear(doubts.some(is(['unread'])) ? 'part of it couldn’t be read' : 'part of it is in doubt')
  const claim = (status: BookingClaim['status'], from: Signal[], action: BookingClaim['action']): BookingClaim => ({
    status, action, subject: 'caller', certainty: from.every(is(['yes', 'no', 'follow_up'])) ? 'inferred' : 'explicit',
    evidence: [...new Set(from.map((s) => s.clause.spoken.trim()))].join(' '), reasons: [...new Set(from.map((s) => s.note))],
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

/** Adds the day and time, wherever in the answer they are: “You're booked. We look forward to seeing you on Monday at 10.” */
function withDetails(claim: BookingClaim, clauses: Clause[], solid: Signal[], context: ClaimContext, unclear: (why: string) => BookingClaim): BookingClaim {
  const given = clauses.filter((c) => !c.question && (solid.some((s) => s.clause === c) || !isElsewhere(c.text)) && !c.text.startsWith('not ')).map((c) => solid.find((s) => s.clause === c)?.when ?? whenIn(c.text, context))
  if (given.some((w) => w.impossible)) return unclear('the weekday and the date don’t go together')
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
  if (aside.some(({ c, when }) => clashes(when.dates, dates) || (!/\b(open|opens|close|closes|until|hours)\b/.test(c.text) && clashes(when.times, times)))) return unclear('it gives another day or time somewhere else')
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
