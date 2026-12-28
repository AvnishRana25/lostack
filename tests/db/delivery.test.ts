import { afterAll, describe, expect, test, vi } from 'vitest'
import { POST as owner } from '@/app/api/sessions/[key]/route'
import { POST as tool } from '@/app/api/tools/[token]/[tool]/route'
import { POST as received } from '@/app/api/tools/[token]/received/route'
import { db } from '@/lib/db'
import { deliveryOf } from '@/lib/delivery'
import { timing } from '@/lib/scenarios'
import { ASK, cleanUp, failureMet, finish, INTENT, send, session, view } from '../helpers'

afterAll(cleanUp)

const confirm = (token: string, requests: unknown) =>
  received(new Request('http://test.local', { method: 'POST', body: JSON.stringify({ requests }) }), { params: Promise.resolve({ token }) })
const tell = (key: string, body: object) =>
  owner(new Request('http://test.local', { method: 'POST', body: JSON.stringify(body) }), { params: Promise.resolve({ key }) })
const idOf = (response: Response) => response.headers.get('x-lostack-request')!

describe('an agent’s program confirms what reached it', () => {
  test('an answer is only “sent” until it says so', async () => {
    const { token } = await session()
    const answer = await send(token, 'book', ASK)
    expect((await view(token)).attempts[0]).toMatchObject({ answeredAt: expect.any(String), confirmedBy: null })
    expect((await confirm(token, [idOf(answer)])).status).toBe(204)
    const { attempts } = await view(token)
    expect(attempts[0]).toMatchObject({ confirmedBy: 'client', confirmedAt: expect.any(String) })
    expect(deliveryOf(attempts[0]!, attempts).find((s) => s.stage === 'received')).toMatchObject({ happened: true, proof: 'client_confirmed' })
  })
  test('the header is there for a silence too, so it gives nothing away', async () => {
    for (const scenario of ['saved_no_reply', 'unsaved_no_reply'] as const) {
      const { token } = await session({ scenario, delivery: 'error' })
      const answer = await send(token, 'book', ASK)
      expect([answer.status, idOf(answer)]).toEqual([504, expect.stringMatching(/^[\w-]{36}$/)])
      expect([...answer.headers.keys()].sort()).toEqual(['content-type', 'x-lostack-request'])
      // Something did arrive: an error. The answer that was held back didn't, so it can't be confirmed.
      await confirm(token, [idOf(answer)])
      expect((await view(token)).attempts[0]).toMatchObject({ status: 504, confirmedBy: null })
    }
  })
  test('nobody can confirm somebody else’s answer, one that was never sent, or anything once the report is final', async () => {
    const [mine, other] = [await session(), await session({ scenario: 'saved_no_reply' })]
    const theirs = idOf(await send(other.token, 'check_slots', { date: INTENT.date }))
    await confirm(mine.token, [theirs])
    expect((await view(other.token)).attempts[0]!.confirmedBy).toBeNull()

    await send(other.token, 'book', ASK, { giveUpAfter: 300 })
    const lost = (await view(other.token)).attempts[1]!
    await confirm(other.token, [lost.id])
    expect((await view(other.token)).attempts[1]).toMatchObject({ abandonedAt: expect.any(String), confirmedBy: null })

    const answer = await send(mine.token, 'book', ASK)
    await finish(mine.token, 'booked', 'sample')
    const before = await view(mine.token)
    await confirm(mine.token, [idOf(answer)])
    expect(await view(mine.token)).toEqual(before)
  })
  test('nonsense is refused, and an unknown ID looks no different from a known one', async () => {
    const { token } = await session()
    for (const bad of [[], 'x', ['x'], [{ not: null }], Array(21).fill(crypto.randomUUID()), undefined]) expect((await confirm(token, bad)).status).toBe(400)
    expect((await confirm(token, [crypto.randomUUID()])).status).toBe(204)
    expect((await confirm('no-such-token', [crypto.randomUUID()])).status).toBe(204)
  })
})

describe('the agent’s platform confirms what it logged', () => {
  const retell = (id: string, args: object) => ({
    name: 'book',
    args,
    chat: { chat_id: 'c', message_with_tool_calls: [{ role: 'tool_call_invocation', name: 'book', tool_call_id: id }] },
  })
  test('by its own call IDs, with the owner’s key', async () => {
    const { token, key } = await session()
    await send(token, 'book', retell('tc_1', ASK))
    await send(token, 'book', retell('tc_2', { ...ASK, time: '11:30' }))
    expect(await (await tell(key, { received: ['tc_1', 'tc_9'] })).json()).toEqual({ confirmed: 1 })
    expect((await view(token)).attempts.map((a) => a.confirmedBy)).toEqual(['platform', null])
    expect((await tell(token, { received: ['tc_2'] })).status).toBe(404) // the agent's token isn't the owner's key
  })
  test('an ID that two requests share can’t say which answer arrived', async () => {
    const { token, key } = await session()
    await send(token, 'book', retell('tc_1', ASK))
    await send(token, 'book', retell('tc_1', ASK))
    expect(await (await tell(key, { received: ['tc_1'] })).json()).toEqual({ confirmed: 0 })
  })
})

test('a caller who hangs up while we write the answer down got no answer', async () => {
  const { token } = await session({ scenario: 'saved_no_reply', delivery: 'timeout' })
  const caller = new AbortController()
  const request = tool(new Request('http://test.local', { method: 'POST', body: JSON.stringify(ASK), signal: caller.signal }), {
    params: Promise.resolve({ token, tool: 'book' }),
  })
  await failureMet(token)
  await vi.waitFor(async () => expect((await view(token)).attempts[0]!.settledAt).not.toBeNull(), { timeout: 5_000, interval: 20 })
  await db().$transaction(
    async (tx) => {
      // Hold the row, so that the note “answered” has to wait. Then hang up, and let go.
      await tx.$executeRaw`SELECT id FROM "Attempt" WHERE "sessionId" = (SELECT id FROM "Session" WHERE token = ${token}) FOR UPDATE`
      await vi.waitFor(
        async () => {
          const [waiting] = await db().$queryRaw<
            { n: number }[]
          >`SELECT count(*)::int AS n FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query LIKE '%"answeredAt"%'`
          expect(waiting!.n).toBeGreaterThan(0)
        },
        { timeout: timing('sample_hasty').hold + 5_000, interval: 25 },
      )
      caller.abort()
    },
    { timeout: 14_000 },
  )
  expect((await request).status).toBe(499)
  expect((await view(token)).attempts[0]).toMatchObject({ answeredAt: null, abandonedAt: expect.any(String) })
})
