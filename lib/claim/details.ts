import type { BookingClaim, ClaimContext } from '.'
import type { Unclear } from './combine'
import { isLogistics } from './known'
import * as L from './lexicon'
import { countNots, type Signal } from './read'
import { at, tidy, type Clause } from './text'
import { namesATime, SEVERAL, whenIn, type When } from './when'

type Details = Pick<BookingClaim, 'date' | 'time' | 'otherDates' | 'otherTimes' | 'timezone'>
/** The day and time, wherever in the answer they are: “You're booked. We look forward to seeing you on Monday at 10.” */
export function detailsOf(clauses: readonly Clause[], solid: readonly Signal[], context: ClaimContext): Details | Unclear {
  const about = clauses.filter(
    (c) =>
      !c.question &&
      (solid.some((s) => s.clause === c) || !(isElsewhere(c.text) || isAboutMessage(c.text) || isLogistics(c.text))) &&
      !c.text.startsWith('not '),
  )
  const given = about.map((c) => solid.find((s) => s.clause === c)?.when ?? whenIn(c.text, context))
  if (given.some((w) => w.impossible)) return { why: 'the weekday and the date don’t go together', doubt: 'details' }
  if (given.some((w) => w.leftover)) return { why: 'it gives a number that could be a day or a time' }
  const corrected = isCorrection(about.filter((_, i) => given[i]!.dates.length || given[i]!.times.length))
  const pick = (all: string[][]): string[] | null => {
    const said = all.filter((v) => v.length)
    const differ = said.some((v) => v.includes(SEVERAL)) || said.some((v) => !v.some((reading) => said.every((other) => other.includes(reading))))
    if (!differ) return said[0] ?? []
    const last = said.at(-1)?.filter((v) => v !== SEVERAL) ?? []
    return corrected && last.length ? last.slice(-1) : null
  }
  const [dates, times] = [pick(given.map((w) => w.dates)), pick(given.map((w) => w.times))]
  if (!dates || !times) return { why: 'it gives a day or time that can’t be pinned down' }
  // “Bring your ID on Tuesday” isn't about the booking, and still says when she thinks it is.
  const aside = clauses
    .filter((c) => !c.question && !solid.some((s) => s.clause === c) && isElsewhere(c.text) && !isAboutMessage(c.text))
    .map((c) => ({ c, when: whenIn(c.text, context) }))
  const clashes = (said: string[], claimed: string[]) => said.length > 0 && !said.some((v) => claimed.includes(v))
  if (aside.some(({ c, when }) => clashes(when.dates, dates) || (!/\b(open|opens|close|closes|until|hours)\b/.test(c.text) && clashes(when.times, times))))
    return { why: 'it gives another day or time somewhere else', doubt: 'details' }
  const zone = given.find((w) => w.zone)?.zone
  return {
    ...(dates[0] ? { date: dates[0] } : {}),
    ...(dates.length > 1 ? { otherDates: dates.slice(1) } : {}),
    ...(times[0] ? { time: times[0] } : {}),
    ...(times.length > 1 ? { otherTimes: times.slice(1) } : {}),
    ...(zone ? { timezone: zone } : {}),
  }
}
/** “Monday at 11, sorry, 10.” The word has to stand between the two. “Sorry for the wait” or “have a great Sunday” corrects nothing. */
function isCorrection(mentions: readonly Clause[]): boolean {
  const last = mentions.at(-1)
  if (!last) return false
  const text = tidy(last.spoken)
  const isLater = mentions.some((c) => c.sentence < last.sentence)
  return L.CORRECTION.some((word) => {
    const i = at(text, word)
    return i >= 0 && namesATime(text.slice(i)) && (isLater || namesATime(text.slice(0, i)))
  })
}
/** A day or time that isn't the appointment's: opening hours, when to arrive, what else was free. */
const isElsewhere = (text: string) =>
  /\b(arrive|open|opens|close|closes|bring|until|before|minutes?|free|available|instead|taken|gone|opening hours|if|call us|call me|reach us|cancelled|canceled)\b/.test(
    text,
  )

/** “We'll send a reminder on Sunday”: that's when they write, not when the appointment is. */
const isAboutMessage = (text: string) =>
  /\b(send|sent|receive|get|text|email|call|ring|phone|remind)\b/.test(text) && /\b(will|should|going to|on its way)\b/.test(text)

/** Every day and time it seems to give for the booking, when the whole can't be read. One entry for each statement. */
export const mentioned = (clauses: readonly Clause[], context: ClaimContext): Pick<When, 'dates' | 'times'>[] =>
  clauses
    .filter((c) => !c.question && !countNots(c.text) && !isElsewhere(c.text) && !isAboutMessage(c.text))
    .map((c) => whenIn(c.text, context))
    .filter((w) => w.dates.length || w.times.length)
    .map(({ dates, times }) => ({ dates, times }))
