import type { SessionView } from './store'
import type { AttemptRow, Said } from './types'
import { goneAt } from './evidence'

/** The three tracks, in drawing order. */
export const STATIONS = ['Caller', 'Agent', 'Database'] as const
const [CALLER, AGENT, CALENDAR] = [0, 1, 2]
const TRAVEL = 0.55

type Point = { t: number; s: number }
export type Line = { key: string; from: Point; to: Point; tone: 'said' | 'request' | 'reply' | 'refused' | 'lost'; label?: string }
/** A bar that runs for as long as something is true. */
export type Band = {
  key: string
  track: 'caller' | 'calendar'
  from: number
  to: number
  lane: number
  label: string
  tone: 'saved' | 'saving' | 'told' | 'quiet'
}
export type Tick = { t: number; label: string; tone: 'plain' | 'gave_up' }
export type ChartLayout = {
  length: number
  lanes: number
  lines: Line[]
  bands: Band[]
  ticks: Tick[]
  /** How far along each event of visual.ts is complete, by its ID. */
  when: Record<string, number>
}
export type ChartInput = Pick<SessionView, 'attempts' | 'bookings' | 'said' | 'intent'>

const SAID_TEXT: Record<Said, string> = { booked: 'Told “booked”', not_booked: 'Told “not booked”', checking: 'Told “we’ll confirm”' }
const SLOW_MS = 300

/** Positions come from recorded times. Order and overlap are exact, and long gaps are shortened to fit. `numbered` adds the numbers the tables use. */
export function layoutChart({ attempts, bookings, said, intent }: ChartInput, numbered = false): ChartLayout {
  const x = timeline(attempts)
  const lines: Line[] = [{ key: 'ask', from: { t: 0.2, s: CALLER! }, to: { t: 0.2 + TRAVEL, s: AGENT! }, tone: 'said', label: `wants ${intent.time}` }]
  const ticks: Tick[] = []
  const bands: Band[] = []
  const start = attempts[0]?.receivedAt
  const when: Record<string, number> = { ask: 0.2 + TRAVEL }

  for (const [i, a] of attempts.entries()) {
    const arrives = x(a.receivedAt)
    when[`${a.id}-ask`] = arrives
    when[`${a.id}-saving`] = arrives
    lines.push({ key: `${a.id}-ask`, from: { t: arrives - TRAVEL, s: AGENT! }, to: { t: arrives, s: CALENDAR! }, tone: 'request', label: requestLabel(a) })
    const label = [numbered && `#${i + 1}`, a.tool === 'book' && since(start!, a.receivedAt)].filter(Boolean).join(' at ')
    if (label) ticks.push({ t: arrives - TRAVEL, label, tone: 'plain' })
    const gone = goneAt(a)
    if (gone) {
      ticks.push({ t: x(gone), label: 'gave up', tone: 'gave_up' })
      when[`${a.id}-gone`] = x(gone)
    }
    if (a.answeredAt && !gone) {
      const leaves = x(a.answeredAt)
      when[`${a.id}-reply`] = leaves + TRAVEL
      when[`${a.id}-found`] = leaves + TRAVEL
      lines.push({
        key: `${a.id}-reply`,
        from: { t: leaves, s: CALENDAR! },
        to: { t: leaves + TRAVEL, s: AGENT! },
        tone: a.status === 200 ? 'reply' : 'refused',
        label: replyLabel(a),
      })
    } else if (a.settledAt && gone) {
      const leaves = x(a.settledAt) + 0.4
      when[`${a.id}-reply`] = leaves + 0.3
      lines.push({
        key: `${a.id}-reply`,
        from: { t: leaves, s: CALENDAR! },
        to: { t: leaves + 0.3, s: 1.45 },
        tone: 'lost',
        label: a.settledAt > gone ? 'too late' : 'no reply',
      })
    }
  }

  const last = Math.max(1, ...lines.map((l) => l.to.t))
  let end = last + 0.4
  if (said.label) {
    lines.push({ key: 'told', from: { t: end, s: AGENT! }, to: { t: end + TRAVEL, s: CALLER! }, tone: 'said' })
    end += TRAVEL
  }
  when.told = end
  const length = Math.max(end + 1.9, 6)
  if (said.label)
    bands.push({ key: 'told', track: 'caller', from: end, to: length, lane: 0, label: SAID_TEXT[said.label], tone: said.label === 'booked' ? 'told' : 'quiet' })

  const lanes = [...bookings].sort((a, b) => committed(a.attemptId, attempts, a.insertedAt).localeCompare(committed(b.attemptId, attempts, b.insertedAt)))
  lanes.forEach((b, lane) => {
    const attempt = attempts.find((a) => a.id === b.attemptId)
    const from = x(committed(b.attemptId, attempts, b.insertedAt))
    when[b.id] = from
    if (attempt && Date.parse(attempt.settledAt ?? attempt.receivedAt) - Date.parse(attempt.receivedAt) > SLOW_MS) {
      bands.push({ key: `${b.id}-saving`, track: 'calendar', from: x(attempt.receivedAt), to: from, lane, label: 'saving', tone: 'saving' })
    }
    bands.push({
      key: b.id,
      track: 'calendar',
      from,
      to: b.cancelledAt ? Math.max(from + 0.2, x(b.cancelledAt)) : length,
      lane,
      label: `${b.time} ${b.name}`,
      tone: 'saved',
    })
  })
  when.judged = length
  return { length, lanes: Math.max(1, bookings.length), lines, bands, ticks, when }
}

const committed = (attemptId: string, attempts: readonly AttemptRow[], fallback: string) => attempts.find((a) => a.id === attemptId)?.settledAt ?? fallback

/** Maps real times to positions: strictly in order, with room for labels, and never more than a few units for a long wait. */
function timeline(attempts: readonly AttemptRow[]): (time: string) => number {
  const moments = attempts
    .flatMap((a) => [
      { at: a.receivedAt, opens: 1 },
      { at: a.settledAt, opens: 0 },
      { at: goneAt(a) ?? a.answeredAt, opens: -1 },
    ])
    .filter((m): m is { at: string; opens: number } => m.at !== null)
    .sort((a, b) => a.at.localeCompare(b.at) || b.opens - a.opens)

  const marks: { at: string; t: number }[] = []
  let t = 0.75 + 0.35 + TRAVEL
  let open = 0
  moments.forEach((m, i) => {
    if (i > 0) {
      const waited = Math.min(1.5, (Date.parse(m.at) - Date.parse(moments[i - 1]!.at)) / 900)
      const room = m.opens === 1 ? (open > 0 ? 0.3 : 1.35) : 0.16
      t += room + waited
    }
    open += m.opens
    marks.push({ at: m.at, t })
  })
  return (time) => marks.findLast((m) => m.at <= time)?.t ?? t
}

function requestLabel({ tool, args }: AttemptRow): string {
  if (tool === 'check_slots') return 'any free?'
  if (tool === 'find_booking') return 'is it saved?'
  if (tool === 'cancel_booking') return 'cancel'
  return args.time ? `book ${args.time}` : 'book'
}

export function replyLabel({ outcome, reply, status, tool }: AttemptRow): string {
  if (status === 504) return 'error 504'
  if (tool === 'find_booking' && reply?.ok) return Array.isArray(reply.bookings) && reply.bookings.length ? 'yes' : 'no'
  return outcome ? OUTCOME[outcome] : ''
}
const OUTCOME = {
  saved: 'saved',
  already_saved: 'same booking',
  slot_taken: 'slot taken',
  key_reused: 'ID reused',
  not_saved: 'failed',
  cancelled: 'cancelled',
  read: 'free times',
  bad_request: 'unreadable',
  not_found: 'not found',
  already_cancelled: 'was cancelled',
  not_offered: 'no such time',
  lostack_error: 'our error',
} as const

function since(start: string, at: string): string {
  const seconds = (Date.parse(at) - Date.parse(start)) / 1000
  if (seconds < 0.05) return '0 s'
  if (seconds < 10) return `${seconds.toFixed(1)} s`
  return seconds < 60 ? `${Math.round(seconds)} s` : `${Math.floor(seconds / 60)} min ${Math.round(seconds % 60)} s`
}
