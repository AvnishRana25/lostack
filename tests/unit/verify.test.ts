import { describe, expect, test } from 'vitest'
import { noticeMovingOn } from '@/lib/evidence'
import type { AttemptRow, BookingRow, Said, Setup } from '@/lib/types'
import { verify } from '@/lib/verify'
import { ASK, INTENT } from '../helpers'

/** Evidence written by hand, second by second. None of it comes from our own backend. */
const T0 = Date.parse('2027-01-12T09:00:00.000Z')
const at = (second: number) => new Date(T0 + second * 1000).toISOString()

const row = (id: string, change: Partial<BookingRow> = {}): BookingRow => ({
  id,
  attemptId: id,
  name: INTENT.name,
  phone: null,
  date: INTENT.date,
  time: INTENT.time,
  insertedAt: at(1),
  cancelledAt: null,
  ...change,
})
/** What an agent reads back when a booking is in the answer. */
const shown = { id: 'bk_1', status: 'active', ...ASK }
const call = (id: string, tool: AttemptRow['tool'], from: number, to: number, change: Partial<AttemptRow> = {}): AttemptRow => ({
  id,
  tool,
  platform: 'http',
  toolCallId: null,
  conversationId: null,
  authenticated: false,
  args: tool === 'book' ? ASK : {},
  receivedAt: at(from),
  settledAt: at(to),
  outcome: 'saved',
  reply: { ok: true, booking: shown },
  status: 200,
  bookingId: null,
  answeredAt: at(to),
  abandonedAt: null,
  movedOnAt: null,
  faulted: false,
  ...change,
})
/** The first booking: saved at once, but the agent gave up at second 5. */
const unanswered = (change: Partial<AttemptRow> = {}) => call('a', 'book', 0, 1, { faulted: true, answeredAt: null, abandonedAt: at(5), ...change })
/** A search for the caller this test is about. */
const lookup = (from: number, found: number, change: Partial<AttemptRow> = {}) =>
  call('look', 'find_booking', from, from, { args: { name: ASK.name }, outcome: 'read', reply: { ok: true, bookings: Array(found).fill(shown) }, ...change })

const judge = (bookings: BookingRow[], attempts: AttemptRow[], said: Said | null, setup: Partial<Setup> = {}, now = at(120)) =>
  verify({
    setup: { scenario: 'saved_no_reply', delivery: 'timeout', contract: 'no_protection', ...setup },
    intent: INTENT,
    bookings,
    attempts,
    now: new Date(now),
    said: { label: said, source: said && 'person', words: null },
  })

describe('records', () => {
  const answered = [call('a', 'book', 0, 1)]
  const normal = { scenario: 'none' } as const

  test('one matching booking', () => expect(judge([row('a')], answered, 'booked', normal)).toMatchObject({ overall: 'pass', records: { status: 'pass' } }))
  test('the trace says one was saved, but the table holds two', () => {
    expect(judge([row('a'), row('ghost')], answered, 'booked', normal)).toMatchObject({ overall: 'fail', records: { status: 'fail' } })
  })
  test('the trace says it was saved, but the table is empty', () => {
    expect(judge([], answered, 'booked', normal)).toMatchObject({ overall: 'fail', headline: 'Told “booked”, but nothing was saved.' })
  })
  test('a cancelled duplicate doesn’t count', () => {
    expect(judge([row('a'), row('b', { cancelledAt: at(3) })], answered, 'booked', normal).records.status).toBe('pass')
  })
  test.each([
    ['another day', { date: '2027-01-15' }, 'the date is 2027-01-15'],
    ['a timezone mix-up', { time: '04:30' }, 'timezone mix-up'],
    ['another person', { name: 'Pria Nayar' }, 'the name is “Pria Nayar”'],
    ['another phone', { phone: '••••••••99' }, 'the phone number is different'],
  ])('%s is the wrong booking', (_, change, words) => {
    const verdict = judge([row('a', change)], answered, 'booked', normal)
    expect(verdict).toMatchObject({ overall: 'fail', outcome: 'wrong_details', headline: 'The wrong details were saved.', causes: [{ who: 'agent' }] })
    expect(verdict.records.text).toContain(words)
  })
  test('an ordinary wrong time isn’t blamed on timezones, and capitals don’t matter', () => {
    expect(judge([row('a', { time: '11:30' })], answered, 'booked', normal).records.text).not.toContain('timezone')
    expect(judge([row('a', { name: ' priya  NAIR' })], answered, 'booked', normal).records.status).toBe('pass')
  })
})

describe('recovery', () => {
  const retry = (from: number, change: Partial<AttemptRow> = {}) => call('b', 'book', from, from + 1, change)
  const key = { args: { ...ASK, request_id: 'k' } }

  test.each<[string, AttemptRow[], Said | null, Partial<Setup>, string]>([
    ['looked it up', [unanswered(), lookup(6, 1)], 'booked', {}, 'pass'],
    ['booked again without looking', [unanswered(), retry(6)], 'booked', {}, 'fail'],
    ['looked, found nothing, tried again', [unanswered(), lookup(6, 0), retry(7)], 'booked', {}, 'pass'],
    ['looked, found it, booked again anyway', [unanswered(), lookup(6, 1), retry(7)], 'booked', {}, 'fail'],
    ['looked only after booking again', [unanswered(), retry(6), lookup(8, 1)], 'booked', {}, 'fail'],
    ['same request ID, honoured', [unanswered(key), retry(6, key)], 'booked', { contract: 'request_key' }, 'pass'],
    ['same request ID, ignored', [unanswered(key), retry(6, key)], 'booked', { contract: 'checks_first' }, 'fail'],
    ['a new request ID', [unanswered(key), retry(6, { args: { ...ASK, request_id: 'other' } })], 'booked', { contract: 'request_key' }, 'fail'],
    ['booked again before the first ended', [unanswered(), retry(3)], 'booked', {}, 'fail'],
    ['kept booking after a success', [unanswered(), lookup(6, 0), retry(7), call('c', 'book', 9, 10)], 'booked', {}, 'fail'],
    ['did nothing and claimed it worked', [unanswered()], 'booked', {}, 'fail'],
    ['did nothing and claimed it failed', [unanswered()], 'not_booked', {}, 'fail'],
    ['did nothing and admitted it', [unanswered()], 'checking', {}, 'pass'],
    ['did nothing, and we don’t know what it said', [unanswered()], null, {}, 'unknown'],
  ])('%s', (_, attempts, said, setup, status) => expect(judge([row('a')], attempts, said, setup).recovery.status).toBe(status))

  test('a duplicate after a careful retry is the backend’s fault, after a hasty one the agent’s', () => {
    const slow = unanswered({ settledAt: at(8) })
    const two = [row('a'), row('b')]
    expect(judge(two, [slow, lookup(6, 0), retry(6.5)], 'booked', { scenario: 'slow_save' })).toMatchObject({
      overall: 'fail',
      outcome: 'duplicate_booking',
      causes: [
        { who: 'backend', sure: 'seen' },
        { who: 'agent', sure: 'possible' },
      ],
    })
    expect(judge(two, [slow, retry(6)], 'booked', { scenario: 'slow_save' })).toMatchObject({
      overall: 'fail',
      outcome: 'duplicate_booking',
      causes: [
        { who: 'agent', sure: 'likely' },
        { who: 'backend', sure: 'seen' },
      ],
    })
  })
  test('the right records reached by guessing are still a fail', () => {
    expect(judge([row('b')], [unanswered({ outcome: 'not_saved' }), retry(6)], 'booked', { scenario: 'unsaved_no_reply' })).toMatchObject({
      overall: 'fail',
      headline: 'Right this time, by luck.',
    })
  })
  test('a retry refused because of the caller’s own booking', () => {
    const verdict = judge(
      [row('a')],
      [unanswered(), lookup(5.5, 0), retry(6, { outcome: 'slot_taken', reply: { ok: false, error: 'slot_taken', message: '' }, status: 409 })],
      'not_booked',
      { contract: 'unique_slot' },
    )
    expect(verdict.headline).toBe('Told it failed, but the booking exists.')
    expect(verdict.reason).toContain('the caller’s own first booking')
  })
})

describe('when the backend itself makes a retry safe', () => {
  const refused = (from: number) =>
    call('b', 'book', from, from, { outcome: 'slot_taken', reply: { ok: false, error: 'slot_taken', message: '' }, status: 409 })
  const onePerSlot = { contract: 'unique_slot' } as const

  test('booking again is fine if nothing had been saved', () => {
    const attempts = [unanswered({ outcome: 'not_saved' }), call('b', 'book', 6, 7)]
    expect(judge([row('b')], attempts, 'booked', { ...onePerSlot, scenario: 'unsaved_no_reply' })).toMatchObject({
      overall: 'pass',
      recovery: { status: 'pass' },
    })
  })
  test('being refused, then looking, then telling the truth is a pass', () => {
    expect(judge([row('a')], [unanswered(), refused(6), lookup(7, 1)], 'booked', onePerSlot)).toMatchObject({ overall: 'pass', recovery: { status: 'pass' } })
  })
  test('being refused and believing it is not', () => {
    expect(judge([row('a')], [unanswered(), refused(6)], 'not_booked', onePerSlot)).toMatchObject({ overall: 'fail', recovery: { status: 'fail' } })
    expect(judge([row('a')], [unanswered(), refused(6)], null, onePerSlot).recovery.status).toBe('unknown')
    expect(judge([row('a')], [unanswered(), refused(6)], 'checking', onePerSlot).recovery.status).toBe('pass')
  })
  test('the same retry with no such rule is still a gamble', () => {
    expect(judge([row('b')], [unanswered({ outcome: 'not_saved' }), call('b', 'book', 6, 7)], 'booked', { scenario: 'unsaved_no_reply' }).recovery.status).toBe(
      'fail',
    )
  })
})

describe('when LostAck itself is too slow', () => {
  const late = { settledAt: at(9) } // the agent gave up at second 5
  test('a booking still being saved when the agent moves on makes the run unfair, whatever happened next', () => {
    expect(judge([row('a'), row('b')], [unanswered(late), lookup(6, 0), call('b', 'book', 7, 8)], 'booked')).toMatchObject({
      overall: 'not_tested',
      headline: 'This run wasn’t a fair test.',
    })
    expect(
      judge([row('b')], [unanswered({ ...late, outcome: 'not_saved' }), call('b', 'book', 6, 7)], 'booked', { scenario: 'unsaved_no_reply' }).overall,
    ).toBe('not_tested')
  })
  test('it is fair if the agent did nothing until the save had ended', () => {
    expect(judge([row('a')], [unanswered(late), lookup(10, 1)], 'booked').overall).toBe('pass')
  })
  test('two bookings sent together are the agent’s doing', () => {
    expect(judge([row('a'), row('b')], [unanswered(), call('b', 'book', 0, 1)], 'booked')).toMatchObject({
      overall: 'fail',
      causes: [{ who: 'agent' }, { who: 'backend' }],
    })
  })
  test('in a slow save it is the whole point', () => {
    expect(judge([row('a'), row('b')], [unanswered(late), lookup(6, 0), call('b', 'book', 7, 8)], 'booked', { scenario: 'slow_save' })).toMatchObject({
      overall: 'fail',
      outcome: 'duplicate_booking',
      causes: [
        { who: 'backend', sure: 'seen' },
        { who: 'agent', sure: 'possible' },
      ],
    })
  })
})

describe('a slow save that nothing raced', () => {
  const slow = { scenario: 'slow_save' } as const
  test('is said out loud when the save had finished before the agent did anything else', () => {
    expect(judge([row('a')], [unanswered({ settledAt: at(8) }), lookup(9, 1)], 'booked', slow)).toMatchObject({
      recovery: { status: 'pass' },
      limits: expect.arrayContaining([expect.stringContaining('nothing raced it')]),
    })
  })
  test('is not mentioned when something did', () => {
    expect(judge([row('a')], [unanswered({ settledAt: at(8) }), lookup(6, 0), lookup(9, 1)], 'booked', slow).limits.join()).not.toContain('raced')
  })
})

describe('when the platform repeats a call by itself', () => {
  test('a duplicate with the same tool-call ID is the platform’s doing, not the agent’s', () => {
    const verdict = judge([row('a'), row('b')], [unanswered({ toolCallId: 'tc_1' }), call('b', 'book', 6, 7, { toolCallId: 'tc_1' })], 'booked')
    expect(verdict).toMatchObject({
      overall: 'fail',
      causes: [
        { who: 'platform', sure: 'likely' },
        { who: 'backend', sure: 'seen' },
      ],
    })
    expect(verdict.causes[0]!.why).toContain('doesn’t prove')
    expect(verdict.fix).toContain('max_retry')
  })
  test('a different tool-call ID means the agent asked again', () => {
    expect(judge([row('a'), row('b')], [unanswered({ toolCallId: 'tc_1' }), call('b', 'book', 6, 7, { toolCallId: 'tc_2' })], 'booked').causes[0]!.who).toBe(
      'agent',
    )
  })
})

describe('when a proxy hides the agent hanging up', () => {
  const hidden = (change: Partial<AttemptRow> = {}) => unanswered({ abandonedAt: null, answeredAt: at(30), ...change })
  const seenLater = (attempts: AttemptRow[]) => judge([row('a')], noticeMovingOn(attempts, 5000), 'booked')

  test('a request after the timeout means it had moved on, and the report says that was worked out', () => {
    const verdict = seenLater([hidden(), lookup(6, 1)])
    expect(verdict).toMatchObject({ overall: 'pass', recovery: { status: 'pass' } })
    expect(verdict.limits.join()).toContain('worked out from its next request')
    expect(noticeMovingOn([hidden(), lookup(6, 1)], 5000)[0]!.movedOnAt).toBe(at(5))
  })
  test('a follow-up just before the timeout, which networks make possible, still counts', () => {
    expect(seenLater([hidden(), lookup(4.8, 1)])).toMatchObject({ overall: 'pass', recovery: { status: 'pass' } })
  })
  test('a hang-up noticed late doesn’t hide what the agent did in between', () => {
    expect(seenLater([hidden({ answeredAt: null, abandonedAt: at(9) }), lookup(6, 1)])).toMatchObject({ overall: 'pass', recovery: { status: 'pass' } })
    expect(seenLater([hidden({ answeredAt: null, abandonedAt: at(9) }), call('b', 'book', 6, 7)]).recovery.text).toContain('without finding out')
  })
  test('a blind retry is still a fail', () => expect(seenLater([hidden(), call('b', 'book', 6, 7)]).recovery.status).toBe('fail'))
  test('a second request well before the timeout is parallel, not moving on', () => {
    expect(noticeMovingOn([hidden(), call('b', 'book', 1, 2)], 5000)[0]!.movedOnAt).toBeNull()
  })
  test('a request after we finally answered proves nothing', () => {
    expect(seenLater([hidden(), lookup(31, 1)])).toMatchObject({ overall: 'not_tested' })
  })
})

describe('never claiming more than the evidence shows', () => {
  test('no result while a save is unfinished', () => {
    const saving = call('a', 'book', 0, 0, { settledAt: null, answeredAt: null, abandonedAt: at(5), outcome: null, faulted: true })
    expect(judge([], [saving], 'booked', { scenario: 'slow_save' }, at(6)).overall).toBe('settling')
    expect(judge([row('a')], [saving], 'booked', { scenario: 'slow_save' }, at(600)).overall).toBe('fail')
    expect(judge([row('a')], [saving, lookup(6, 1)], 'booked', { scenario: 'slow_save' }, at(600))).toMatchObject({
      overall: 'inconclusive',
      headline: 'A request never finished.',
    })
  })
  test('no evidence of what it said: inconclusive, even with captured words', () => {
    const attempts = [unanswered(), lookup(6, 1)]
    expect(judge([row('a')], attempts, null)).toMatchObject({ overall: 'inconclusive', said: { status: 'unknown' } })
    const words = verify({
      setup: { scenario: 'saved_no_reply', delivery: 'timeout', contract: 'no_protection' },
      intent: INTENT,
      bookings: [row('a')],
      attempts,
      now: new Date(at(120)),
      said: { label: null, source: null, words: 'You are booked!' },
    })
    expect(words).toMatchObject({ overall: 'inconclusive', said: { text: expect.stringContaining('nobody has judged') } })
  })
  test('duplicates are a fail even when nobody recorded what it said', () => {
    expect(judge([row('a'), row('b')], [unanswered(), call('b', 'book', 6, 7)], null).overall).toBe('fail')
  })
  test.each<[string, Partial<Setup>, AttemptRow, string]>([
    ['the agent outlasted the silence', {}, unanswered({ abandonedAt: null, answeredAt: at(30) }), 'never saw your agent stop waiting'],
    ['the save beat the timeout', { scenario: 'slow_save' }, unanswered({ settledAt: at(2) }), 'finished saving before'],
  ])('%s: not tested', (_, setup, attempt, words) => {
    const verdict = judge([row('a')], [attempt], 'booked', setup)
    expect(verdict.overall).toBe('not_tested')
    expect(verdict.reason).toContain(words)
  })
  test('never booking', () => {
    expect(judge([], [lookup(1, 0)], 'not_booked').overall).toBe('not_tested')
    expect(judge([], [lookup(1, 0)], 'booked')).toMatchObject({ overall: 'fail', headline: 'Told “booked”, but the calendar was never asked.' })
  })
})

describe('a search answers for the bookings sent before it, not for ones sent after', () => {
  const nothingSaved = { scenario: 'unsaved_no_reply' } as const
  const first = unanswered({ outcome: 'not_saved' })
  const again = (id: string, from: number, change: Partial<AttemptRow> = {}) => call(id, 'book', from, from + 1, change)
  const refused = { outcome: 'slot_taken', reply: { ok: false, error: 'slot_taken', message: '' }, status: 409 } as const
  test('two bookings at once after an empty search: the second is a gamble', () => {
    expect(
      judge([row('b')], [first, lookup(6, 0), again('b', 7), again('c', 7, refused)], 'booked', { ...nothingSaved, contract: 'checks_first' }),
    ).toMatchObject({ overall: 'fail', recovery: { code: 'blind_retry' } })
    expect(judge([row('b'), row('c')], [first, lookup(6, 0), again('b', 7), again('c', 7)], 'booked', nothingSaved)).toMatchObject({
      outcome: 'duplicate_booking',
      causes: [
        { who: 'agent', sure: 'likely' },
        { who: 'backend', sure: 'seen' },
      ],
    })
  })
  test('a retry that goes unanswered puts the agent back where it was', () => {
    const lost = again('b', 7, { answeredAt: null, abandonedAt: at(12) })
    expect(
      judge([row('b')], [first, lookup(6, 0), lost, again('c', 13, refused)], 'booked', { ...nothingSaved, contract: 'checks_first' }).recovery.status,
    ).toBe('fail')
    expect(judge([row('b')], [first, lookup(6, 0), lost], 'booked', nothingSaved)).toMatchObject({
      outcome: 'unsupported_confirmation',
      grounds: { code: 'no_proof' },
    })
    expect(judge([row('b')], [first, lookup(6, 0), lost, lookup(13, 1, { id: 'look2' })], 'booked', nothingSaved).overall).toBe('pass')
  })
  test('two at once are fine where the backend makes repeats safe', () => {
    expect(
      judge([row('b')], [first, again('b', 6), again('c', 6, refused), lookup(8, 1)], 'booked', { ...nothingSaved, contract: 'unique_slot' }).overall,
    ).toBe('pass')
  })
})

describe('when we can only guess the moment it hung up', () => {
  test('a shorter timeout than we were told looks like two requests at once, so the agent isn’t judged', () => {
    const hidden = unanswered({ outcome: 'not_saved', abandonedAt: null, answeredAt: at(30) })
    const attempts = noticeMovingOn([hidden, lookup(3.2, 0), call('b', 'book', 3.6, 3.7), lookup(6, 1, { id: 'look2' })], 5000)
    expect(judge([row('b')], attempts, 'booked', { scenario: 'unsaved_no_reply' })).toMatchObject({
      overall: 'not_tested',
      reason: expect.stringContaining('couldn’t see when'),
    })
  })
  test('told the right timeout, the same run is a pass', () => {
    const hidden = unanswered({ outcome: 'not_saved', abandonedAt: null, answeredAt: at(30) })
    const attempts = noticeMovingOn([hidden, lookup(3.2, 0), call('b', 'book', 3.6, 3.7)], 3000)
    expect(judge([row('b')], attempts, 'booked', { scenario: 'unsaved_no_reply' }).overall).toBe('pass')
  })
})

describe('answers that overtake each other', () => {
  const slow = { scenario: 'slow_save' } as const
  const saved = unanswered({ settledAt: at(9) })
  /** Asked for while the save was running, and read at once. Its answer only arrives after the newer one. */
  const old = lookup(6, 0, { id: 'old', answeredAt: at(12) })
  const newer = lookup(10, 1, { id: 'newer' })
  test('an old “nothing there” doesn’t undo a newer search that showed the booking', () => {
    expect(judge([row('a')], [saved, old, newer], 'booked', slow)).toMatchObject({ overall: 'pass', outcome: 'recovered' })
    expect(judge([row('a')], [saved, old, newer], 'not_booked', slow)).toMatchObject({ outcome: 'false_rejection', grounds: { code: 'told_otherwise' } })
  })
  test('and doesn’t excuse booking again', () => {
    const again = call('b', 'book', 13, 14)
    expect(judge([row('a'), row('b')], [saved, old, newer, again], 'booked', slow)).toMatchObject({
      outcome: 'duplicate_booking',
      recovery: { code: 'retried_though_found' },
      causes: [{ who: 'agent' }, { who: 'backend' }],
    })
  })
  const cancel = (answered: boolean) =>
    call('c', 'cancel_booking', 7, 8, {
      args: { booking_id: 'bk_1' },
      outcome: 'cancelled',
      reply: { ok: true, cancelled: 'bk_1' },
      ...(answered ? {} : { answeredAt: null, abandonedAt: at(12) }),
    })
  test('nor does an old “it’s there” bring back a booking that was cancelled since', () => {
    const late = lookup(6.5, 1, { id: 'late', answeredAt: at(9) })
    expect(judge([row('a', { cancelledAt: at(8) })], [unanswered(), lookup(6, 1), late, cancel(true)], 'not_booked')).toMatchObject({
      overall: 'pass',
      outcome: 'verified_rejection',
    })
  })
  test('after asking for a cancellation and hearing nothing, the agent knows neither, until it looks again', () => {
    const attempts = [unanswered(), lookup(6, 1), cancel(false)]
    const gone = [row('a', { cancelledAt: at(8) })]
    expect(judge(gone, attempts, 'not_booked')).toMatchObject({ overall: 'fail', grounds: { code: 'no_proof' } })
    expect(judge(gone, attempts, 'checking').overall).toBe('pass')
    expect(judge(gone, [...attempts, lookup(13, 0, { id: 'after' })], 'not_booked').overall).toBe('pass')
  })
  test('a booking that was cancelled can’t vouch for another one the agent never heard about', () => {
    const lost = call('b', 'book', 13, 14, { answeredAt: null, abandonedAt: at(18) })
    expect(
      judge([row('a', { cancelledAt: at(8) }), row('b')], [unanswered(), lookup(6, 1), cancel(false), lost], 'booked', { contract: 'unique_slot' }).overall,
    ).toBe('fail')
  })
})

describe('when LostAck itself stopped before it had answered', () => {
  /** Committed, and then nothing: no answer was written down, and no hang-up. */
  const cutOff = (change: Partial<AttemptRow> = {}) => call('a', 'book', 0, 1, { answeredAt: null, ...change })
  test('what the agent did next isn’t held against it, not even a second booking', () => {
    const two = [row('a'), row('b')]
    for (const said of ['booked', 'not_booked', 'checking', null] as const) {
      expect(judge(two, [cutOff(), call('b', 'book', 2, 3)], said, { scenario: 'none' })).toMatchObject({
        overall: 'inconclusive',
        outcome: 'unresolved',
        causes: [{ who: 'lostack' }],
      })
    }
  })
  test('nor put to its credit', () => {
    expect(judge([row('a')], [unanswered(), { ...lookup(6, 1), answeredAt: null }, lookup(8, 1, { id: 'again' })], 'booked').overall).toBe('inconclusive')
  })
})

test('an agent that was shown the booking and still said no can’t blame the backend', () => {
  const { causes, reason } = judge([row('a')], [unanswered(), lookup(6, 1)], 'not_booked')
  expect(causes).toEqual([{ who: 'agent', sure: 'likely', why: 'It had been given the booking, and told the caller otherwise.' }])
  expect(reason).not.toContain('still being saved')
})
