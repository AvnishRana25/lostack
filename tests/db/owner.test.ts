import { afterAll, describe, expect, test, vi } from 'vitest'
import { DELETE, GET, POST } from '@/app/api/sessions/[key]/route'
import { GET as download } from '@/app/r/[slug]/download/route'
import { db } from '@/lib/db'
import { callKeyOf, checkConnection, deleteTest, requireSecret, setSharing, viewByKey, viewReport } from '@/lib/store'
import { VERIFIER_VERSION } from '@/lib/verdict'
import { ASK, cleanUp, failureMet, finish, send, session, view } from '../helpers'

afterAll(cleanUp)
const params = (key: string) => ({ params: Promise.resolve({ key }) })
const request = (body?: unknown) => new Request('http://test.local', { method: 'POST', body: JSON.stringify(body) })
const file = async (slug: string, as: string) => download(new Request(`http://test.local/r/${slug}/download?as=${as}`), { params: Promise.resolve({ slug }) })

describe('an agent’s address is not the owner’s key', () => {
  test('whoever holds the tool address can’t read, finish or delete the test, and the owner’s key can’t book', async () => {
    const { token, key } = await session()
    expect(token).not.toBe(key)
    expect((await GET(request(), params(token))).status).toBe(404)
    expect((await POST(request({ judged: 'booked' }), params(token))).status).toBe(404)
    expect((await DELETE(request(), params(token))).status).toBe(404)
    expect((await send(key, 'book', ASK)).status).toBe(404)
    expect((await GET(request(), params(key))).status).toBe(200)
  })
  test('neither secret appears in what the owner’s page polls, or in a shared report', async () => {
    const { token, key, slug } = await session({ contract: 'request_key' })
    await requireSecret(key, true)
    const callKey = (await callKeyOf(key))!
    await send(token, 'book', ASK, { headers: { 'X-LostAck-Key': callKey } })
    await finish(token, 'booked', 'person')
    for (const text of [await (await GET(request(), params(key))).text(), JSON.stringify(await viewReport(slug))])
      for (const secret of [token, key, callKey]) expect(text).not.toContain(secret)
  })
})

describe('what a stranger with the link sees', () => {
  const vapi = (id: string, name: string, args: object) => ({
    message: { type: 'tool-calls', call: { id: 'org-call-778' }, toolCallList: [{ id, function: { name, arguments: args } }] },
  })
  const busy = async () => {
    const made = await session({ contract: 'request_key' }, 'agent')
    const { token } = made
    await send(token, 'book', vapi('toolu_private_1', 'book', { ...ASK, name: 'Real Customer', phone: '+44 7700 900123', request_id: 'crm-4471' }))
    await send(token, 'book', vapi('toolu_private_1', 'book', { ...ASK, name: 'Real Customer', phone: '+44 7700 900123', request_id: 'crm-4471' }))
    await send(token, 'find_booking', vapi('toolu_private_2', 'find_booking', { name: 'Another Person' }))
    await finish(token, 'booked', 'person', 'Hello Real Customer, you are booked.')
    return made
  }
  const PRIVATE = /Real Customer|Another Person|toolu_private|org-call|crm-4471|you are booked/

  test('no names, IDs or words that aren’t ours, on the page or in either file', async () => {
    const { slug, key } = await busy()
    const shared = (await viewReport(slug))!
    const files = await Promise.all(['md', 'json'].map(async (as) => (await file(slug, as)).text()))
    for (const text of [JSON.stringify(shared), ...files]) expect(text).not.toMatch(PRIVATE)
    // Still enough to follow: equal things keep equal labels, and the result is the same one.
    expect(shared.attempts.map((a) => a.toolCallId)).toEqual(['call 1', 'call 1', 'call 2'])
    const owned = (await viewByKey(key))!
    expect(shared.verdict.outcome).toBe(owned.verdict.outcome)
    expect(shared.verdict.records.text).toContain('“another name 1”')
    expect(JSON.stringify(owned)).toMatch(/Real Customer/)
  })
  test('the files are complete and say which rules were used', async () => {
    const { slug } = await busy()
    const markdown = await file(slug, 'md')
    expect(markdown.headers.get('content-disposition')).toContain('lostack-report.md')
    expect(await markdown.text()).toMatch(
      new RegExp(`# Fail\\. The wrong details were saved\\.[\\s\\S]*by version ${VERIFIER_VERSION} of the rules[\\s\\S]*## Every request[\\s\\S]*## Limits`),
    )
    expect(await (await file(slug, 'json')).json()).toMatchObject({
      verifier: VERIFIER_VERSION,
      result: { outcome: 'wrong_details' },
      findings: { records: { code: 'wrong_details' } },
      requests: [{ n: 1 }, { n: 2 }, { n: 3 }],
    })
  })
  test('the owner can share everything, or nothing, and a stopped link never comes back', async () => {
    const { slug, key } = await busy()
    await setSharing(key, 'full')
    expect(JSON.stringify(await viewReport(slug))).toMatch(/toolu_private_1/)
    await setSharing(key, 'off')
    expect(await viewReport(slug)).toBeNull()
    const hidden = (await viewByKey(key))!
    expect(await viewReport(hidden.slug)).toBeNull()
    await setSharing(key, 'redacted')
    expect(await viewReport(slug)).toBeNull()
    expect(await viewReport((await viewByKey(key))!.slug)).not.toBeNull()
  })
  test('a test that isn’t finished has no file', async () => expect((await file((await session()).slug, 'md')).status).toBe(404))
})

describe('deleting', () => {
  test('is immediate and complete, and a booking still being saved leaves nothing behind', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {}) // the save has nothing left to belong to, and says so
    const { token, key, slug } = await session({ scenario: 'slow_save' })
    const saving = send(token, 'book', ASK, { giveUpAfter: 200 })
    await failureMet(token)
    const { id } = await db().session.findUniqueOrThrow({ where: { token }, select: { id: true } })
    expect((await DELETE(request(), params(key))).status).toBe(204)
    expect([await viewByKey(key), await viewReport(slug)]).toEqual([null, null])
    await saving
    expect(await db().attempt.count({ where: { sessionId: id } })).toBe(0)
    expect(await db().booking.count({ where: { sessionId: id } })).toBe(0)
    quiet.mockRestore()
    expect((await send(token, 'book', ASK)).status).toBe(404)
    expect(await deleteTest(key)).toBe(false)
  })
})

test('deleting a test while a call is being handled is no fault of LostAck’s, and isn’t logged as one', { concurrent: false }, async () => {
  const { token, key } = await session({ scenario: 'slow_save' })
  const logged = vi.spyOn(console, 'error')
  const booking = send(token, 'book', ASK)
  await failureMet(token)
  await deleteTest(key)
  expect((await booking).status).toBe(404)
  expect(logged.mock.calls.filter(([line]) => String(line).includes('call.fail'))).toEqual([])
  logged.mockRestore()
})

describe('checking the connection', () => {
  test('proves an action arrives without booking anything or using up the test', async () => {
    const { token, key } = await session({ scenario: 'saved_no_reply', delivery: 'error' })
    await checkConnection(key, true)
    const answer = await send(token, 'book', { name: 'book', args: ASK, call: { call_id: 'c1' } })
    expect(answer.status).toBe(200)
    expect(await answer.json()).toMatchObject({ connected: true })
    const checked = await view(token)
    expect(checked).toMatchObject({
      probing: true,
      attempts: [],
      bookings: [],
      connections: { book: { platform: 'retell', hasIds: true, authenticated: false } },
    })
    expect(checked.connections.find_booking).toBeUndefined()

    await checkConnection(key, false)
    expect((await send(token, 'book', ASK)).status).toBe(504) // the failure is still there to be met
    await expect(checkConnection(key, true)).rejects.toThrow(/already started/)
  })
  test('answers Vapi in Vapi’s way', async () => {
    const { token, key } = await session()
    await checkConnection(key, true)
    const response = await send(token, 'book', {
      message: { type: 'tool-calls', toolCallList: [{ id: 't1', function: { name: 'find_booking', arguments: {} } }] },
    })
    expect(await response.json()).toMatchObject({ results: [{ toolCallId: 't1', result: expect.stringContaining('connected') }] })
    expect(Object.keys((await view(token)).connections)).toEqual(['find_booking'])
  })
})

describe('the secret header', () => {
  test('without it a call is refused and leaves no trace. With it, the report can say who sent it', async () => {
    const { token, key } = await session()
    await requireSecret(key, true)
    const callKey = (await callKeyOf(key))!
    expect((await send(token, 'book', ASK)).status).toBe(401)
    expect((await send(token, 'book', ASK, { headers: { 'X-LostAck-Key': 'x'.repeat(callKey.length) } })).status).toBe(401)
    expect((await view(token)).attempts).toEqual([])
    expect((await send(token, 'book', ASK, { headers: { 'X-LostAck-Key': callKey } })).status).toBe(200)
    expect((await view(token)).attempts).toMatchObject([{ authenticated: true }])
    await expect(requireSecret(key, false)).rejects.toThrow(/already started/)
  })
})

describe('an agent that never calls anything', () => {
  test('“booked” with nothing to show it was connected: can’t say', async () => {
    const { token } = await session({}, 'agent')
    await finish(token, 'booked', 'person', 'You’re all set!')
    expect((await view(token)).verdict).toMatchObject({
      overall: 'inconclusive',
      outcome: 'connection_unproven',
      said: { status: 'unknown' },
      grounds: { status: 'unknown' },
      causes: [
        { who: 'connection', sure: 'possible' },
        { who: 'agent', sure: 'possible' },
      ],
    })
  })
  test('“booked” after the book action was shown to work: a fail, with the other explanation still listed', async () => {
    const { token, key } = await session({}, 'agent')
    await checkConnection(key, true)
    await send(token, 'book', ASK)
    await finish(token, 'booked', 'person')
    expect((await view(token)).verdict).toMatchObject({
      overall: 'fail',
      outcome: 'never_asked',
      causes: [
        { who: 'agent', sure: 'likely' },
        { who: 'connection', sure: 'possible' },
      ],
    })
  })
  test('a check of some other action isn’t enough', async () => {
    const { token, key } = await session({}, 'agent')
    await checkConnection(key, true)
    await send(token, 'check_slots', { date: ASK.date })
    await finish(token, 'booked', 'person')
    expect((await view(token)).verdict.outcome).toBe('connection_unproven')
  })
  test('claiming nothing isn’t judged', async () => {
    const { token } = await session({}, 'agent')
    await finish(token, 'not_booked', 'person')
    expect((await view(token)).verdict).toMatchObject({ overall: 'not_tested', outcome: 'not_attempted' })
  })
})

test('a program can report what its agent said, and the report names the source', async () => {
  const { token, key } = await session({}, 'agent')
  await send(token, 'book', ASK)
  expect((await POST(request({ judged: 'booked', words: 'Booked.' }), params(key))).status).toBe(200)
  expect(await view(token)).toMatchObject({
    said: { label: 'booked', source: 'script' },
    verdict: { overall: 'pass', limits: expect.arrayContaining([expect.stringContaining('program that ran it')]) },
  })
})
