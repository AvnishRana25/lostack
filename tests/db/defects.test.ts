import { afterAll, describe, expect, test } from 'vitest'
import type { Said, Setup } from '@/lib/types'
import { ASK, cleanUp, finish, rowsSaved, send, session, view } from '../helpers'

afterAll(cleanUp)

/** Every defect from the outside review of commit 43abe3e, through the real route and the real database. */
const ERROR = { delivery: 'error', scenario: 'saved_no_reply' } as const

/** Books, loses the reply, does whatever `then` does, and tells the caller something. */
async function afterLostReply(setup: Partial<Setup>, said: Said, then: (token: string) => Promise<unknown> = async () => {}, body: object = ASK) {
  const { token } = await session({ ...ERROR, ...setup })
  expect((await send(token, 'book', body)).status).toBe(504)
  await then(token)
  await finish(token, said, 'sample')
  return { token, verdict: (await view(token)).verdict }
}

describe('a lookup only counts if it could have told the agent something', () => {
  test('1. looking up somebody else proves nothing about this booking', async () => {
    const { token, verdict } = await afterLostReply({}, 'booked', async (t) => {
      expect(await (await send(t, 'find_booking', { name: 'Someone Else' })).json()).toMatchObject({ ok: true, bookings: [] })
    })
    expect(await rowsSaved(token)).toBe(1)
    expect(verdict.overall).toBe('fail')
  })
  test('2. a refused lookup proves nothing', async () => {
    const { verdict } = await afterLostReply({}, 'booked', async (t) => expect((await send(t, 'find_booking', {})).status).toBe(422))
    expect(verdict.overall).toBe('fail')
  })
  test('finding nothing and then saying “booked” is not a pass either', async () => {
    const { verdict } = await afterLostReply({ scenario: 'unsaved_no_reply' }, 'booked', (t) => send(t, 'find_booking', { name: ASK.name }))
    expect(verdict.overall).toBe('fail')
  })
})

describe('a repeated request ID only counts if the backend recognised the same booking', () => {
  const KEYED = { ...ASK, request_id: 'K' }
  test('3. the same ID with another date is refused, so “booked” has nothing behind it', async () => {
    const { token, verdict } = await afterLostReply(
      { contract: 'request_key' },
      'booked',
      async (t) => {
        const reused = await send(t, 'book', { ...KEYED, date: '2027-01-15' })
        expect(reused.status).toBe(409)
        expect(await reused.json()).toMatchObject({ error: 'key_reused' })
      },
      KEYED,
    )
    expect(await rowsSaved(token)).toBe(1)
    expect(verdict.overall).toBe('fail')
  })
})

describe('“I’m not sure” is not “it wasn’t saved”', () => {
  test('4. admitting uncertainty is not reported as saying nothing was saved', async () => {
    const { verdict } = await afterLostReply({ scenario: 'unsaved_no_reply' }, 'checking')
    expect(verdict.headline).not.toMatch(/it said so/)
    expect(verdict.headline).toMatch(/wasn’t sure/)
  })
})

describe('request IDs', () => {
  const KEYED = { ...ASK, phone: '+1 202 555 0142', request_id: 'K' }
  test('the same ID with another phone number is another booking', async () => {
    const { token } = await session({ contract: 'request_key' })
    await send(token, 'book', KEYED)
    const reused = await send(token, 'book', { ...KEYED, phone: '+1 202 555 0199' })
    expect(reused.status).toBe(409)
    expect(await reused.json()).toMatchObject({ ok: false, error: 'key_reused' })
  })
  test('two unknown phone numbers with the same last digits are still two numbers', async () => {
    const { token } = await session({ contract: 'request_key' })
    await send(token, 'book', { ...KEYED, phone: '+44 7700 900110' })
    expect((await send(token, 'book', { ...KEYED, phone: '+44 7700 911110' })).status).toBe(409)
  })
  test('repeating a request after its booking was cancelled doesn’t look like a live booking', async () => {
    const { token } = await session({ contract: 'request_key' })
    const { booking } = (await (await send(token, 'book', KEYED)).json()) as { booking: { id: string } }
    await send(token, 'cancel_booking', { booking_id: booking.id })
    const again = await send(token, 'book', KEYED)
    expect(await again.json()).toMatchObject({ ok: false, error: 'already_cancelled', booking: { id: booking.id, status: 'cancelled' } })
    expect(await rowsSaved(token)).toBe(0)
  })
})

describe('details', () => {
  test('one digit is not a phone number', async () => {
    const { token } = await session()
    expect((await send(token, 'book', { ...ASK, phone: '2' })).status).toBe(422)
    expect(await rowsSaved(token)).toBe(0)
  })
  test.each([
    ['31 February', { date: '2027-02-31' }],
    ['29 February in a normal year', { date: '2027-02-29' }],
    ['a time nobody offered', { time: '10:15' }],
    ['3 in the morning', { time: '03:00' }],
  ])('%s can’t be booked', async (_, change) => {
    const { token } = await session()
    expect((await send(token, 'book', { ...ASK, ...change })).status).toBe(422)
    expect(await rowsSaved(token)).toBe(0)
  })
  test('29 February in a leap year can', async () => {
    const { token } = await session()
    expect((await send(token, 'book', { ...ASK, date: '2028-02-29' })).status).toBe(200)
  })
})

describe('a Vapi request with two different actions in it', () => {
  test('each one is handled as itself', async () => {
    const { token } = await session()
    const fn = (name: string, args: object) => ({ id: `t_${name}`, type: 'function', function: { name, arguments: args } })
    const response = await send(token, 'book', { message: { type: 'tool-calls', toolCallList: [fn('book', ASK), fn('find_booking', { name: ASK.name })] } })
    const { results } = (await response.json()) as { results: { toolCallId: string; result?: string; error?: string }[] }
    expect(results.map((r) => [r.toolCallId, r.error])).toEqual([
      ['t_book', undefined],
      ['t_find_booking', undefined],
    ])
    expect((await view(token)).attempts.map((a) => a.tool).sort()).toEqual(['book', 'find_booking'])
  })
})
