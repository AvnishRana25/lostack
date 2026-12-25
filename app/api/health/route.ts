import { readFile } from 'node:fs/promises'
import { db } from '@/lib/db'
import { log } from '@/lib/log'
import { KEEP_DAYS } from '@/lib/store'
import { VERIFIER_VERSION } from '@/lib/verdict'
import { version } from '@/package.json'

export const dynamic = 'force-dynamic'
const PATIENCE_MS = 3_000
/** Old tests are deleted every hour, so one this far past its time means that has stopped working. */
const LATE_MS = KEEP_DAYS * 86_400_000 + 3 * 3_600_000

/** The build that is running. Next.js writes this file, and there is none in development. */
const build = readFile('.next/BUILD_ID', 'utf8').then((id) => id.trim(), () => null)

/** For the host. "Healthy" means a visitor could start a test, so it asks the database too. `pnpm lostack` reads the versions, so that it never joins runs judged by different rules. Late cleanup is reported, but isn't a reason to restart. */
export async function GET() {
  let timer: NodeJS.Timeout | undefined
  try {
    const leftOver = await Promise.race([
      db().session.findFirst({ where: { createdAt: { lt: new Date(Date.now() - LATE_MS) } }, select: { id: true } }),
      new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error('The database didn’t answer in time.')), PATIENCE_MS))),
    ])
    return Response.json({ ok: true, version, verifier: VERIFIER_VERSION, build: await build, cleanup: leftOver ? 'late' : 'on time' })
  } catch (error) {
    log.error('health.failed', error)
    return Response.json({ ok: false }, { status: 503 })
  } finally {
    clearTimeout(timer)
  }
}
