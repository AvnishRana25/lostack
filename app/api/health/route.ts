import { db } from '@/lib/db'

export const dynamic = 'force-dynamic'
const PATIENCE_MS = 3_000

/** For the host. "Healthy" means a visitor could start a test, so it asks the database too. */
export async function GET() {
  let timer: NodeJS.Timeout | undefined
  try {
    await Promise.race([
      db().$queryRaw`SELECT 1 FROM "Session" LIMIT 1`,
      new Promise((_, reject) => (timer = setTimeout(() => reject(new Error('The database didn’t answer in time.')), PATIENCE_MS))),
    ])
    return Response.json({ ok: true })
  } catch (error) {
    console.error('Health check failed', error)
    return Response.json({ ok: false }, { status: 503 })
  } finally {
    clearTimeout(timer)
  }
}
