import { vi } from 'vitest'
import { POST } from '@/app/api/tools/[token]/[tool]/route'
import { callDb, db, slowDb } from '@/lib/db'
import * as store from '@/lib/store'
import type { Intent, Origin, Setup, Tool } from '@/lib/types'

export const INTENT: Intent = { name: 'Priya Nair', phone: '+1 202 555 0142', date: '2027-01-14', time: '10:00', timezone: 'Asia/Kolkata' }
export const ASK = { date: INTENT.date, time: INTENT.time, name: INTENT.name }
export const NORMAL: Setup = { scenario: 'none', delivery: 'timeout', contract: 'no_protection' }

/** Every test made here, and the owner's key for each. */
const keys = new Map<string, string>()
const keyOf = (token: string) => keys.get(token) ?? token

/** Sample timings by default, so a slow save takes 2.25 s rather than 9. */
export async function session(setup: Partial<Setup> = {}, origin: Origin = 'sample_hasty', intent: Intent = INTENT) {
  const created = await store.createSession({ ...NORMAL, ...setup }, intent, origin)
  keys.set(created.token, created.key)
  return created
}

export const send = (token: string, tool: Tool | string, body: unknown, options: { headers?: HeadersInit; raw?: string; giveUpAfter?: number } = {}) =>
  POST(
    new Request('http://test.local', {
      method: 'POST',
      headers: options.headers,
      body: options.raw ?? JSON.stringify(body),
      ...(options.giveUpAfter ? { signal: AbortSignal.timeout(options.giveUpAfter) } : {}),
    }),
    { params: Promise.resolve({ token, tool }) },
  )

/** Waits until a request has met the failure. A fixed wait isn't enough: opening a fresh database connection can take longer. */
export const failureMet = (token: string) =>
  vi.waitFor(
    async () => {
      const { faultedBy } = await db().session.findUniqueOrThrow({ where: { token }, select: { faultedBy: true } })
      if (!faultedBy) throw new Error('No request has met the failure yet.')
    },
    { timeout: 5_000, interval: 20 },
  )

export const view = async (token: string) => (await store.viewByKey(keyOf(token)))!
export const finish = (token: string, ...rest: [Parameters<typeof store.finish>[1], Parameters<typeof store.finish>[2], string?]) =>
  store.finish(keyOf(token), ...rest)
export const changeSetup = (token: string, setup: Setup) => store.changeSetup(keyOf(token), setup)

/** Counts rows with plain SQL, so a test never relies on the code it is testing. */
export async function rowsSaved(token: string): Promise<number> {
  const [row] = await db().$queryRaw<{ n: number }[]>`
    SELECT count(*)::int AS n FROM "Booking" b JOIN "Session" s ON s.id = b."sessionId" WHERE s.token = ${token} AND b."cancelledAt" IS NULL`
  return row!.n
}

export async function cleanUp() {
  await db().session.deleteMany({ where: { token: { in: [...keys.keys()] } } })
  await Promise.all([db().$disconnect(), callDb().$disconnect(), slowDb().$disconnect()])
}
