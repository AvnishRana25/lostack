import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from './generated/prisma/client'

type Pool = 'pages' | 'calls' | 'slow'
const globalForDb = globalThis as unknown as { pools?: Partial<Record<Pool, PrismaClient>> }

/**
 * Three sets of connections, so that one kind of work can't starve another. A slow save holds its connection for seconds, and so does every
 * booking waiting behind it. Reading pages must never delay a call, because an agent's patience is part of the test.
 */
export const SLOW_CONNECTIONS = 15
const CONNECTIONS: Record<Pool, number> = { pages: 5, calls: 10, slow: SLOW_CONNECTIONS }
/**
 * Postgres enforces these even if this server hangs or dies. A booking left open is undone long before a report stops waiting for it
 * (`GIVE_UP_MS`), so nothing can be saved after its report is final. A slow save holds others up for 9 s at most.
 */
const LIMITS = { connectionTimeoutMillis: 5_000, statement_timeout: 20_000, idle_in_transaction_session_timeout: 30_000 }

/** One client of each kind per process, including across dev reloads. Connects on first use, so builds need no database. */
function pool(name: Pool): PrismaClient {
  const connectionString = process.env.DATABASE_URL
  if (!connectionString) throw new Error('DATABASE_URL is not set. Copy .env.example to .env first.')
  const pools = (globalForDb.pools ??= {})
  // Never closed for being idle. Opening one can take longer than an agent is willing to wait, which would spoil a test.
  return (pools[name] ??= new PrismaClient({ adapter: new PrismaPg({ connectionString, max: CONNECTIONS[name], idleTimeoutMillis: 0, ...LIMITS }) }))
}
/** Pages, reports, settings and cleaning up. */
export const db = () => pool('pages')
/** Everything an agent's call needs, except saving slowly. */
export const callDb = () => pool('calls')
/** Bookings in a test of slow saves, and the ones waiting behind them. */
export const slowDb = () => pool('slow')

/** Opens every connection before the first visitor needs one. The short sleep keeps them from sharing. */
export const warmUp = () =>
  Promise.all((Object.keys(CONNECTIONS) as Pool[]).flatMap((name) => Array.from({ length: CONNECTIONS[name] }, () => pool(name).$queryRaw`SELECT 1 FROM pg_sleep(0.1)`)))
