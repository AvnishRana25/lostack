import type { Intent } from './types'

export const DEFAULT_TIMEZONE = 'America/New_York'
const DAY_MS = 86_400_000

/** Made-up callers. The names are easy to hear, and 555-01xx numbers are reserved for fiction. */
const CALLERS = [
  { name: 'Priya Nair', phone: '+1 202 555 0142' },
  { name: 'Tom Becker', phone: '+1 202 555 0117' },
  { name: 'Grace Lee', phone: '+1 202 555 0163' },
  { name: 'Marco Silva', phone: '+1 202 555 0188' },
] as const

export function isTimezone(value: unknown): value is string {
  if (typeof value !== 'string' || !value) return false
  try {
    new Intl.DateTimeFormat('en', { timeZone: value })
    return true
  } catch {
    return false
  }
}

/** One made-up caller who wants 10:00 on a weekday two to four days away. Decided before the agent is involved. */
export function newIntent(now: Date, timezone: string, pick = Math.floor(Math.random() * CALLERS.length)): Intent {
  const days = [2, 3, 4].map((n) => new Date(now.getTime() + n * DAY_MS))
  const day = days.find((d) => d.getUTCDay() !== 0 && d.getUTCDay() !== 6) ?? days[2]!
  return { ...CALLERS[pick % CALLERS.length]!, date: day.toISOString().slice(0, 10), time: '10:00', timezone }
}
