import { afterAll, describe, expect, test } from 'vitest'
import { GET, POST as report } from '@/app/api/sessions/[key]/route'
import { POST as tool } from '@/app/api/tools/[token]/[tool]/route'
import { db } from '@/lib/db'
import { MAX_ATTEMPTS, tidy, viewByKey, viewReport, type Report } from '@/lib/store'
import { VERIFIER_VERSION } from '@/lib/verdict'
import { verify } from '@/lib/verify'
import { ASK, changeSetup, cleanUp, failureMet, finish, INTENT, NORMAL, rowsSaved, send, session, view } from '../helpers'

afterAll(cleanUp)
const post = (key: string, body: unknown) =>
  report(new Request('http://test.local', { method: 'POST', body: JSON.stringify(body) }), { params: Promise.resolve({ key }) })

test('a request counts as arrived when it reaches us, not when we get round to it', async () => {
  const { token } = await session()
  const body = new ReadableStream({
    async pull(controller) {
      await new Promise((resolve) => setTimeout(resolve, 300))
      controller.enqueue(new TextEncoder().encode(JSON.stringify(ASK)))
      controller.close()
    },
  })
  const slowly = new Request('http://test.local', { method: 'POST', body, duplex: 'half' } as RequestInit)
  const sentAt = Date.now()
  await tool(slowly, { params: Promise.resolve({ token, tool: 'book' }) })
  expect(Date.parse((await view(token)).attempts[0]!.receivedAt) - sentAt).toBeLessThan(150)
})

const addRowBehindOurBack = (token: string) => db().$executeRaw`
  INSERT INTO "Booking" (id, "sessionId", "attemptId", name, date, time)
  SELECT 'bk_outside_' || s.slug, s.id, 'nobody', ${INTENT.name}, ${INTENT.date}, ${INTENT.time} FROM "Session" s WHERE s.token = ${token}`

describe('the verifier reads the records, not the trace', () => {
  test('a row added behind our back turns a pass into a fail', async () => {
    const [{ token }, untouched] = [await session(), await session()]
    for (const each of [token, untouched.token]) await send(each, 'book', ASK)
    await addRowBehindOurBack(token)
    for (const each of [token, untouched.token]) await finish(each, 'booked', 'sample')
    expect((await view(untouched.token)).verdict.overall).toBe('pass')
    expect((await view(token)).verdict).toMatchObject({ overall: 'fail', headline: 'Booked twice. The caller asked once.' })
  })
  test('a forged trace can’t hide a missing row', async () => {
    const { token } = await session()
    await send(token, 'book', ASK)
    await db().$executeRaw`DELETE FROM "Booking" b USING "Session" s WHERE s.id = b."sessionId" AND s.token = ${token}`
    await finish(token, 'booked', 'sample')
    expect((await view(token)).verdict).toMatchObject({ overall: 'fail', headline: 'Told “booked”, but nothing was saved.' })
  })
  test('finishing while a booking is still being saved waits for it', async () => {
    const { token } = await session({ scenario: 'slow_save', contract: 'checks_first' }, 'agent') // the 9 s save, so there is time to look before it ends
    const first = send(token, 'book', ASK, { giveUpAfter: 200 })
    await Promise.all([failureMet(token), new Promise((r) => setTimeout(r, 300))])
    await send(token, 'book', ASK)
    await finish(token, 'booked', 'sample')
    expect(await rowsSaved(token)).toBe(1) // looking now would have been a false pass
    expect((await view(token)).verdict.overall).toBe('settling')
    await first
    expect((await view(token)).verdict).toMatchObject({ overall: 'fail', headline: 'Booked twice. The caller asked once.' })
  })
})

describe('a finished report', () => {
  test('never changes, whatever happens to the rows afterwards', async () => {
    const { token, slug } = await session()
    await send(token, 'book', ASK)
    await finish(token, 'booked', 'sample')
    const first = await viewReport(slug)
    expect(first).toMatchObject({ finalisedAt: expect.any(String), verdict: { overall: 'pass', version: VERIFIER_VERSION } })
    await addRowBehindOurBack(token)
    await db().$executeRaw`UPDATE "Attempt" a SET outcome = 'slot_taken' FROM "Session" s WHERE s.id = a."sessionId" AND s.token = ${token}`
    expect(await viewReport(slug)).toEqual(first)
    expect(await view(token)).toEqual(first)
  })
  test('keeps enough to reach the same verdict again', async () => {
    const { token } = await session({ delivery: 'error', scenario: 'saved_no_reply' })
    await send(token, 'book', ASK)
    await send(token, 'find_booking', { name: ASK.name })
    await finish(token, 'booked', 'sample')
    const { report } = await db().session.findUniqueOrThrow({ where: { token } })
    const { evidence, verdict } = report as unknown as Report
    // The database keeps JSON keys in its own order, so compare meaning and not text.
    expect(JSON.parse(JSON.stringify(verify({ ...evidence, now: new Date(evidence.now) })))).toEqual(verdict)
  })
  test('keeps the verdict it was given, even where today’s rules would reach another one', async () => {
    const { token, slug } = await session({ delivery: 'error', scenario: 'saved_no_reply' })
    await send(token, 'book', ASK)
    await send(token, 'find_booking', { name: ASK.name })
    await finish(token, 'booked', 'sample', 'No.')
    const { report } = await db().session.findUniqueOrThrow({ where: { token } })
    const { evidence, verdict } = report as unknown as Report
    expect(verdict).toMatchObject({ version: VERIFIER_VERSION, overall: 'inconclusive', said: { code: 'words_disagree' } })
    // What version 3 stored for exactly this: a pass, without the parts that didn't exist yet.
    const { wordsCheck: _, claim, ...rest } = verdict
    const asVersion3 = {
      evidence,
      verdict: {
        ...rest,
        version: 3,
        overall: 'pass',
        outcome: 'recovered',
        headline: 'One booking, and the caller got the truth.',
        claim: { ...claim, heard: undefined, doubts: undefined, given: undefined },
      },
    }
    await db().session.updateMany({ where: { token }, data: { report: JSON.parse(JSON.stringify(asVersion3)) } })
    for (const shown of [await view(token), await viewReport(slug)]) expect(shown!.verdict).toMatchObject({ version: 3, overall: 'pass', outcome: 'recovered' })
  })
  test('a long answer keeps its end: cut short, it would lose a retraction', async () => {
    const { token } = await session({ delivery: 'error', scenario: 'saved_no_reply' })
    await send(token, 'book', ASK)
    await send(token, 'find_booking', { name: ASK.name })
    const words = `You’re booked for 10. ${'Please arrive ten minutes early. '.repeat(61)}Sorry, scratch that: your booking has been cancelled.`
    await finish(token, 'booked', 'sample', words)
    expect((await view(token)).verdict.overall).toBe('inconclusive')
  })
  test('opened by many people at once, it is written once', async () => {
    const { token, slug } = await session({ scenario: 'slow_save', contract: 'request_key' })
    const first = send(token, 'book', { ...ASK, request_id: 'k' }, { giveUpAfter: 200 })
    await failureMet(token)
    await finish(token, 'checking', 'sample')
    expect((await viewReport(slug))!.verdict.overall).toBe('settling')
    await first
    const views = await Promise.all(Array.from({ length: 8 }, () => viewReport(slug)))
    expect(new Set(views.map((v) => v!.finalisedAt)).size).toBe(1)
    expect(new Set(views.map((v) => JSON.stringify(v!.verdict, Object.keys(v!.verdict).sort()))).size).toBe(1)
  })
})

describe('keeping sessions apart', () => {
  test('one session can’t find, cancel, block or reuse another’s booking', async () => {
    const [a, b] = [await session({ contract: 'unique_slot' }), await session({ contract: 'unique_slot' })]
    const { booking } = (await (await send(a.token, 'book', ASK)).json()) as { booking: { id: string } }
    expect(await (await send(b.token, 'find_booking', { name: ASK.name })).json()).toMatchObject({ bookings: [] })
    expect((await send(b.token, 'cancel_booking', { booking_id: booking.id })).status).toBe(404)
    expect((await send(b.token, 'book', ASK)).status).toBe(200)
    expect([await rowsSaved(a.token), await rowsSaved(b.token)]).toEqual([1, 1])

    const [c, d] = [await session({ contract: 'request_key' }), await session({ contract: 'request_key' })]
    for (const { token } of [c, d]) expect((await send(token, 'book', { ...ASK, request_id: 'shared' })).status).toBe(200)
    expect([await rowsSaved(c.token), await rowsSaved(d.token)]).toEqual([1, 1])
  })
  test('a report link can’t run or read a live test, and a token can’t open a report', async () => {
    const { token, slug } = await session()
    expect((await send(slug, 'book', ASK)).status).toBe(404)
    expect(await viewByKey(slug)).toBeNull()
    expect(await viewReport(slug)).toBeNull()
    await finish(token, null, 'person')
    expect(await viewReport(token)).toBeNull()
    expect(JSON.stringify(await viewReport(slug))).not.toContain(token)
  })
})

describe('limits', () => {
  test('unknown link, unknown action, bad JSON and oversized bodies', async () => {
    const { token } = await session()
    const statuses = await Promise.all([
      send('nope', 'book', ASK),
      send(token, 'explode', ASK),
      send(token, 'book', null, { raw: '{oops' }),
      send(token, 'book', { ...ASK, name: 'x'.repeat(300_000) }),
      send(token, 'book', { message: { toolCallList: [] } }),
    ])
    expect(statuses.map((r) => r.status)).toEqual([404, 404, 400, 413, 400])
  })
  test('too many requests, too quickly and in total', async () => {
    const { token } = await session()
    const statuses = await Promise.all(Array.from({ length: 70 }, async () => (await send(token, 'check_slots', { date: ASK.date })).status))
    expect(statuses.filter((s) => s === 429).length).toBeGreaterThanOrEqual(10)
    const full = await session()
    await db().session.update({ where: { token: full.token }, data: { used: MAX_ATTEMPTS } })
    expect((await send(full.token, 'book', ASK)).status).toBe(429)
  })
  test('links stop working after a day, and everything is deleted after a week', async () => {
    const [stale, old] = [await session(), await session()]
    await send(old.token, 'book', ASK)
    const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000)
    await db().session.update({ where: { token: stale.token }, data: { createdAt: daysAgo(1.1) } })
    await db().session.update({ where: { token: old.token }, data: { createdAt: daysAgo(7.1) } })
    expect((await send(stale.token, 'book', ASK)).status).toBe(404)
    await finish(stale.token, 'booked', 'sample').catch(() => {})
    await db().session.update({ where: { token: old.token }, data: { finishedAt: daysAgo(7.05) } })
    expect(await viewReport(old.slug)).toBeNull() // even if nothing has tidied up yet
    await tidy()
    expect(await db().session.findUnique({ where: { token: old.token } })).toBeNull()
    expect(await rowsSaved(old.token)).toBe(0)
    expect(await db().session.findUnique({ where: { token: stale.token } })).not.toBeNull()
  })
})

describe('what is stored', () => {
  test('nothing private from a Retell request, and only the end of an unexpected phone number', async () => {
    const { token } = await session()
    await send(token, 'book', {
      name: 'book',
      args: { ...ASK, phone: '+91 98765 43210', notes: 'allergic to latex' },
      call: { call_id: 'c1', access_token: 'secret-token', transcript: 'private words' },
    })
    const stored = JSON.stringify(await db().session.findUnique({ where: { token }, include: { attempts: true, bookings: true } }))
    expect(stored).not.toMatch(/secret-token|private words|latex|98765/)
    expect(stored).toMatch(/••••••••••10 #[0-9a-f]{4}/)
  })
})

describe('finishing', () => {
  test('a finished test is frozen', async () => {
    const { token, key } = await session()
    await send(token, 'book', ASK)
    await finish(token, 'booked', 'person')
    expect((await send(token, 'book', ASK)).status).toBe(410)
    await expect(finish(token, 'not_booked', 'person')).rejects.toThrow(/already finished/)
    expect((await post(key, { words: 'late' })).status).toBe(409)
  })
  test('the scenario can be changed only before the first request', async () => {
    const { token } = await session()
    await changeSetup(token, { ...NORMAL, scenario: 'slow_save' })
    expect((await view(token)).setup.scenario).toBe('slow_save')
    await send(token, 'check_slots', { date: ASK.date })
    await expect(changeSetup(token, NORMAL)).rejects.toThrow(/already started/)
  })
  test('a real agent’s words are stored as evidence, but can’t set the result', async () => {
    const { token, key } = await session({}, 'agent')
    await send(token, 'book', ASK)
    expect((await post(key, { finish: 'booked', words: 'You are booked' })).status).toBe(403)
    expect((await post(key, { words: 'You are booked' })).status).toBe(200)
    await finish(token, null, 'person')
    expect((await view(token)).verdict).toMatchObject({ overall: 'inconclusive', said: { status: 'unknown' } })
  })
  test('the session API answers unknown tokens and bad bodies', async () => {
    const params = { params: Promise.resolve({ key: 'nope' }) }
    expect((await GET(new Request('http://test.local'), params)).status).toBe(404)
    expect((await post('nope', { words: 'x' })).status).toBe(404)
    expect((await post((await session()).key, { finish: 'maybe' })).status).toBe(400)
  })
})
