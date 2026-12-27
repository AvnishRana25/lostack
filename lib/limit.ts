import { isIPv6 } from 'node:net'
import { shared } from './shared'

/** Counts live in memory, which is right while LostAck runs as one server. Two would each allow the full amount. `/api/health` says how many there are. */
const MAX_KEYS = 10_000
const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE

/** Set only by tests, which start more sessions a minute than a person would. A public server refuses to start with it, in startup.ts. */
const off = process.env.LOSTACK_NO_LIMITS === '1'

type Windows = Map<string, { until: number; used: number }>
const countedOnce = (name: string) => shared(`limit: ${name}`, (): Windows => new Map())

/** Each limit has its own memory, so filling one up can't touch another. */
export function limiter(limit: number, windowMs: number, windows: Windows = new Map()) {
  return (key: string, now = Date.now()): boolean => {
    if (off) return true
    const current = windows.get(key)
    if (current && current.until > now) {
      windows.set(key, { ...current, used: current.used + 1 })
      return current.used < limit
    }
    windows.delete(key)
    // When full, forget the oldest. Refusing newcomers would let one person lock everybody out.
    if (windows.size >= MAX_KEYS) windows.delete(windows.keys().next().value!)
    windows.set(key, { until: now + windowMs, used: 1 })
    return true
  }
}

/**
 * The header our host fills in with the visitor's real address. Anyone can send any other header, so no other is believed.
 * Without one, everyone shares a single allowance.
 */
const ADDRESS_HEADER = process.env.CLIENT_IP_HEADER

export function callerOf(headers: Headers, groups?: number): string {
  const address = ADDRESS_HEADER && headers.get(ADDRESS_HEADER)?.trim()
  return address ? connectionOf(address, groups) : 'everyone'
}

/** One home or office gets 2^64 IPv6 addresses, so those count as one caller. */
function connectionOf(address: string, groups = 4): string {
  if (!isIPv6(address)) return address
  const v4 = /(\d+\.){3}\d+$/.exec(address)?.[0]
  if (v4) return v4
  const [head = [], tail = []] = address.split('::').map((half) => half.split(':').filter(Boolean))
  const gap = Array<string>(8 - head.length - tail.length).fill('0')
  return [...head, ...gap, ...tail].slice(0, groups).map((group) => parseInt(group, 16).toString(16)).join(':')
}

const perMinute = limiter(40, MINUTE, countedOnce('starts per minute'))
/** A test can keep about 30 KB for a week, so without these one person could fill the database. */
const perDay = limiter(150, DAY, countedOnce('starts per day'))
/** Some networks hand out 65,536 of those homes to one customer, so the whole range has a limit as well. */
const perRangeDay = limiter(400, DAY, countedOnce('starts per range and day'))
const RANGE_GROUPS = 3
/** Set by startup.ts when the database is nearly full. Tests that run go on, and old ones are deleted every hour. */
export const storage = shared('storage', () => ({ isFull: false }))
/** A week of ordinary tests still fits in a 500 MB database. */
const everyonePerDay = limiter(2_000, DAY, countedOnce('starts by everyone'))

export function mayStart(headers: Headers): boolean {
  const caller = callerOf(headers)
  return !storage.isFull && perMinute(caller) && perDay(caller) && perRangeDay(callerOf(headers, RANGE_GROUPS)) && everyonePerDay('all')
}

/** Looking at tests and reports. The demo asks ten times a second for a few seconds, so this is generous. */
const looks = limiter(1_500, MINUTE, countedOnce('looks'))
export const mayLook = (headers: Headers) => looks(callerOf(headers))

/** Addresses of tests that exist. Whoever tries others is guessing, and gets only so many tries before we stop asking the database. */
const known = shared('known tests', () => new Set<string>())
const guesses = limiter(60, MINUTE, countedOnce('guesses'))
export function isRealTest(token: string): void {
  if (known.size >= MAX_KEYS) known.delete(known.values().next().value!)
  known.add(token)
}
/** The address of a real test always gets through, so a platform that calls for all its customers is never held up by one of them. */
export const mayAsk = (token: string, headers: Headers) => known.has(token) || guesses(callerOf(headers))
export const looksLikeToken = (token: string) => /^[\w-]{20,64}$/.test(token)

/** Per test, not per address: a platform calls on behalf of all its customers from a few addresses. */
export const mayCall = limiter(60, 10_000, countedOnce('calls'))

/** Slow saves hold a database connection each, so one test may only have a few calls open. Returns null when that's too many. */
export const CALLS_AT_ONCE = 6
const open = shared('open calls', () => new Map<string, number>())
export function enter(token: string, calls: number): (() => void) | null {
  const total = (open.get(token) ?? 0) + calls
  if (total > CALLS_AT_ONCE) return null
  open.set(token, total)
  return () => {
    const left = (open.get(token) ?? 0) - calls
    if (left > 0) open.set(token, left)
    else open.delete(token)
  }
}
