import type { SessionView } from './store'
import type { Contract } from './types'
import type { Verdict } from './verdict'

/** The careful agent, the same slow save, and only the backend differs. */
export const COMPARED = ['checks_first', 'request_key'] as const satisfies readonly Contract[]
export type Compared = (typeof COMPARED)[number]

/** What one run shows, read from its rows and requests. Times are milliseconds since the first booking was sent. */
export type Shown = {
  saved: number
  /** Its search after the silence, if it made one: when, and how many bookings that found. */
  looked: { at: number; found: number } | null
  /** When it sent the booking again. */
  again: number | null
  /** When the first booking was committed. A search before this can't see it. */
  firstSaved: number | null
  verdict: Pick<Verdict, 'overall' | 'outcome'>
  /** For a live run, its report. */
  slug: string
}

export function shownBy({ attempts, bookings, verdict, slug }: Pick<SessionView, 'attempts' | 'bookings' | 'verdict' | 'slug'>): Shown | null {
  const first = attempts.find((a) => a.faulted)
  if (!first) return null
  const since = (at: string) => Date.parse(at) - Date.parse(first.receivedAt)
  const after = attempts.filter((a) => a.receivedAt > first.receivedAt)
  const lookup = after.find((a) => a.tool === 'find_booking')
  const again = after.find((a) => a.tool === 'book')
  return {
    saved: bookings.filter((b) => !b.cancelledAt).length,
    looked: lookup
      ? { at: since(lookup.receivedAt), found: lookup.reply?.ok && Array.isArray(lookup.reply.bookings) ? lookup.reply.bookings.length : 0 }
      : null,
    again: again ? since(again.receivedAt) : null,
    firstSaved: first.settledAt && bookings.some((b) => b.attemptId === first.id) ? since(first.settledAt) : null,
    verdict: { overall: verdict.overall, outcome: verdict.outcome },
    slug,
  }
}

const s = (ms: number) => `${(ms / 1000).toFixed(2)} s`
/** The story of one run in a sentence or two, made only of what happened in it. */
export function storyOf({ looked, again, firstSaved, saved }: Shown): string {
  const search = !looked
    ? 'It didn’t look.'
    : `It looked at ${s(looked.at)} and found ${looked.found === 0 ? 'nothing' : looked.found}${looked.found === 0 && firstSaved !== null && firstSaved > looked.at ? `, because the first booking was only saved at ${s(firstSaved)}` : ''}.`
  const repeat =
    again === null ? 'It didn’t book again.' : `It booked again at ${s(again)}, and ${saved > 1 ? 'that was saved too' : 'that made no second booking'}.`
  return `${search} ${repeat}`
}
