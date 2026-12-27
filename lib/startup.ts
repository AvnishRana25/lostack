import { countServers, databaseSize, warmUp } from './db'
import { storage } from './limit'
import { log } from './log'
import { takeMetrics } from './metrics'
import { COMMIT } from './revision'
import { tidy } from './store'
import { VERIFIER_VERSION } from './verdict'
import { version } from '../package.json'

const HOUR_MS = 3_600_000
const METRICS_MS = 5 * 60_000
/** The smallest disk a host gives us is 500 MB. Above this no new test starts, so that the ones running can still be written down. */
const FULL_MB = 400
type Settings = Partial<Record<'DATABASE_URL' | 'APP_URL' | 'LOSTACK_NO_LIMITS', string>>

/** APP_URL goes into the setup text people paste into their agents. A wrong one fails later, and quietly. */
export function checkSettings({ DATABASE_URL, APP_URL, LOSTACK_NO_LIMITS }: Settings): string[] {
  const problems: string[] = []
  if (!DATABASE_URL) problems.push('DATABASE_URL is not set.')
  const url = APP_URL && URL.canParse(APP_URL) ? new URL(APP_URL) : null
  if (!url) problems.push('APP_URL must be the full public address, such as https://lostack.example.')
  else if (url.protocol !== 'https:' && url.hostname !== 'localhost') problems.push('APP_URL must start with https.')
  if (LOSTACK_NO_LIMITS && url?.hostname !== 'localhost') problems.push('LOSTACK_NO_LIMITS is only for tests on your own machine. On a public server, anybody could fill the database. Remove it.')
  return problems
}

export function startUp() {
  const problems = checkSettings({ DATABASE_URL: process.env.DATABASE_URL, APP_URL: process.env.APP_URL, LOSTACK_NO_LIMITS: process.env.LOSTACK_NO_LIMITS })
  if (problems.length > 0) {
    console.error(`LostAck can’t start.\n${problems.join('\n')}`)
    process.exit(1)
  }
  if (!process.env.CLIENT_IP_HEADER) console.warn('CLIENT_IP_HEADER is not set, so all visitors share one rate limit. Fine on your own machine.')
  log.info('started', { version, verifier: VERIFIER_VERSION, commit: COMMIT, node: process.versions.node })
  warmUp().then(() => log.info('database.ready'), (error: unknown) => log.error('database.unreachable', error))
  const tidyUp = () => void tidy().then(({ count }) => log.info('tidy.done', { deleted: count }), (error: unknown) => log.error('tidy.failed', error))
  tidyUp()
  setInterval(tidyUp, HOUR_MS).unref()
  void lookAround()
  setInterval(() => void lookAround(), METRICS_MS).unref()
  setInterval(report, METRICS_MS).unref()
}

/** What the limits take for granted: one server, and room on the disk. */
export async function lookAround(): Promise<void> {
  try {
    const [servers, mb] = await Promise.all([countServers(), databaseSize()])
    if (servers > 1) log.warn('servers.several', { servers })
    if (mb >= FULL_MB !== storage.isFull) log.warn(mb >= FULL_MB ? 'storage.full' : 'storage.free_again', { mb })
    storage.isFull = mb >= FULL_MB
  } catch (error) {
    log.error('look_around.failed', error)
  }
}

/** Nothing is written while nothing happens. */
function report() {
  const numbers = takeMetrics()
  if (Object.keys(numbers).length) log.info('metrics', { minutes: METRICS_MS / 60_000, ...numbers, memory_mb: Math.round(process.memoryUsage().rss / 1_048_576) })
}
