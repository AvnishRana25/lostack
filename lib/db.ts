import { randomBytes } from 'node:crypto'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from './generated/prisma/client'
import { shared } from './shared'

type Pool = 'pages' | 'calls' | 'slow'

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

/** Postgres shows this next to each connection, so that servers sharing a database can be counted. */
const SERVER = shared('server name', () => `lostack ${randomBytes(4).toString('hex')}`)

/** One client of each kind per process, including across dev reloads. Connects on first use, so builds need no database. */
function pool(name: Pool): PrismaClient {
  const connectionString = process.env.DATABASE_URL
  if (!connectionString) throw new Error('DATABASE_URL is not set. Copy .env.example to .env first.')
  const pools = shared('pools', (): Partial<Record<Pool, PrismaClient>> => ({}))
  // Never closed for being idle. Opening one can take longer than an agent is willing to wait, which would spoil a test.
  return (pools[name] ??= new PrismaClient({
    adapter: new PrismaPg({ connectionString, max: CONNECTIONS[name], idleTimeoutMillis: 0, application_name: SERVER, ...LIMITS }),
  }))
}
/** Pages, reports, settings and cleaning up. */
export const db = () => pool('pages')
/** Everything an agent's call needs, except saving slowly. */
export const callDb = () => pool('calls')
/** Bookings in a test of slow saves, and the ones waiting behind them. */
export const slowDb = () => pool('slow')

/** Opens every connection before the first visitor needs one. The short sleep keeps them from sharing. */
export const warmUp = () =>
  Promise.all(
    (Object.keys(CONNECTIONS) as Pool[]).flatMap((name) => Array.from({ length: CONNECTIONS[name] }, () => pool(name).$queryRaw`SELECT 1 FROM pg_sleep(0.1)`)),
  )

/** In megabytes, with everything in it. */
export async function databaseSize(): Promise<number> {
  const [row] = await db().$queryRaw<{ mb: number }[]>`SELECT (pg_database_size(current_database()) / 1048576)::int AS mb`
  return row!.mb
}

/** How many LostAck servers are using this database. More than one is normal for a moment during an update, and otherwise means that the limits in limit.ts are looser than they say. */
export async function countServers(): Promise<number> {
  const [row] = await db().$queryRaw<
    { n: number }[]
  >`SELECT count(DISTINCT application_name)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND application_name LIKE 'lostack %'`
  return row!.n
}
