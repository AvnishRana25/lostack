import { shared } from './shared'

/**
 * How LostAck itself is doing, in numbers: how fast it answers, what it refused, what broke. They go to the log every few minutes, and
 * then start again. Never anything about a test, an agent or a visitor.
 */
type Numbers = { counts: Map<string, number>; times: Map<string, number[]> }
const empty = (): Numbers => ({ counts: new Map(), times: new Map() })
const now = shared('metrics', () => ({ numbers: empty() }))

/** Plenty for a percentile. After that, new ones replace old ones at random, so the memory it takes stays the same. */
const MOST = 1_000

export function count(name: string): void {
  now.numbers.counts.set(name, (now.numbers.counts.get(name) ?? 0) + 1)
}
export function time(name: string, ms: number): void {
  count(name)
  const list = now.numbers.times.get(name) ?? []
  if (list.length < MOST) list.push(ms)
  else list[Math.floor(Math.random() * MOST)] = ms
  now.numbers.times.set(name, list)
}

/** What has been counted since the last time this was asked. Empty when nothing has happened. */
export function takeMetrics(): Record<string, number> {
  const { counts, times } = now.numbers
  now.numbers = empty()
  const slow = [...times].flatMap(([name, list]) => {
    const sorted = [...list].sort((a, b) => a - b)
    const at = (share: number) => Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))]!)
    return [
      [`${name}.p50_ms`, at(0.5)],
      [`${name}.p95_ms`, at(0.95)],
      [`${name}.max_ms`, Math.round(sorted.at(-1)!)],
    ] as const
  })
  return Object.fromEntries([...counts, ...slow].sort(([a], [b]) => a.localeCompare(b)))
}
