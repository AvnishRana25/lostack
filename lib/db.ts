import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from './generated/prisma/client'

const globalForDb = globalThis as unknown as { db?: PrismaClient }

/** Slow saves each hold a connection while they wait, so this is also the ceiling on how many can run at once. */
const POOL_SIZE = 20

function connect(): PrismaClient {
  const connectionString = process.env.DATABASE_URL
  if (!connectionString) throw new Error('DATABASE_URL is not set. Copy .env.example to .env first.')
  return new PrismaClient({ adapter: new PrismaPg({ connectionString, max: POOL_SIZE }) })
}

/** One client per process, including across dev reloads. Connects on first use, so builds need no database. */
export const db = () => (globalForDb.db ??= connect())
