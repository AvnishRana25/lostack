import { describe, expect, test } from 'vitest'
import { deliveryLimit, deliveryOf, isDoubtful, receiptOf, STAGES, type Stage } from '@/lib/delivery'
import { noticeMovingOn } from '@/lib/evidence'
import { CHATS, EXPLORATORY } from '@/lib/experiment'
import type { AttemptRow } from '@/lib/types'
import { verify } from '@/lib/verify'

/** We only see our own side of the connection. These tests hold the reports to that. */

const careful = CHATS.find((c) => c.prompt === 'careful' && c.evidence.setup.scenario === 'saved_no_reply')!.evidence
const at = (s: number) => new Date(Date.UTC(2026, 11, 25, 12) + s * 1000).toISOString()
const attempt = (id: string, change: Partial<AttemptRow> = {}): AttemptRow => ({
  id,
  platform: 'http',
  toolCallId: null,
  conversationId: null,
  authenticated: false,
  tool: 'book',
  args: {},
  receivedAt: at(0),
  settledAt: at(0.1),
  outcome: 'saved',
  reply: { ok: true, booking: { id: 'bk_1' } },
  status: 200,
  bookingId: 'bk_1',
  answeredAt: at(0.2),
  abandonedAt: null,
  movedOnAt: null,
  faulted: false,
  ...change,
})
const step = (a: AttemptRow, stage: Stage, all: AttemptRow[] = [a]) => deliveryOf(a, all).find((s) => s.stage === stage)!

describe('what is known about each step', () => {
  test('handing an answer over is something we did. That it arrived isn’t known', () => {
    const a = attempt('a')
    expect(deliveryOf(a, [a]).map(({ stage, happened, proof }) => [stage, happened, proof])).toEqual([
      ['work_ended', true, 'observed'],
      ['answer_made', true, 'observed'],
      ['handed_over', true, 'observed'],
      ['received', null, 'unknown'],
      ['used', null, 'unknown'],
    ])
  })
  test('nothing in the real chats is called received, because nothing there confirms it', () => {
    for (const {
      evidence: { attempts },
    } of [...CHATS, ...EXPLORATORY]) {
      for (const a of attempts)
        expect(deliveryOf(a, attempts).find((s) => s.stage === 'received')).toMatchObject(
          a.abandonedAt ? { happened: false, proof: 'observed' } : { happened: null, proof: 'unknown' },
        )
      expect(deliveryLimit(attempts)).toContain('Nothing confirms that any of them arrived')
    }
  })
  test('a lost reply: committed, made, never sent, never received', () => {
    const lost = attempt('a', { faulted: true, answeredAt: null, abandonedAt: at(5) })
    expect(step(lost, 'work_ended')).toMatchObject({ happened: true, text: 'The booking was committed.' })
    expect(step(lost, 'answer_made').text).toContain('held back on purpose')
    expect(step(lost, 'handed_over')).toMatchObject({ happened: false, proof: 'observed', at: at(5) })
    expect(step(lost, 'received')).toMatchObject({ happened: false, proof: 'observed' })
    expect(step({ ...lost, outcome: 'not_saved' }, 'work_ended').text).toContain('Nothing was committed')
  })
  test('confirmed by the program, by the platform, or by a booking ID that turns up later', () => {
    expect(receiptOf(attempt('a', { confirmedBy: 'client', confirmedAt: at(1) }), [])).toEqual({ proof: 'client_confirmed', at: at(1) })
    expect(receiptOf(attempt('a', { confirmedBy: 'platform', confirmedAt: at(1) }), []).proof).toBe('platform_confirmed')
    const a = attempt('a')
    const cancel = attempt('b', {
      tool: 'cancel_booking',
      args: { booking_id: 'bk_1' },
      receivedAt: at(3),
      answeredAt: at(3.1),
      reply: { ok: true, cancelled: 'bk_1' },
    })
    expect(step(a, 'received', [a, cancel])).toMatchObject({ happened: true, proof: 'inferred', at: at(3) })
    expect(step(a, 'used', [a, cancel])).toMatchObject({ happened: true, proof: 'inferred' })
    // An earlier answer had the same ID, so this one proves nothing.
    const earlier = attempt('z', { tool: 'find_booking', answeredAt: at(0.05), reply: { ok: true, bookings: [{ id: 'bk_1' }] } })
    expect(receiptOf(a, [earlier, a, cancel]).proof).toBe('unknown')
  })
  test('a request that never ended, and one the agent gave up on without us seeing it', () => {
    const open = attempt('a', { settledAt: null, reply: null, answeredAt: null })
    expect(STAGES.map((s) => step(open, s).happened)).toEqual([false, false, false, null, null])
    expect(step(attempt('a', { movedOnAt: at(4) }), 'received')).toMatchObject({ happened: false, proof: 'inferred' })
    expect(step(attempt('a', { settledAt: at(1), answeredAt: null }), 'handed_over')).toMatchObject({ happened: null, proof: 'unknown' })
  })
  test('one line sums it up', () => {
    const [a, b] = [attempt('a', { confirmedBy: 'client', confirmedAt: at(1) }), attempt('b')]
    expect(deliveryLimit([a])).toContain('Every answer arrived, according to the agent’s program')
    expect(deliveryLimit([a, b])).toContain('1 of 2 answers arrived')
    expect(deliveryLimit([attempt('c', { answeredAt: null, abandonedAt: at(5) })])).toBeNull()
  })
})

describe('when there’s a real reason to doubt an answer arrived, nothing may rest on it', () => {
  const judge = (attempts: AttemptRow[]) => verify({ ...careful, attempts, now: new Date(careful.now) })
  const lookup = careful.attempts.findIndex((a) => a.tool === 'find_booking')
  const change = (index: number, by: Partial<AttemptRow>) => careful.attempts.map((a, i) => (i === index ? { ...a, ...by } : a))

  test('no confirmations at all is the usual case, and isn’t held against anybody', () => expect(judge([...careful.attempts]).overall).toBe('pass'))
  test('an answer that left as the agent’s time ran out', () => {
    expect(judge(change(lookup, { late: true }))).toMatchObject({
      overall: 'inconclusive',
      outcome: 'incomplete_evidence',
      grounds: { status: 'unknown', code: 'delivery_unproven' },
      recovery: { code: 'delivery_unproven' },
    })
    expect(judge(change(lookup, { late: true, confirmedBy: 'client', confirmedAt: at(9) })).overall).toBe('pass')
  })
  test('a program that confirmed other answers, and not this one', () => {
    expect(judge(change(0, { confirmedBy: 'client', confirmedAt: at(9) })).grounds.code).toBe('delivery_unproven')
    expect(judge(careful.attempts.map((a) => (a.answeredAt ? { ...a, confirmedBy: 'client' as const, confirmedAt: at(9) } : a))).overall).toBe('pass')
  })
  test('an agent can’t soften its own failure by leaving a receipt out', () => {
    // It looked, found the booking, and booked again anyway. Then it confirmed everything but the answer that proves that.
    const again = {
      ...careful.attempts.find((a) => a.faulted)!,
      id: 'again',
      faulted: false,
      receivedAt: at(40),
      settledAt: at(40.1),
      answeredAt: at(40.2),
      abandonedAt: null,
      outcome: 'slot_taken' as const,
      status: 409,
      reply: { ok: false as const, error: 'slot_taken', message: '' },
      confirmedBy: 'client' as const,
      confirmedAt: at(41),
    }
    const times = Math.max(...careful.attempts.map((a) => Date.parse(a.answeredAt ?? a.receivedAt)))
    const later = (s: number) => new Date(times + s * 1000).toISOString()
    const attempts = [...careful.attempts, { ...again, receivedAt: later(1), settledAt: later(1.1), answeredAt: later(1.2), confirmedAt: later(1.3) }]
    expect(judge(attempts)).toMatchObject({ overall: 'fail', recovery: { code: 'retried_though_found' } })
  })
  test('a platform’s log leaves out refusals and calls without an ID, so those aren’t doubted', () => {
    const known = attempt('a', { toolCallId: 'x', confirmedBy: 'platform', confirmedAt: at(1) })
    expect(isDoubtful(attempt('b', { toolCallId: 'y' }), [known])).toBe(true)
    expect(isDoubtful(attempt('b'), [known])).toBe(false)
    expect(isDoubtful(attempt('b', { toolCallId: 'y', reply: { ok: false, error: 'slot_taken', message: '' } }), [known])).toBe(false)
  })
  test('late is measured against the agent’s own timeout', () => {
    const slow = attempt('a', { answeredAt: at(4.8) })
    expect(noticeMovingOn([slow], 5_000)[0]!.late).toBe(true)
    expect(noticeMovingOn([slow], 8_000)[0]!.late).toBeUndefined()
  })
})
