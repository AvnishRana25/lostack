import { randomUUID } from 'node:crypto'
import { afterAll, describe, expect, test, vi } from 'vitest'
import { brokenRule, run } from '@/lib/backend'
import { callDb, db } from '@/lib/db'
import { CONTRACTS, type Contract } from '@/lib/types'
import { ASK, cleanUp, failureMet, rowsSaved, send, session, view } from '../helpers'

afterAll(cleanUp)

const KEYED = { ...ASK, request_id: 'one-intention' }

describe('a retry that races a booking still being saved', () => {
  /** Rows left behind when the retry carries no request ID, and when it does. The unprotected rows are the control: if they stop duplicating, no race is happening. */
  const ROWS: Record<Contract, { plain: number; keyed: number }> = {
    no_protection: { plain: 2, keyed: 2 },
    checks_first: { plain: 2, keyed: 2 },
    unique_slot: { plain: 1, keyed: 1 },
    request_key: { plain: 2, keyed: 1 },
  }

  test.each(
    CONTRACTS.flatMap(
      (contract) =>
        [
          [contract, 'plain'],
          [contract, 'keyed'],
        ] as const,
    ),
  )('%s, %s', async (contract, kind) => {
    const { token } = await session({ scenario: 'slow_save', contract })
    const body = kind === 'plain' ? ASK : KEYED
    const first = send(token, 'book', body, { giveUpAfter: 300 })
    await Promise.all([failureMet(token), new Promise((r) => setTimeout(r, 400))])
    expect(await rowsSaved(token)).toBe(0) // the first booking really is still uncommitted when the retry starts
    const retry = await send(token, 'book', body)
    await first
    expect(await rowsSaved(token)).toBe(ROWS[contract][kind])

    const { attempts } = await view(token)
    expect(attempts[0]!.faulted).toBe(true)
    expect(attempts[0]!.abandonedAt! < attempts[0]!.settledAt!).toBe(true)
    if (contract === 'unique_slot') expect(retry.status).toBe(409)
    if (contract === 'request_key' && kind === 'keyed') expect(await retry.json()).toMatchObject({ ok: true, repeated: true })
  })
})

describe('the same intention sent several times at once', () => {
  const burst = async (contract: Contract, body: object) => {
    const { token } = await session({ contract })
    const replies = await Promise.all(
      Array.from({ length: 5 }, (_, i) => send(token, 'book', { message: { toolCallList: [{ id: `call_${i}`, function: { arguments: body } }] } })),
    )
    return { rows: await rowsSaved(token), replies, attempts: (await view(token)).attempts }
  }

  test('five tool-call IDs, no protection: five bookings', async () => {
    const { rows, attempts } = await burst('no_protection', ASK)
    expect(rows).toBe(5)
    expect(new Set(attempts.map((a) => a.toolCallId)).size).toBe(5)
  })
  test('five tool-call IDs, one per slot: one booking and four refusals', async () => {
    const { rows, attempts } = await burst('unique_slot', ASK)
    expect(rows).toBe(1)
    expect(attempts.map((a) => a.outcome).sort()).toEqual(['saved', 'slot_taken', 'slot_taken', 'slot_taken', 'slot_taken'])
  })
  test('five tool-call IDs, one request ID: one booking, and every caller is given it', async () => {
    const { rows, attempts } = await burst('request_key', KEYED)
    expect(rows).toBe(1)
    expect(new Set(attempts.map((a) => a.bookingId)).size).toBe(1)
  })
  test('a different tool-call ID is not treated as a different intention, and the same one gives no protection', async () => {
    const { token } = await session({ contract: 'no_protection' })
    const same = { message: { toolCallList: [{ id: 'call_1', function: { arguments: ASK } }] } }
    await send(token, 'book', same)
    await send(token, 'book', same)
    expect(await rowsSaved(token)).toBe(2)
  })
  test('several bookings inside one Vapi request also run at the same time', async () => {
    const { token } = await session({ contract: 'unique_slot' })
    const calls = [1, 2, 3].map((n) => ({ id: `t${n}`, function: { arguments: ASK } }))
    const response = await send(token, 'book', { message: { toolCallList: calls } })
    expect(response.status).toBe(200)
    const { results } = (await response.json()) as { results: { toolCallId: string; result?: string; error?: string }[] }
    expect(results.map((r) => r.toolCallId)).toEqual(['t1', 't2', 't3'])
    expect(results.filter((r) => r.result)).toHaveLength(1)
    expect(await rowsSaved(token)).toBe(1)
  })
})

describe('what a request ID promises', () => {
  const PHONED = { ...KEYED, phone: '+1 202 555 0142' }
  /** Books once, then sends `again` with the same request ID. */
  const twice = async (again: object, first: object = PHONED) => {
    const { token } = await session({ contract: 'request_key' })
    await send(token, 'book', first)
    const response = await send(token, 'book', again)
    return { status: response.status, body: (await response.json()) as object, rows: await rowsSaved(token) }
  }
  test.each<[string, object]>([
    ['exactly the same', PHONED],
    ['other spacing and capitals', { ...PHONED, name: ' PRIYA   nair ' }],
    ['the phone number written another way', { ...PHONED, phone: '(202) 555-0142' }],
    ['the phone number left out', KEYED],
    ['an empty phone number', { ...PHONED, phone: '' }],
  ])('%s: the first booking again', async (_, again) =>
    expect(await twice(again)).toMatchObject({ status: 200, rows: 1, body: { ok: true, repeated: true, booking: { status: 'active' } } }),
  )
  test.each<[string, object]>([
    ['another day', { ...PHONED, date: '2027-01-15' }],
    ['another time', { ...PHONED, time: '14:00' }],
    ['another person', { ...PHONED, name: 'Tom Becker' }],
    ['another number', { ...PHONED, phone: '+1 202 555 0143' }],
  ])('%s: refused, and nothing new is saved', async (_, again) =>
    expect(await twice(again)).toMatchObject({ status: 409, rows: 1, body: { ok: false, error: 'key_reused' } }),
  )
  test('no request ID: no protection', async () => expect(await twice(ASK, ASK)).toMatchObject({ status: 200, rows: 2 }))

  test('a repeat that arrives while the first is being saved waits for it. If the first is undone, the repeat is saved', async () => {
    const { token } = await session({ contract: 'request_key' })
    const { id: sessionId } = await db().session.findUniqueOrThrow({ where: { token }, select: { id: true } })
    const work = { sessionId, contract: 'request_key', timezone: 'UTC' } as const
    const args = { ...ASK, request_id: 'k' }
    const first = run({ ...work, attemptId: 'first' }, 'book', args, { rollback: true, commitDelayMs: 2_000 })
    await new Promise((r) => setTimeout(r, 200))
    const second = run({ ...work, attemptId: 'second' }, 'book', args)
    await vi.waitFor(
      async () => {
        const [row] = await db().$queryRaw<
          { n: number }[]
        >`SELECT count(*)::int AS n FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query LIKE 'INSERT INTO%"Booking"%'`
        expect(row!.n).toBeGreaterThan(0) // the repeat really is waiting, not just slow
      },
      { timeout: 1_500, interval: 10 },
    )
    expect((await first).outcome).toBe('not_saved')
    expect(await second).toMatchObject({ outcome: 'saved', status: 200 })
    expect(await db().booking.findMany({ where: { sessionId }, select: { attemptId: true } })).toEqual([{ attemptId: 'second' }])
  })
})

describe('only the calendar’s own rules count as “already booked”', () => {
  const attempt = async (change: { id?: string; requestKey?: string; slotLock?: string }) => {
    const { token } = await session()
    const { id: sessionId } = await db().session.findUniqueOrThrow({ where: { token }, select: { id: true } })
    const row = (extra: object) => ({ id: `bk_${randomUUID()}`, sessionId, attemptId: 'x', name: 'x', date: 'x', time: 'x', ...extra })
    const first = row(change)
    await db().booking.create({ data: first })
    return db()
      .booking.create({ data: row(change.id ? { id: first.id } : change) })
      .then(() => 'no error', brokenRule)
  }
  test('each broken rule is told apart', async () => {
    expect(await attempt({ slotLock: 's' })).toBe('Booking_sessionId_slotLock_key')
    expect(await attempt({ requestKey: 'k' })).toBe('Booking_sessionId_requestKey_key')
    expect(await attempt({ id: `bk_same_${randomUUID()}` })).toBe('Booking_pkey')
    expect(brokenRule(new Error('connection lost'))).toBeUndefined()
  })
  test('a clash of booking IDs is LostAck’s fault, and isn’t reported as a taken slot', async () => {
    const { token } = await session({ contract: 'unique_slot' })
    const clash = Object.assign(new Error('unique'), { code: 'P2002', meta: { driverAdapterError: { cause: { constraint: { index: 'Booking_pkey' } } } } })
    const { id: sessionId } = await db().session.findUniqueOrThrow({ where: { token }, select: { id: true } })
    const broken = vi.spyOn(callDb(), '$transaction').mockRejectedValueOnce(clash)
    await expect(run({ sessionId, attemptId: 'x', contract: 'unique_slot', timezone: 'UTC' }, 'book', ASK)).rejects.toBe(clash)
    broken.mockRestore()
  })
})

describe('silence', () => {
  test.each(['saved_no_reply', 'unsaved_no_reply'] as const)('an error looks the same whether or not it was saved: %s', async (scenario) => {
    const { token } = await session({ scenario, delivery: 'error' })
    const response = await send(token, 'book', ASK)
    expect(response.status).toBe(504)
    expect(await response.text()).toBe('{"error":"Gateway timeout"}')
    // The ID is random either way, so it can't tell the two apart.
    expect([...response.headers.keys()]).toEqual(['content-type', 'x-lostack-request'])
    expect(response.headers.get('x-lostack-request')).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(await rowsSaved(token)).toBe(scenario === 'saved_no_reply' ? 1 : 0)
  })

  test('the booking is already committed while the agent is still waiting', async () => {
    const { token } = await session({ scenario: 'saved_no_reply' })
    const waiting = send(token, 'book', ASK, { giveUpAfter: 1500 })
    await vi.waitFor(async () => expect(await rowsSaved(token)).toBe(1), { timeout: 5_000 })
    await waiting
    const [attempt] = (await view(token)).attempts
    expect(attempt).toMatchObject({ answeredAt: null, abandonedAt: expect.any(String), outcome: 'saved' })
    expect(attempt!.settledAt! < attempt!.abandonedAt!).toBe(true)
  })

  test('only one of several simultaneous bookings meets the failure', async () => {
    const { token } = await session({ scenario: 'saved_no_reply', delivery: 'error' })
    const statuses = await Promise.all(Array.from({ length: 5 }, async () => (await send(token, 'book', ASK)).status))
    expect(statuses.filter((s) => s === 504)).toHaveLength(1)
    expect((await view(token)).attempts.filter((a) => a.faulted)).toHaveLength(1)
  })

  test('a request the calendar can’t read doesn’t use up the failure', async () => {
    const { token } = await session({ scenario: 'saved_no_reply', delivery: 'error' })
    expect((await send(token, 'book', { ...ASK, time: '10am' })).status).toBe(422)
    expect((await send(token, 'book', ASK)).status).toBe(504)
  })
})

describe('the rest of the calendar', () => {
  test('a normal booking can be found, seen as busy, cancelled, and booked again under a unique rule', async () => {
    const { token } = await session({ contract: 'unique_slot' })
    const { booking } = (await (await send(token, 'book', ASK)).json()) as { booking: { id: string } }
    expect(await (await send(token, 'find_booking', { name: 'priya nair' })).json()).toMatchObject({ bookings: [{ id: booking.id }] })
    expect(((await (await send(token, 'check_slots', { date: ASK.date })).json()) as { free: string[] }).free).not.toContain('10:00')
    expect((await send(token, 'cancel_booking', { booking_id: booking.id })).status).toBe(200)
    expect((await send(token, 'cancel_booking', { booking_id: booking.id })).status).toBe(404)
    expect((await send(token, 'book', ASK)).status).toBe(200)
    expect(await rowsSaved(token)).toBe(1)
  })
  test('a request ID can’t be reused for a different booking', async () => {
    const { token } = await session({ contract: 'request_key' })
    await send(token, 'book', KEYED)
    const reused = await send(token, 'book', { ...KEYED, time: '14:00' })
    expect(reused.status).toBe(409)
    expect(await reused.json()).toMatchObject({ error: 'key_reused' })
  })
  test('checking first does refuse a repeat once the first is saved', async () => {
    const { token } = await session({ contract: 'checks_first' })
    await send(token, 'book', ASK)
    expect((await send(token, 'book', ASK)).status).toBe(409)
    expect(await rowsSaved(token)).toBe(1)
  })
})
