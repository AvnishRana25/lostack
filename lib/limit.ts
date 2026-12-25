/** ponytail: counts in memory, so limits are per process. Move to Postgres if this ever runs on more than one. */
const windows = new Map<string, { until: number; used: number }>()
const MAX_KEYS = 10_000

/** Set only by the browser tests, which start more sessions a minute than a person would. */
const off = process.env.LOSTACK_NO_LIMITS === '1'

export function allow(key: string, limit: number, windowMs: number, now = Date.now()): boolean {
  if (off) return true
  const current = windows.get(key)
  if (current && current.until > now) {
    current.used += 1
    return current.used <= limit
  }
  if (windows.size >= MAX_KEYS) for (const [k, w] of windows) if (w.until <= now) windows.delete(k)
  if (windows.size >= MAX_KEYS) return false
  windows.set(key, { until: now + windowMs, used: 1 })
  return true
}

/** Trusts the proxy in front of the app. Without one, everyone shares the "direct" allowance. */
export const callerOf = (headers: Headers) => headers.get('x-forwarded-for')?.split(',').at(-1)?.trim() ?? 'direct'
