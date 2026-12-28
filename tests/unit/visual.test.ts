import { describe, expect, test } from 'vitest'
import { layoutChart } from '@/lib/chart'
import { CHATS } from '@/lib/experiment'
import type { SessionView } from '@/lib/store'
import { CONTRACTS, SCENARIOS } from '@/lib/types'
import { eventsOf, type VisualRun } from '@/lib/visual'
import recorded from '@/recorded/runs.json'

/** The scene and the timelines may only show what was recorded. */
const RUNS = recorded.runs as unknown as Record<string, { hasty: SessionView; careful: SessionView }>
const types = (run: VisualRun) => eventsOf(run).map((e) => e.type)

describe('events come from the records', () => {
  test('a hasty agent whose reply was lost', () => {
    expect(types(RUNS['saved_no_reply/no_protection']!.hasty)).toEqual([
      'request_created',
      'request_sent',
      'answer_sent',
      'request_sent',
      'booking_committed',
      'acknowledgement_lost',
      'timeout_observed',
      'retry_started',
      'duplicate_committed',
      'answer_sent',
      'booking_recovered',
      'caller_told',
      'evaluation_completed',
    ])
  })
  test('a careful one looks it up, and finds it', () => {
    const events = eventsOf(RUNS['saved_no_reply/no_protection']!.careful)
    expect(events.map((e) => e.type)).toEqual([
      'request_created',
      'request_sent',
      'answer_sent',
      'request_sent',
      'booking_committed',
      'acknowledgement_lost',
      'timeout_observed',
      'lookup_started',
      'lookup_completed',
      'booking_recovered',
      'caller_told',
      'evaluation_completed',
    ])
    expect(events.find((e) => e.type === 'timeout_observed')!.at).toBeGreaterThan(1_000)
  })
  test('in a slow save the transaction is open when the agent gives up, and commits later', () => {
    const list = types(RUNS['slow_save/checks_first']!.careful)
    expect(list.indexOf('transaction_started')).toBeLessThan(list.indexOf('timeout_observed'))
    expect(list.indexOf('timeout_observed')).toBeLessThan(list.indexOf('acknowledgement_lost'))
    expect(list.filter((t) => t === 'booking_committed' || t === 'duplicate_committed')).toHaveLength(2)
  })
})

test('a lookup that went unanswered never says that a booking was saved', () => {
  const run = RUNS['saved_no_reply/no_protection']!.careful
  const lookup = run.attempts.find((a) => a.tool === 'find_booking')!
  const events = eventsOf({
    ...run,
    bookings: [],
    attempts: [{ ...lookup, answeredAt: null, abandonedAt: new Date(Date.parse(lookup.receivedAt) + 1_500).toISOString() }],
  })
  expect(events.find((e) => e.type === 'acknowledgement_lost')!.text).toBe('What it had found never reached the agent.')
})

describe('for every recorded run and every real chat', () => {
  const all: [string, VisualRun][] = [
    ...SCENARIOS.flatMap((s) =>
      CONTRACTS.flatMap((c) => (['hasty', 'careful'] as const).map((a): [string, VisualRun] => [`${s}/${c}/${a}`, RUNS[`${s}/${c}`]![a]])),
    ),
    ...CHATS.map(({ evidence: e }, i): [string, VisualRun] => [
      `chat ${i + 1}`,
      { attempts: [...e.attempts], bookings: [...e.bookings], said: e.said, intent: e.intent },
    ]),
  ]
  test.each(all)('%s: one event per row, a place in the drawing for each, and the order kept', (_, run) => {
    const events = eventsOf(run)
    const { when } = layoutChart(run)
    expect(
      events
        .filter((e) => e.type === 'booking_committed' || e.type === 'duplicate_committed')
        .map((e) => e.id)
        .sort(),
    ).toEqual(run.bookings.map((b) => b.id).sort())
    expect(events.at(-1)!.rows).toBe(run.bookings.filter((b) => !b.cancelledAt).length)
    expect(events.filter((e) => when[e.id] === undefined)).toEqual([])
    expect(new Set(events.map((e) => e.id)).size).toBe(events.length)
    const at = events.flatMap((e) => (e.at === null ? [] : [e.at]))
    expect(at).toEqual([...at].sort((a, b) => a - b))
  })
})
