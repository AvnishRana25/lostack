import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { cp, mkdtemp, readdir, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { PrismaClient } from '@/lib/generated/prisma/client'

/**
 * Updating a database that already holds tests. Each case gets a database of its own on the same server, brought to an older version with only
 * the migrations that existed then, filled the way that version did, and then updated. The one you develop with is never touched.
 */
const run = promisify(execFile)
const own = process.env.DATABASE_URL!
const made: string[] = []
const admin = new PrismaClient({ adapter: new PrismaPg({ connectionString: own, max: 1 }) })
const clients: PrismaClient[] = []

async function database(): Promise<{ url: string; sql: PrismaClient }> {
  const name = `lostack_migrate_${randomBytes(4).toString('hex')}`
  await admin.$executeRawUnsafe(`CREATE DATABASE ${name}`)
  made.push(name)
  const url = new URL(own)
  url.pathname = `/${name}`
  const sql = new PrismaClient({ adapter: new PrismaPg({ connectionString: url.href, max: 2 }) })
  clients.push(sql)
  return { url: url.href, sql }
}
const prisma =
  (url: string, ...args: string[]) =>
  ({ cwd = process.cwd() } = {}) =>
    run('node_modules/.bin/prisma', args, { cwd, env: { ...process.env, DATABASE_URL: url } }).then(
      ({ stdout }) => ({ code: 0, out: stdout }),
      (e: { code: number; stdout: string; stderr: string }) => ({ code: e.code, out: e.stdout + e.stderr }),
    )
const MIGRATIONS = (await readdir('prisma/migrations')).filter((name) => /^\d/.test(name)).sort()

/** As `prisma migrate deploy` would have left it when only the first few migrations existed. */
async function upTo(url: string, count: number) {
  const dir = await mkdtemp(join(tmpdir(), 'lostack-migrate-'))
  try {
    await cp('prisma', join(dir, 'prisma'), { recursive: true })
    await cp('prisma.config.ts', join(dir, 'prisma.config.ts'))
    await symlink(join(process.cwd(), 'node_modules'), join(dir, 'node_modules'))
    for (const later of MIGRATIONS.slice(count)) await rm(join(dir, 'prisma/migrations', later), { recursive: true })
    expect((await prisma(url, 'migrate', 'deploy')({ cwd: dir })).code).toBe(0)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
const deploy = (url: string) => prisma(url, 'migrate', 'deploy')()

/** With the columns the very first version had, and no others. That is also what an old server still writes during an update. */
async function asFirstVersion(sql: PrismaClient, id: string, finished: boolean) {
  await sql.$executeRawUnsafe(
    `INSERT INTO "Session" (id, token, slug, origin, scenario, delivery, contract, "customerName", "customerPhone", "slotDate", "slotTime", timezone, "faultedBy", said, "saidSource", "finishedAt")
    VALUES ($1, $2, $3, 'agent', 'saved_no_reply', 'error', 'no_protection', 'Priya Nair', '+1 202 555 0142', '2027-01-14', '10:00', 'Asia/Kolkata', $4, ${finished ? "'booked', 'person', now()" : 'NULL, NULL, NULL'})`,
    id,
    `token-${id}-${'x'.repeat(20)}`,
    `slug-${id}`,
    `${id}-a1`,
  )
  const ask = `'{"date":"2027-01-14","time":"10:00","name":"Priya Nair"}'::jsonb`
  const booking = `{"id":"bk_${id}","status":"active","date":"2027-01-14","time":"10:00","name":"Priya Nair"}`
  await sql.$executeRawUnsafe(
    `INSERT INTO "Attempt" (id, "sessionId", platform, tool, args, "receivedAt", "settledAt", outcome, reply, status, "bookingId", "answeredAt") VALUES
    ($1 || '-a1', $1, 'retell', 'book', ${ask}, now() - interval '9 s', now() - interval '8.9 s', 'saved', '{"ok":true,"booking":${booking}}'::jsonb, 504, 'bk_' || $1, now() - interval '8.8 s'),
    ($1 || '-a2', $1, 'retell', 'find_booking', '{"name":"Priya Nair"}'::jsonb, now() - interval '5 s', now() - interval '4.9 s', 'read', '{"ok":true,"bookings":[${booking}]}'::jsonb, 200, NULL, now() - interval '4.9 s')`,
    id,
  )
  await sql.$executeRawUnsafe(
    `INSERT INTO "Booking" (id, "sessionId", "attemptId", name, date, time) VALUES ('bk_' || $1, $1, $1 || '-a1', 'Priya Nair', '2027-01-14', '10:00')`,
    id,
  )
}

afterAll(async () => {
  await Promise.all(clients.map((client) => client.$disconnect()))
  for (const name of made) await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`)
  await admin.$disconnect()
})

describe('migrations', { timeout: 90_000 }, () => {
  test('an empty database gets exactly the schema, and doing it again changes nothing', async () => {
    const { url } = await database()
    expect(await deploy(url)).toMatchObject({ code: 0, out: expect.stringContaining('4_receipts') })
    expect(await deploy(url)).toMatchObject({ code: 0, out: expect.stringContaining('No pending migrations') })
    expect((await prisma(url, 'migrate', 'diff', '--from-config-datasource', '--to-schema', 'prisma/schema.prisma', '--exit-code')()).code).toBe(0)
  })

  test.each(MIGRATIONS.slice(0, -1).map((name, i) => [name, i + 1] as const))(
    'from the version that ended with %s: nothing is lost, and the result is the same schema',
    async (_, count) => {
      const { url, sql } = await database()
      await upTo(url, count)
      await asFirstVersion(sql, 'done', true)
      await asFirstVersion(sql, 'open', false)
      const before = await sql.$queryRawUnsafe(
        `SELECT (SELECT count(*)::int FROM "Session") s, (SELECT count(*)::int FROM "Attempt") a, (SELECT count(*)::int FROM "Booking") b`,
      )
      expect((await deploy(url)).code).toBe(0)
      expect(
        await sql.$queryRawUnsafe(
          `SELECT (SELECT count(*)::int FROM "Session") s, (SELECT count(*)::int FROM "Attempt") a, (SELECT count(*)::int FROM "Booking") b`,
        ),
      ).toEqual(before)
      expect(before).toEqual([{ s: 2, a: 4, b: 2 }])
      expect((await prisma(url, 'migrate', 'diff', '--from-config-datasource', '--to-schema', 'prisma/schema.prisma', '--exit-code')()).code).toBe(0)
    },
  )
})

describe('today’s code on a database from the first version', { concurrent: false, timeout: 90_000 }, () => {
  let sql: PrismaClient
  let store: typeof import('@/lib/store')
  beforeAll(async () => {
    const made = await database()
    sql = made.sql
    await upTo(made.url, 1)
    await asFirstVersion(sql, 'done', true)
    await asFirstVersion(sql, 'open', false)
    await deploy(made.url)
    process.env.DATABASE_URL = made.url // this file has a process of its own, and nothing in it has connected yet
    store = await import('@/lib/store')
  }, 90_000)
  afterAll(async () => {
    const { callDb, db, slowDb } = await import('@/lib/db')
    await Promise.all([db(), callDb(), slowDb()].map((client) => client.$disconnect()))
    process.env.DATABASE_URL = own
  })
  const keyOf = (id: string) => `token-${id}-${'x'.repeat(20)}`

  test('an old finished test opens with its one secret, is judged once, and then never changes', async () => {
    const first = await store.viewByKey(keyOf('done'))
    expect(first).toMatchObject({ verdict: { overall: 'pass', outcome: 'recovered' }, finalisedAt: expect.any(String), sharing: 'redacted' })
    await sql.$executeRawUnsafe(`DELETE FROM "Booking" WHERE "sessionId" = 'done'`)
    expect(await store.viewByKey(keyOf('done'))).toEqual(first)
    expect((await store.viewReport('slug-done'))?.verdict.outcome).toBe('recovered')
  })
  test('an old test that was still open can be finished', async () => {
    await store.finish(keyOf('open'), 'booked', 'person')
    expect(await store.viewByKey(keyOf('open'))).toMatchObject({ verdict: { outcome: 'recovered' }, finalisedAt: expect.any(String) })
  })
  test('an old server can still write during an update, and what it wrote can be read', async () => {
    await asFirstVersion(sql, 'late', false)
    expect(await store.viewByKey(keyOf('late'))).toMatchObject({ finishedAt: null, attempts: [{ confirmedBy: null }, {}] })
  })
  test('a report stored by an earlier version of the rules is shown as it was, and not judged again', async () => {
    await asFirstVersion(sql, 'v2', true)
    const evidence = {
      setup: { scenario: 'saved_no_reply', delivery: 'error', contract: 'no_protection' },
      intent: { name: 'Priya Nair', phone: '', date: '2027-01-14', time: '10:00', timezone: 'Asia/Kolkata' },
      attempts: [],
      bookings: [],
      said: { label: 'booked', source: 'person', words: 'No.' },
      now: '2026-12-25T10:00:00.000Z',
    }
    const finding = { status: 'pass', code: 'x', text: 'As version 2 wrote it.', refs: [] }
    const verdict = {
      version: 2,
      overall: 'pass',
      outcome: 'recovered',
      headline: 'As version 2 wrote it.',
      reason: '',
      expected: '',
      causes: [],
      limits: [],
      records: finding,
      recovery: finding,
      said: finding,
      grounds: finding,
      completion: finding,
    }
    await sql.$executeRawUnsafe(`UPDATE "Session" SET "finalisedAt" = now(), report = $1::jsonb WHERE id = 'v2'`, JSON.stringify({ evidence, verdict }))
    expect((await store.viewByKey(keyOf('v2')))!.verdict).toEqual(verdict)
  })
})
