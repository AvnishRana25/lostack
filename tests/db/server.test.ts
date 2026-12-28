import { afterAll, describe, expect, test, vi } from 'vitest'
import { GET as health } from '@/app/api/health/route'
import { GET as readSession } from '@/app/api/sessions/[key]/route'
import { POST as startSession } from '@/app/api/sessions/route'
import { callDb, db, SLOW_CONNECTIONS, slowDb } from '@/lib/db'
import { checkSettings } from '@/lib/startup'
import { VERIFIER_VERSION } from '@/lib/verdict'
import { cleanUp, session, view } from '../helpers'

afterAll(cleanUp)

test('slow saves can use up their own connections, and everything else still works', async () => {
  const { token } = await session()
  let busy = 0
  const hogs = Array.from({ length: SLOW_CONNECTIONS + 5 }, () =>
    slowDb().$transaction(
      async (tx) => {
        busy += 1
        await tx.$queryRaw`SELECT 1 FROM pg_sleep(2)`
      },
      { timeout: 10_000, maxWait: 10_000 },
    ),
  )
  await vi.waitFor(() => expect(busy).toBe(SLOW_CONNECTIONS), { timeout: 5_000 })

  const from = Date.now()
  expect((await view(token)).attempts).toEqual([])
  expect((await health()).status).toBe(200)
  expect(Date.now() - from).toBeLessThan(1_000)
  await Promise.all(hogs)
})

test('the server refuses to start with settings that would mislead people', () => {
  const good = { DATABASE_URL: 'postgresql://x', APP_URL: 'https://lostack.example' }
  expect(checkSettings(good)).toEqual([])
  expect(checkSettings({ ...good, DATABASE_URL: undefined })).toEqual([expect.stringContaining('DATABASE_URL')])
  expect(checkSettings({ ...good, APP_URL: undefined })).toEqual([expect.stringContaining('APP_URL')])
  expect(checkSettings({ ...good, APP_URL: 'lostack.example' })).toEqual([expect.stringContaining('APP_URL')])
  expect(checkSettings({ ...good, APP_URL: 'http://lostack.example' })).toEqual([expect.stringContaining('https')])
  expect(checkSettings({ ...good, APP_URL: 'http://localhost:3100' })).toEqual([])
  // Browser tests start more tests a minute than a person would. That switch must never reach a public address.
  expect(checkSettings({ ...good, LOSTACK_NO_LIMITS: '1' })).toEqual([expect.stringContaining('LOSTACK_NO_LIMITS')])
  expect(checkSettings({ ...good, APP_URL: 'http://localhost:3100', LOSTACK_NO_LIMITS: '1' })).toEqual([])
})

test('health says which build this is and how many servers share the database, and nothing about anybody’s test', async () => {
  const answer = (await (await health()).json()) as Record<string, unknown>
  expect(Object.keys(answer).sort()).toEqual(['build', 'cleanup', 'commit', 'ok', 'servers', 'verifier', 'version'])
  expect(answer).toMatchObject({ ok: true, verifier: VERIFIER_VERSION })
  expect(answer.servers).toBeGreaterThanOrEqual(1)
})

describe('when the database can’t be reached', { concurrent: false }, () => {
  test('our API says that it’s our problem and when to try again, and gives nothing else away', async () => {
    const broken = vi
      .spyOn(db().session, 'create')
      .mockRejectedValue(Object.assign(new Error('Can’t reach database server at "db.internal.example" for user "lostack"'), { code: 'P1001' }))
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      const response = await startSession(
        new Request('http://test.local', { method: 'POST', body: JSON.stringify({ scenario: 'none', contract: 'no_protection', origin: 'agent' }) }),
      )
      expect([response.status, response.headers.get('retry-after')]).toEqual([503, '5'])
      expect(await response.json()).toEqual({ code: 'unavailable', error: 'LostAck has a problem right now. It isn’t your agent. Try again in a moment.' })
      const line = String(logged.mock.calls.at(-1)![0])
      expect(JSON.parse(line)).toMatchObject({ event: 'sessions.start.failed', code: 'P1001' })
      expect(line).not.toContain('db.internal.example')
    } finally {
      broken.mockRestore()
      logged.mockRestore()
    }
  })
})

test('every refusal of our API has the same shape', async () => {
  const post = (body: unknown) => startSession(new Request('http://test.local', { method: 'POST', body: JSON.stringify(body) }))
  const wrong = await post({ scenario: 'saved', contract: 'no_protection', origin: 'agent' })
  expect([wrong.status, await wrong.json()]).toEqual([400, { code: 'bad_request', error: expect.stringMatching(/scenario/) }])
  const missing = await readSession(new Request('http://test.local'), { params: Promise.resolve({ key: 'x'.repeat(32) }) })
  expect([missing.status, await missing.json()]).toEqual([404, { code: 'not_found', error: expect.stringMatching(/doesn’t exist/) }])
})

test('Postgres itself enforces the time limits, on every kind of connection', async () => {
  for (const client of [db(), callDb(), slowDb()]) {
    const [limits] = await client.$queryRaw<
      object[]
    >`SELECT current_setting('statement_timeout') AS statement, current_setting('idle_in_transaction_session_timeout') AS idle`
    expect(limits).toEqual({ statement: '20s', idle: '30s' })
  }
})
