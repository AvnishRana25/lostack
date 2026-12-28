import { readFile } from 'node:fs/promises'
import { countServers, db } from '@/lib/db'
import { log } from '@/lib/log'
import { KEEP_DAYS } from '@/lib/store'
import { COMMIT } from '@/lib/revision'
import { shared } from '@/lib/shared'
import { VERIFIER_VERSION } from '@/lib/verdict'
import { version } from '@/package.json'

export const dynamic = 'force-dynamic'
const PATIENCE_MS = 3_000
/** Old tests are deleted every hour, so one this far past its time means that has stopped working. */
const LATE_MS = KEEP_DAYS * 86_400_000 + 3 * 3_600_000

/** The build that is running. Next.js writes this file, and there is none in development. */
const build = readFile('.next/BUILD_ID', 'utf8').then(
  (id) => id.trim(),
  () => null,
)

/** For the host. "Healthy" means a visitor could start a test, so it asks the database too. `pnpm lostack` reads the versions, so that it never joins runs judged by different rules. Late cleanup and a second server are reported, but aren't reasons to restart. */
/** Anybody can ask, as often as they like, and the database is asked at most every two seconds. */
const FRESH_MS = 2_000
const last = shared('health', () => ({ at: 0, answer: null as Promise<[{ id: string } | null, number]> | null }))
function look(): Promise<[{ id: string } | null, number]> {
  if (!last.answer || Date.now() - last.at > FRESH_MS) {
    last.at = Date.now()
    last.answer = Promise.all([db().session.findFirst({ where: { createdAt: { lt: new Date(Date.now() - LATE_MS) } }, select: { id: true } }), countServers()])
    last.answer.catch(() => {
      last.answer = null
    })
  }
  return last.answer
}

export async function GET() {
  let timer: NodeJS.Timeout | undefined
  try {
    const [leftOver, servers] = await Promise.race([
      look(),
      new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error('The database didn’t answer in time.')), PATIENCE_MS))),
    ])
    return Response.json(
      { ok: true, version, verifier: VERIFIER_VERSION, build: await build, commit: COMMIT, cleanup: leftOver ? 'late' : 'on time', servers },
      { headers: { 'Cache-Control': 'no-store' } },
    )
  } catch (error) {
    log.error('health.failed', error)
    return Response.json({ ok: false }, { status: 503 })
  } finally {
    clearTimeout(timer)
  }
}
