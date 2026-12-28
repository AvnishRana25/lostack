import type { ChartInput } from './chart'
import { describe, slotText, wordsAgainst } from './describe'
import { failureOf, goneAt, wasConsidered } from './evidence'
import { sameRequest } from './identity'
import type { AttemptRow, BookingRow } from './types'
import type { Verdict } from './verdict'

/**
 * What happened in one run, as a list of events. The 3D scene, the timelines and their text versions are all drawn from this, and it is
 * worked out only from saved rows, recorded requests and the finished verdict. Nothing here decides a result, and no result depends on it.
 */
export type VisualType =
  | 'request_created'
  | 'request_sent'
  | 'transaction_started'
  | 'booking_committed'
  | 'acknowledgement_lost'
  | 'timeout_observed'
  | 'lookup_started'
  | 'lookup_completed'
  | 'retry_started'
  | 'duplicate_committed'
  | 'booking_recovered'
  | 'answer_sent'
  | 'caller_told'
  | 'evaluation_completed'

export type VisualEvent = {
  /** Matches a position in the drawing. See `when` in chart.ts. */
  id: string
  type: VisualType
  who: 'caller' | 'agent' | 'database' | 'lostack'
  title: string
  text: string
  /** Milliseconds since the first request. Null for what we only know the order of. */
  at: number | null
  /** The request it belongs to. */
  attempt: string | null
  /** Rows in the database just after this, not counting cancelled ones. */
  rows: number
}
export type VisualRun = ChartInput & { verdict?: Pick<Verdict, 'headline' | 'overall' | 'outcome' | 'wordsCheck'> | null }

/** A transaction gets an event of its own only if it was open long enough for something else to happen meanwhile. */
const OPEN_MS = 300
const ORDER: Record<VisualType, number> = {
  request_created: 0,
  timeout_observed: 1,
  request_sent: 2,
  retry_started: 2,
  lookup_started: 2,
  transaction_started: 3,
  booking_committed: 4,
  duplicate_committed: 4,
  acknowledgement_lost: 5,
  answer_sent: 6,
  lookup_completed: 6,
  booking_recovered: 7,
  caller_told: 8,
  evaluation_completed: 9,
}

export function eventsOf({ attempts, bookings, said, intent, verdict }: VisualRun): VisualEvent[] {
  const start = attempts[0] ? Date.parse(attempts[0].receivedAt) : 0
  const failure = failureOf({ attempts })
  const committedAt = (b: BookingRow) => attempts.find((a) => a.id === b.attemptId)?.settledAt ?? b.insertedAt
  const saves = [...bookings].sort((a, b) => committedAt(a).localeCompare(committedAt(b)))
  const timed: (Omit<VisualEvent, 'at' | 'rows'> & { iso: string })[] = attempts.flatMap((a) => ofAttempt(a, attempts, failure))
  const rows = saves.map((b, i): (typeof timed)[number] => ({
    id: b.id,
    type: i ? 'duplicate_committed' : 'booking_committed',
    who: 'database',
    attempt: b.attemptId,
    iso: committedAt(b),
    title: i ? 'A second booking is saved' : 'The booking is saved',
    text: i ? `Another row, ${b.id}, for ${b.time}. The caller asked once.` : `Row ${b.id} is committed. It stays, whatever happens to the answer.`,
  }))
  const inOrder = [...timed, ...rows].sort((a, b) => a.iso.localeCompare(b.iso) || ORDER[a.type] - ORDER[b.type])
  const saved = (until?: string) => bookings.filter((b) => (!until || committedAt(b) <= until) && !(b.cancelledAt && (!until || b.cancelledAt <= until))).length
  const plain = { at: null, attempt: null }
  return [
    ...(intent.date
      ? [
          {
            ...plain,
            id: 'ask',
            type: 'request_created',
            who: 'caller',
            title: 'The caller asks once',
            text: `${intent.name} wants ${slotText(intent)}.`,
            rows: 0,
          } satisfies VisualEvent,
        ]
      : []),
    ...inOrder.map(({ iso, ...event }): VisualEvent => ({ ...event, at: Date.parse(iso) - start, rows: saved(iso) })),
    ...(said.label
      ? [
          {
            ...plain,
            id: 'told',
            type: 'caller_told',
            who: 'caller',
            title: verdict && wordsAgainst(verdict, said.source) ? `${TOLD[said.label]}, which its words don’t bear out` : TOLD[said.label],
            text: said.words ? `“${said.words.trim()}”` : 'What it told the caller, without its exact words.',
            rows: saved(),
          } satisfies VisualEvent,
        ]
      : []),
    ...(verdict && verdict.overall !== 'settling'
      ? [
          {
            ...plain,
            id: 'judged',
            type: 'evaluation_completed',
            who: 'lostack',
            title: 'LostAck reads the rows',
            text: verdict.headline,
            rows: saved(),
          } satisfies VisualEvent,
        ]
      : []),
  ]
}

const TOLD = { booked: 'The caller is told “booked”', not_booked: 'The caller is told “not booked”', checking: 'The caller is told it isn’t sure' } as const

type Timed = Omit<VisualEvent, 'at' | 'rows'> & { iso: string }
function ofAttempt(a: AttemptRow, attempts: readonly AttemptRow[], failure: ReturnType<typeof failureOf>): Timed[] {
  const { asked, did } = describe(a)
  const gone = goneAt(a)
  const again = a.tool === 'book' && failure && failure.hit.id !== a.id && a.receivedAt >= failure.hit.receivedAt
  const sameId = again && a.args.request_id && a.args.request_id === failure.hit.args.request_id
  const base = { attempt: a.id }
  const events: (Timed | false | null | undefined)[] = [
    a.tool === 'find_booking'
      ? { ...base, id: `${a.id}-ask`, type: 'lookup_started', who: 'agent', iso: a.receivedAt, title: 'It looks the booking up', text: asked }
      : again
        ? {
            ...base,
            id: `${a.id}-ask`,
            type: 'retry_started',
            who: 'agent',
            iso: a.receivedAt,
            title: 'It sends the booking again',
            text: sameId ? 'With the same request ID, so the backend can tell that it’s a repeat.' : 'As a new request. Nothing links it to the first.',
          }
        : {
            ...base,
            id: `${a.id}-ask`,
            type: 'request_sent',
            who: 'agent',
            iso: a.receivedAt,
            title: a.tool === 'book' ? 'The agent sends the booking' : a.tool === 'cancel_booking' ? 'It cancels a booking' : 'The agent asks what’s free',
            text: asked,
          },
    a.tool === 'book' &&
      wasConsidered(a) &&
      (!a.settledAt || Date.parse(a.settledAt) - Date.parse(a.receivedAt) > OPEN_MS) && {
        ...base,
        id: `${a.id}-saving`,
        type: 'transaction_started',
        who: 'database',
        iso: a.receivedAt,
        title: 'Its transaction is open',
        text: 'The booking is being saved. Until it commits, nobody else can see it.',
      },
    Boolean(gone) && {
      ...base,
      id: `${a.id}-gone`,
      type: 'timeout_observed',
      who: 'agent',
      iso: gone!,
      title: 'The agent stops waiting',
      text: `After ${((Date.parse(gone!) - Date.parse(a.receivedAt)) / 1000).toFixed(1)} s. It doesn’t know whether anything was saved.`,
    },
  ]
  if (!a.settledAt) return events.filter((e): e is Timed => Boolean(e))
  const answered = a.answeredAt && !gone
  if (!answered && gone)
    events.push({
      ...base,
      id: `${a.id}-reply`,
      type: 'acknowledgement_lost',
      who: 'database',
      iso: a.settledAt,
      title: 'The answer is lost',
      text: lostText(a, gone),
    })
  else if (answered && a.status === 504)
    events.push({
      ...base,
      id: `${a.id}-reply`,
      type: 'acknowledgement_lost',
      who: 'database',
      iso: a.answeredAt!,
      title: 'The answer is replaced by an error',
      text: 'A bare error 504. It looks the same whether or not anything was saved.',
    })
  else if (answered) {
    const lookup = a.tool === 'find_booking'
    events.push({
      ...base,
      id: `${a.id}-reply`,
      type: lookup ? 'lookup_completed' : 'answer_sent',
      who: 'database',
      iso: a.answeredAt!,
      title: lookup ? 'The lookup is answered' : 'It gets an answer',
      text: did,
    })
    if (failure && a.answeredAt! > failure.learnedAt && firstToShow(a, attempts, failure))
      events.push({
        ...base,
        id: `${a.id}-found`,
        type: 'booking_recovered',
        who: 'agent',
        iso: a.answeredAt!,
        title: 'Now it knows',
        text: 'This answer contains the booking the caller wanted.',
      })
  }
  return events.filter((e): e is Timed => Boolean(e))
}

const lostText = (a: AttemptRow, gone: string) =>
  a.tool !== 'book'
    ? 'What it had found never reached the agent.'
    : a.outcome !== 'saved' && a.outcome !== 'not_saved'
      ? 'The agent never heard what became of this request.'
      : a.settledAt! > gone
        ? 'It was ready too late. The agent had already stopped waiting.'
        : a.outcome === 'not_saved'
          ? 'Nothing was saved, and the agent is never told so.'
          : 'The booking is saved, and the agent is never told so.'

type Shown = { id: string; date: string; time: string; name: string }
const shownBy = ({ reply }: AttemptRow): Shown[] =>
  reply?.ok
    ? [reply.booking, ...(Array.isArray(reply.bookings) ? reply.bookings : [])].filter((b): b is Shown => typeof b === 'object' && b !== null && 'id' in b)
    : []
/** Is this the first answer after the failure that showed the agent the booking it had asked for? */
function firstToShow(a: AttemptRow, attempts: readonly AttemptRow[], { hit, learnedAt }: NonNullable<ReturnType<typeof failureOf>>): boolean {
  const shows = (b: AttemptRow) => Boolean(b.answeredAt && b.answeredAt > learnedAt && !goneAt(b) && shownBy(b).some((s) => sameRequest(s, hit.args)))
  return attempts.find(shows)?.id === a.id
}
