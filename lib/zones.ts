import type { Intent } from './types'

const MINUTE = 60_000
const wallClock = (instant: number, timezone: string) => Date.parse(`${new Date(instant).toLocaleString('sv-SE', { timeZone: timezone }).replace(' ', 'T')}Z`)

/** How far a place is from UTC at a local time. Clocks change on some days, so it's asked twice: once near the time, then at it. */
export function offsetMinutes({ date, time, timezone }: Pick<Intent, 'date' | 'time' | 'timezone'>): number {
  const local = Date.parse(`${date}T${time}:00Z`)
  const near = local - (wallClock(local, timezone) - local)
  return Math.round((wallClock(near, timezone) - near) / MINUTE)
}

/** Is the saved time off by exactly the caller's distance from UTC? Then somebody converted it, or forgot to. */
export function isTimezoneGap(saved: { date: string; time: string }, intent: Intent): boolean {
  const asUtc = (d: string, t: string) => Date.parse(`${d}T${t}:00Z`)
  const gap = Math.abs(asUtc(saved.date, saved.time) - asUtc(intent.date, intent.time)) / MINUTE
  return gap > 0 && gap === Math.abs(offsetMinutes(intent))
}
