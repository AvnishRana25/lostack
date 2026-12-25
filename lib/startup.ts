import { warmUp } from './db'
import { log } from './log'
import { tidy } from './store'

const HOUR_MS = 3_600_000
type Settings = Partial<Record<'DATABASE_URL' | 'APP_URL', string>>

/** APP_URL goes into the setup text people paste into their agents. A wrong one fails later, and quietly. */
export function checkSettings({ DATABASE_URL, APP_URL }: Settings): string[] {
  const problems: string[] = []
  if (!DATABASE_URL) problems.push('DATABASE_URL is not set.')
  const url = APP_URL && URL.canParse(APP_URL) ? new URL(APP_URL) : null
  if (!url) problems.push('APP_URL must be the full public address, such as https://lostack.example.')
  else if (url.protocol !== 'https:' && url.hostname !== 'localhost') problems.push('APP_URL must start with https.')
  return problems
}

export function startUp() {
  const problems = checkSettings({ DATABASE_URL: process.env.DATABASE_URL, APP_URL: process.env.APP_URL })
  if (problems.length > 0) {
    console.error(`LostAck can’t start.\n${problems.join('\n')}`)
    process.exit(1)
  }
  if (!process.env.CLIENT_IP_HEADER) console.warn('CLIENT_IP_HEADER is not set, so all visitors share one rate limit. Fine on your own machine.')
  warmUp().catch((error: unknown) => log.error('database.unreachable', error))
  const tidyUp = () => void tidy().then(({ count }) => log.info('tidy.done', { deleted: count }), (error: unknown) => log.error('tidy.failed', error))
  tidyUp()
  setInterval(tidyUp, HOUR_MS).unref()
}
