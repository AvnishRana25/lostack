import { afterAll, expect, test, vi } from 'vitest'
import { GET as health } from '@/app/api/health/route'
import { callDb, db, SLOW_CONNECTIONS, slowDb } from '@/lib/db'
import { checkSettings } from '@/lib/startup'
import { cleanUp, session, view } from '../helpers'

afterAll(cleanUp)

test('slow saves can use up their own connections, and everything else still works', async () => {
  const { token } = await session()
  let busy = 0
  const hogs = Array.from({ length: SLOW_CONNECTIONS + 5 }, () =>
    slowDb().$transaction(async (tx) => {
      busy += 1
      await tx.$queryRaw`SELECT 1 FROM pg_sleep(2)`
    }, { timeout: 10_000, maxWait: 10_000 }))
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
})

test('Postgres itself enforces the time limits, on every kind of connection', async () => {
  for (const client of [db(), callDb(), slowDb()]) {
    const [limits] = await client.$queryRaw<object[]>`SELECT current_setting('statement_timeout') AS statement, current_setting('idle_in_transaction_session_timeout') AS idle`
    expect(limits).toEqual({ statement: '20s', idle: '30s' })
  }
})
