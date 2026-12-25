import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from './generated/prisma/client'

const globalForDb = globalThis as unknown as { db?: PrismaClient; bookingDb?: PrismaClient }

/** A slow save holds its connection until it ends, so this is also how many can run at once. */
export const BOOKING_CONNECTIONS = 15
const OTHER_CONNECTIONS = 5
/**
 * Postgres enforces these even if this server hangs or dies. A booking left open is undone long before a report stops waiting for it
 * (`GIVE_UP_MS`), so nothing can be saved after its report is final. A slow save holds others up for 9 s at most.
 */
const LIMITS = { connectionTimeoutMillis: 5_000, statement_timeout: 20_000, idle_in_transaction_session_timeout: 30_000 }

function connect(max: number): PrismaClient {
  const connectionString = process.env.DATABASE_URL
  if (!connectionString) throw new Error('DATABASE_URL is not set. Copy .env.example to .env first.')
  // Never closed for being idle. Opening one can take longer than an agent is willing to wait, which would spoil a test.
  return new PrismaClient({ adapter: new PrismaPg({ connectionString, max, idleTimeoutMillis: 0, ...LIMITS }) })
}

/** One client per process, including across dev reloads. Connects on first use, so builds need no database. */
export const db = () => (globalForDb.db ??= connect(OTHER_CONNECTIONS))
/** Only for the transactions that save a booking. Kept apart so that slow ones can't freeze the pages. */
export const bookingDb = () => (globalForDb.bookingDb ??= connect(BOOKING_CONNECTIONS))

/** Opens every connection before the first visitor needs one. The short sleep keeps them from sharing. */
export const warmUp = () =>
  Promise.all([[db(), OTHER_CONNECTIONS] as const, [bookingDb(), BOOKING_CONNECTIONS] as const].flatMap(([client, count]) =>
    Array.from({ length: count }, () => client.$queryRaw`SELECT 1 FROM pg_sleep(0.1)`)))
