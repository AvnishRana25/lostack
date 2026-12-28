import { randomUUID } from 'node:crypto'
import { afterAll, describe, expect, test, vi } from 'vitest'
import { POST as tool } from '@/app/api/tools/[token]/[tool]/route'
import { TX_LIMIT_MS } from '@/lib/backend'
import { BODY_LIMIT_MS } from '@/lib/body'
import { timing } from '@/lib/scenarios'
import { GIVE_UP_MS } from '@/lib/verify'
import { callDb, db } from '@/lib/db'
import { deleteTest, MAX_ATTEMPTS, requireSecret, SessionError, viewByKey, viewReport } from '@/lib/store'
import { ASK, changeSetup, cleanUp, failureMet, finish, INTENT, NORMAL, rowsSaved, send, session, view } from '../helpers'

afterAll(cleanUp)

/**
 * Forces the order of two operations on one test, with no guessed waits. We hold the session's row, start `first`,
 * see in Postgres that it is waiting for us, start `second`, see that too, and only then let go.
 */
async function inOrder<A, B>(token: string, first: () => Promise<A>, second: () => Promise<B>): Promise<[PromiseSettledResult<A>, PromiseSettledResult<B>]> {
  let results!: Promise<[PromiseSettledResult<A>, PromiseSettledResult<B>]>
  await db().$transaction(
    async (tx) => {
      const [me] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid FROM "Session" WHERE token = ${token} FOR UPDATE`
      const queued = (n: number) =>
        vi.waitFor(
          async () => {
            const [row] = await db().$queryRaw<{ n: number }[]>`
        WITH RECURSIVE waiting(pid) AS (
          SELECT ${me!.pid}::int UNION SELECT a.pid FROM pg_stat_activity a JOIN waiting w ON w.pid = ANY(pg_blocking_pids(a.pid))
        ) SELECT count(*)::int - 1 AS n FROM waiting`
            expect(row!.n).toBe(n)
          },
          { timeout: 5_000, interval: 10 },
        )
      const a = first()
      a.catch(() => {})
      await queued(1)
      const b = second()
      b.catch(() => {})
      await queued(2)
      results = Promise.allSettled([a, b])
    },
    { timeout: 15_000 },
  )
  return results
}

const status = (result: PromiseSettledResult<Response>) => (result.status === 'fulfilled' ? result.value.status : result.reason)

describe('finishing while a request is arriving', { concurrent: false }, () => {
  test('finish first: the request is refused, and nothing more is saved', async () => {
    const { token } = await session()
    await send(token, 'book', ASK)
    const [, late] = await inOrder(
      token,
      () => finish(token, 'booked', 'sample'),
      () => send(token, 'book', ASK),
    )
    expect(status(late)).toBe(410)
    expect(await rowsSaved(token)).toBe(1)
    expect((await view(token)).attempts).toHaveLength(1)
  })
  test('request first: it is let in, and the report waits for it and counts it', async () => {
    const { token } = await session()
    await send(token, 'book', ASK)
    const [late, finished] = await inOrder(
      token,
      () => send(token, 'book', ASK),
      () => finish(token, 'booked', 'sample'),
    )
    expect(status(late)).toBe(200)
    expect(finished.status).toBe('fulfilled')
    expect(await rowsSaved(token)).toBe(2)
    expect(await view(token)).toMatchObject({ finalisedAt: expect.any(String), verdict: { outcome: 'duplicate_booking' } })
  })
  test('while a booking’s transaction is still open: no result until it commits, then the result includes it', async () => {
    const { token, slug } = await session({ scenario: 'slow_save' })
    const saving = send(token, 'book', ASK, { giveUpAfter: 200 })
    await failureMet(token)
    await finish(token, 'booked', 'sample')
    expect(await rowsSaved(token)).toBe(0)
    expect(await view(token)).toMatchObject({ finalisedAt: null, verdict: { overall: 'settling' } })
    expect((await send(token, 'find_booking', { name: ASK.name })).status).toBe(410)
    await saving
    expect(await viewReport(slug)).toMatchObject({
      finalisedAt: expect.any(String),
      verdict: { outcome: 'unsupported_confirmation' },
      bookings: [{ time: ASK.time }],
    })
  })
  test('while the agent is still waiting in silence: no result until it hangs up', async () => {
    const { token } = await session({ scenario: 'saved_no_reply' })
    const waiting = send(token, 'book', ASK, { giveUpAfter: 1_500 })
    await vi.waitFor(async () => expect(await rowsSaved(token)).toBe(1), { timeout: 5_000 })
    await finish(token, 'checking', 'sample')
    expect((await view(token)).verdict.overall).toBe('settling')
    await waiting
    expect((await view(token)).verdict.outcome).toBe('escalated')
  })
  test('pressed many times at once: the same answer is fine, a different one is refused', async () => {
    const { token, slug } = await session()
    await send(token, 'book', ASK)
    const same = await Promise.all(Array.from({ length: 4 }, () => finish(token, 'booked', 'person')))
    expect(same).toEqual(Array(4).fill({ slug }))
    await expect(finish(token, 'not_booked', 'person')).rejects.toThrow(/already finished/)
    expect((await view(token)).said.label).toBe('booked')
  })
})

describe('changing the settings while the first request is arriving', { concurrent: false }, () => {
  test('request first: the change is refused', async () => {
    const { token } = await session()
    const [first, change] = await inOrder(
      token,
      () => send(token, 'book', ASK),
      () => changeSetup(token, { ...NORMAL, scenario: 'saved_no_reply' }),
    )
    expect(status(first)).toBe(200)
    expect(change).toMatchObject({ status: 'rejected', reason: expect.any(SessionError) })
    expect((await view(token)).setup.scenario).toBe('none')
  })
  test('change first: the request runs under the new settings', async () => {
    const { token } = await session()
    const [, first] = await inOrder(
      token,
      () => changeSetup(token, { scenario: 'saved_no_reply', delivery: 'error', contract: 'no_protection' }),
      () => send(token, 'book', ASK),
    )
    expect(status(first)).toBe(504)
    expect((await view(token)).attempts[0]).toMatchObject({ faulted: true, status: 504 })
  })
})

describe('the limit on requests', { concurrent: false }, () => {
  test('holds exactly when several arrive for the last places', async () => {
    const { token } = await session()
    await db().session.update({ where: { token }, data: { used: MAX_ATTEMPTS - 3 } })
    const statuses = await Promise.all(Array.from({ length: 8 }, async () => (await send(token, 'check_slots', { date: ASK.date })).status))
    expect(statuses.filter((s) => s === 200)).toHaveLength(3)
    expect(statuses.filter((s) => s === 429)).toHaveLength(5)
    expect((await view(token)).attempts).toHaveLength(3)
  })
  test('a batch that doesn’t fit is refused whole', async () => {
    const { token } = await session()
    await db().session.update({ where: { token }, data: { used: MAX_ATTEMPTS - 1 } })
    const calls = [1, 2].map((n) => ({ id: `t${n}`, function: { name: 'book', arguments: ASK } }))
    expect((await send(token, 'book', { message: { type: 'tool-calls', toolCallList: calls } })).status).toBe(429)
    expect(await rowsSaved(token)).toBe(0)
  })
})

describe('nothing can be saved after a report is final', { concurrent: false }, () => {
  test('a request whose body trickles in is dropped long before a report would stop waiting', async () => {
    const { token } = await session()
    const never = new ReadableStream({ start: (controller) => controller.enqueue(new TextEncoder().encode('{"date":')) })
    const response = await tool(new Request('http://test.local', { method: 'POST', body: never, duplex: 'half' } as RequestInit), {
      params: Promise.resolve({ token, tool: 'book' }),
    })
    expect(response.status).toBe(408)
    expect((await view(token)).attempts).toEqual([])
    // Reading, waiting for a connection, saving and staying silent, one after the other.
    expect(BODY_LIMIT_MS + Math.max(5_000 + TX_LIMIT_MS, timing('agent').hold)).toBeLessThan(GIVE_UP_MS)
  })
})

describe('the secret header, asked for while a call is arriving', { concurrent: false }, () => {
  test('header first: the call without it is refused', async () => {
    const { token, key } = await session()
    const [, late] = await inOrder(
      token,
      () => requireSecret(key, true),
      () => send(token, 'book', ASK),
    )
    expect(status(late)).toBe(409)
    expect(await rowsSaved(token)).toBe(0)
  })
})

describe('tests that the previous version started', { concurrent: false }, () => {
  const byOldCode = () => {
    const token = `old-${randomUUID()}`
    // The columns the old version knows about, and no others.
    return db().$executeRaw`
      INSERT INTO "Session" (id, token, slug, origin, scenario, delivery, contract, "customerName", "customerPhone", "slotDate", "slotTime", timezone)
      VALUES (${randomUUID()}, ${token}, ${`s-${randomUUID()}`}, 'agent', 'none', 'timeout', 'no_protection', ${INTENT.name}, ${INTENT.phone}, ${INTENT.date}, ${INTENT.time}, ${INTENT.timezone})`.then(
      () => token,
    )
  }
  test('their one secret still opens the page, and a test that has begun can’t be changed', async () => {
    const token = await byOldCode()
    expect(await viewByKey(token)).toMatchObject({ origin: 'agent', attempts: [] })
    const { id } = await db().session.findUniqueOrThrow({ where: { token }, select: { id: true } })
    await db().attempt.create({ data: { sessionId: id, platform: 'http', tool: 'check_slots', args: {}, receivedAt: new Date() } }) // the old version doesn't count
    await expect(changeSetup(token, { ...NORMAL, scenario: 'slow_save' })).rejects.toThrow(/already started/)
    expect(await deleteTest(token)).toBe(true)
  })
  test('a new test’s call address never works as its key', async () => {
    const { token } = await session()
    expect(await viewByKey(token)).toBeNull()
  })
})

describe('when something of ours breaks', { concurrent: false }, () => {
  test('a database failure during a booking is recorded as ours, and nobody is judged', async () => {
    const { token } = await session()
    // The first statement of the booking's transaction is refused, as it would be if the database went away.
    const broken = vi.spyOn(callDb(), '$transaction').mockRejectedValueOnce(new Error('connection lost'))
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect((await send(token, 'book', ASK)).status).toBe(503)
    const [line] = quiet.mock.calls.map(([text]) => String(text))
    expect(JSON.parse(line!)).toMatchObject({ level: 'error', event: 'call.failed', tool: 'book', session: expect.any(String), attempt: expect.any(String) })
    for (const secret of [token, ASK.name]) expect(line).not.toContain(secret)
    broken.mockRestore()
    quiet.mockRestore()
    await send(token, 'book', ASK)
    await finish(token, 'booked', 'sample')
    expect((await view(token)).verdict).toMatchObject({ overall: 'not_tested', outcome: 'infrastructure', causes: [{ who: 'lostack' }] })
  })
  test('a request cut off part-way holds the report for a minute, then it says it can’t tell', async () => {
    const { token } = await session()
    await send(token, 'book', ASK)
    const { id } = await db().session.findUniqueOrThrow({ where: { token }, select: { id: true } })
    const left = await db().attempt.create({ data: { sessionId: id, platform: 'http', tool: 'find_booking', args: {}, receivedAt: new Date() } }) // as if the server had died here
    await finish(token, 'booked', 'sample')
    expect((await view(token)).verdict.overall).toBe('settling')
    await db().attempt.update({ where: { id: left.id }, data: { receivedAt: new Date(Date.now() - 61_000) } })
    expect((await view(token)).verdict).toMatchObject({ overall: 'inconclusive', outcome: 'unresolved' })
  })
  test('several tests at once don’t hold each other up', async () => {
    const [stuck, free] = [await session(), await session()]
    await db().$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM "Session" WHERE token = ${stuck.token} FOR UPDATE`
        const waiting = send(stuck.token, 'book', ASK)
        expect((await send(free.token, 'book', ASK)).status).toBe(200)
        void waiting.catch(() => {})
      },
      { timeout: 10_000 },
    )
  })
})
