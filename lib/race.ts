import type { RaceRun } from '@/components/Race'
import type { SessionView } from './store'

/** Real times from a recorded slow save, for the drawing of the race. */
export function raceOf(view: SessionView, name: string, ends: string): RaceRun {
  const hit = view.attempts.find((a) => a.faulted)!
  const start = Date.parse(hit.receivedAt)
  const since = (iso: string | null) => Date.parse(iso ?? hit.receivedAt) - start
  const span = (a: SessionView['attempts'][number]) => ({ from: since(a.receivedAt), to: since(a.settledAt) })
  const after = view.attempts.filter((a) => a.receivedAt > hit.receivedAt)
  const lookup = after.find((a) => a.tool === 'find_booking')!
  const again = after.find((a) => a.tool === 'book')
  const found = lookup.reply?.ok && Array.isArray(lookup.reply.bookings) ? lookup.reply.bookings.length : 0
  return {
    name,
    ends,
    rows: view.bookings.filter((b) => !b.cancelledAt).length,
    gaveUp: since(hit.abandonedAt ?? hit.movedOnAt),
    first: span(hit),
    lookup: { ...span(lookup), found },
    second: again ? { ...span(again), saved: view.bookings.some((b) => b.attemptId === again.id) } : null,
  }
}
