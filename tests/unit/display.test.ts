import { describe as group, expect, test } from 'vitest'
import { maskPhone } from '@/lib/actions'
import { layoutChart, type ChartInput } from '@/lib/chart'
import { clockText, describe, slotText, zoneText } from '@/lib/describe'
import { isTimezone, newIntent } from '@/lib/intent'
import { allow, callerOf } from '@/lib/limit'
import { curlExample, setupTools, toolSchema } from '@/lib/setup'
import type { AttemptRow, BookingRow } from '@/lib/types'
import { INTENT } from '../helpers'

const T0 = Date.parse('2027-01-12T09:00:00.000Z')
const ms = (n: number) => new Date(T0 + n).toISOString()
const book = (id: string, change: Partial<AttemptRow>): AttemptRow => ({
  id, tool: 'book', platform: 'http', toolCallId: null, conversationId: null, args: { date: INTENT.date, time: '10:00', name: 'Priya Nair' },
  receivedAt: ms(0), settledAt: ms(5), outcome: 'saved', reply: { ok: true }, status: 200, bookingId: id, answeredAt: null, abandonedAt: null, movedOnAt: null, faulted: false, ...change,
})
const row = (id: string, change: Partial<BookingRow> = {}): BookingRow => ({ id, attemptId: id, name: 'Priya Nair', phone: null, date: INTENT.date, time: '10:00', insertedAt: ms(1), cancelledAt: null, ...change })
const chart = (change: Partial<ChartInput>) => layoutChart({ intent: INTENT, said: { label: null, source: null, words: null }, attempts: [], bookings: [], ...change })

group('the chart', () => {
  /** A slow save: the first request is given up on at 700 ms, retried at 710, and only then committed at 1200. */
  const slow = chart({
    attempts: [book('a', { settledAt: ms(1200), abandonedAt: ms(700), faulted: true }), book('b', { receivedAt: ms(710), settledAt: ms(715), answeredAt: ms(716) })],
    bookings: [row('a'), row('b', { insertedAt: ms(712) })],
    said: { label: 'booked', source: 'sample', words: null },
  })
  const line = (key: string) => slow.lines.find((l) => l.key === key)!
  const band = (key: string) => slow.bands.find((b) => b.key === key)!

  test('the retry is drawn before the first booking is committed, as it happened', () => {
    expect(line('b-ask').to.t).toBeLessThan(band('a').from)
    expect(band('b').from).toBeLessThan(band('a').from)
    expect(band('a-saving')).toMatchObject({ to: band('a').from, tone: 'saving' })
  })
  test('the first reply never reaches the agent', () => {
    expect(line('a-reply')).toMatchObject({ tone: 'lost', label: 'too late' })
    expect(line('a-reply').to.s).toBeGreaterThan(1)
    expect(slow.ticks.find((t) => t.tone === 'gave_up')!.t).toBeLessThan(line('b-ask').to.t)
  })
  test('two rows are two bars, whatever the requests say', () => {
    expect(slow.lanes).toBe(2)
    expect(chart({ attempts: [book('a', { answeredAt: ms(6) })], bookings: [row('a'), row('ghost')] }).lanes).toBe(2)
  })
  test('a cancelled booking’s bar ends', () => {
    const { bands, length } = chart({ attempts: [book('a', { answeredAt: ms(6) })], bookings: [row('a', { cancelledAt: ms(900) })] })
    expect(bands[0]!.to).toBeLessThan(length)
  })
  test('nothing yet still has room to draw', () => expect(chart({})).toMatchObject({ length: 6, bands: [], ticks: [] }))
})

group('describing requests', () => {
  test.each<[string, Partial<AttemptRow>, string, string]>([
    ['saved', { answeredAt: ms(6) }, 'Saved it.', 'The answer.'],
    ['saved, unheard', { abandonedAt: ms(5000) }, 'Saved it.', 'Nothing. It gave up after 5.0 s.'],
    ['saved slowly', { settledAt: ms(8000), abandonedAt: ms(5000) }, 'Saved it, 8.0 s later.', 'Nothing. It gave up after 5.0 s.'],
    ['undone', { outcome: 'not_saved', answeredAt: ms(6), status: 504 }, 'Started saving, then undid it.', 'Error 504, with no details.'],
    ['running', { settledAt: null, outcome: null }, 'Still working on it.', 'Waiting.'],
    ['same ID', { outcome: 'already_saved', answeredAt: ms(6) }, 'Recognised the request ID. Saved nothing new.', 'The answer.'],
    ['looked up', { tool: 'find_booking', outcome: 'read', reply: { ok: true, bookings: [{}] }, answeredAt: ms(6) }, 'Found 1.', 'The answer.'],
  ])('%s', (_, change, did, got) => expect(describe(book('a', change))).toMatchObject({ did, got }))

  test('times and slots', () => {
    expect(clockText('2026-12-25T08:34:04.000Z', 'Asia/Kolkata')).toBe('14:04:04')
    expect(zoneText('Asia/Kolkata')).toBe('India Standard Time')
    expect(slotText(INTENT)).toBe('Thursday 14 January at 10:00')
  })
})

group('starting a test', () => {
  test.each(['2027-01-13', '2027-01-14', '2027-01-15', '2027-01-16'])('from %s the slot is a weekday', (day) => {
    const { date } = newIntent(new Date(`${day}T09:00:00Z`), 'UTC')
    expect([0, 6]).not.toContain(new Date(`${date}T00:00:00Z`).getUTCDay())
    expect(date > day).toBe(true)
  })
  test('callers are made up, with numbers reserved for fiction', () => {
    for (let i = 0; i < 4; i++) expect(newIntent(new Date(), 'UTC', i).phone).toMatch(/555 01\d\d$/)
  })
  test('timezones are checked', () => expect(['Asia/Kolkata', 'Mars/Base', '', null].map(isTimezone)).toEqual([true, false, false, false]))
  test('setup text points at this test, sets a short timeout, and offers a request ID only if it works', () => {
    const [, tool] = setupTools('https://example.test', 'tok', 'request_key')
    expect(tool!.url).toBe('https://example.test/api/tools/tok/book')
    expect(JSON.parse(tool!.vapi)).toMatchObject({ server: { timeoutSeconds: 5 }, function: { name: 'book' } })
    expect(tool!.schema).toContain('request_id')
    expect(JSON.stringify(toolSchema('book', 'checks_first'))).not.toContain('request_id')
    expect(curlExample('https://example.test', 'tok', INTENT)).toContain('-m 5')
  })
})

group('safeguards', () => {
  test('phone numbers', () => {
    expect(maskPhone('(202) 555-0142', INTENT.phone)).toBe(INTENT.phone)
    expect(maskPhone('+44 7700 900123', INTENT.phone)).toBe('••••••••••23')
  })
  test('rate limits reset, and are counted per caller', () => {
    expect([1, 2, 3].map(() => allow('k', 2, 1000, 0))).toEqual([true, true, false])
    expect(allow('k', 2, 1000, 1001)).toBe(true)
    expect(allow('other', 2, 1000, 0)).toBe(true)
    expect(callerOf(new Headers({ 'x-forwarded-for': 'spoofed, 10.0.0.9' }))).toBe('10.0.0.9')
    expect(callerOf(new Headers())).toBe('direct')
  })
})
