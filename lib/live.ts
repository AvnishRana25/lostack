import { runSample, type Sample } from './agents'
import { SAMPLE_TIMEOUT_MS } from './scenarios'
import type { SessionView } from './store'
import type { Contract, Intent, Scenario } from './types'

/**
 * Lets one of our scripted agents take a test, from a visitor's browser. Nothing here waits without a limit, a run counts only once its report
 * is final, and whoever started it can end it at any moment.
 */
export type LiveFailure = 'busy' | 'offline' | 'unavailable' | 'gone' | 'stuck'
/** Each says what a visitor can do about it. */
const MESSAGE: Record<LiveFailure, string> = {
  busy: 'Too many runs were started from your connection. Wait a minute, then try again.',
  offline: 'LostAck couldn’t be reached. Check your connection, then try again.',
  unavailable: 'LostAck has a problem right now, so this run was stopped. Try again in a moment.',
  gone: 'This run isn’t there any more. Try again to start a new one.',
  stuck: 'This run didn’t end in time, so it has no result. Try again.',
}
export class LiveError extends Error {
  constructor(readonly kind: LiveFailure) {
    super(MESSAGE[kind])
  }
}

/** `answerMs`: for one request. `outageMs`: how long looks may go on failing. `runMs`: for all of it. The longest run, a slow save, takes about 5 s, and more from far away. */
const LIMITS = { answerMs: 10_000, outageMs: 8_000, runMs: 45_000, pollMs: 250, waitMs: 400 }
type Limits = typeof LIMITS
const TRIES = 3
/** Looks get slower while they fail, up to this many times the first wait. */
const SLOWEST = 4

type Options = { signal: AbortSignal; onChange: (view: SessionView) => void; base?: string; limits?: Limits }

export async function runLive(
  sample: Sample,
  setup: { scenario: Scenario; contract: Contract },
  { signal, onChange, base = '', limits = LIMITS }: Options,
): Promise<SessionView> {
  const run = new AbortController()
  const leave = () => run.abort(new DOMException('The run was ended.', 'AbortError'))
  if (signal.aborted) leave()
  signal.addEventListener('abort', leave, { once: true })
  const timer = setTimeout(() => run.abort(new LiveError('stuck')), limits.runMs)
  const ask = asking(base, run.signal, limits)
  let key: string | undefined
  try {
    const started = await again(
      () =>
        ask<{ token: string; key: string; intent: Intent }>('/api/sessions', {
          method: 'POST',
          body: JSON.stringify({ ...setup, origin: `sample_${sample}` }),
        }),
      run.signal,
      limits,
      ['unavailable'],
    )
    key = started.key
    const address = `/api/sessions/${key}`
    const act = async () => {
      const { said, words } = await runSample(sample, {
        base: base || location.origin,
        token: started.token,
        intent: started.intent,
        timeoutMs: SAMPLE_TIMEOUT_MS,
        signal: run.signal,
      })
      run.signal.throwIfAborted()
      // Sending the same answer twice is fine, so a lost reply here is no reason to lose the run.
      await again(() => ask(address, { method: 'POST', body: JSON.stringify({ finish: said, words }) }), run.signal, limits, ['unavailable', 'offline'])
    }
    const [final] = await Promise.all([watch(() => ask<SessionView>(address), onChange, run.signal, limits), act()])
    return final
  } catch (error) {
    // The reason it was ended, if it was, and not whatever broke because of that.
    const reason: unknown = run.signal.aborted ? run.signal.reason : error
    run.abort(reason)
    if (key) void fetch(`${base}/api/sessions/${key}`, { method: 'DELETE', keepalive: true }).catch(() => undefined) // it goes by itself after a week anyway
    throw reason
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', leave)
  }
}

/** Looks again and again, one look at a time, until the report is final. Slower while looks are failing. */
async function watch(
  look: () => Promise<SessionView>,
  onChange: (view: SessionView) => void,
  signal: AbortSignal,
  { pollMs, waitMs, outageMs }: Limits,
): Promise<SessionView> {
  let answered = performance.now()
  for (let misses = 0; ;) {
    try {
      const view = await look()
      signal.throwIfAborted()
      misses = 0
      answered = performance.now()
      onChange(view)
      if (view.finalisedAt) return view
    } catch (error) {
      if (signal.aborted || !(error instanceof LiveError) || error.kind === 'gone' || performance.now() - answered > outageMs) throw error
      misses = Math.min(misses + 1, SLOWEST)
    }
    await pause(misses ? waitMs * misses : pollMs, signal)
  }
}

async function again<T>(work: () => Promise<T>, signal: AbortSignal, { waitMs }: Limits, worth: readonly LiveFailure[]): Promise<T> {
  for (let tries = 1; ; tries++) {
    try {
      return await work()
    } catch (error) {
      if (tries >= TRIES || !(error instanceof LiveError) || !worth.includes(error.kind)) throw error
      await pause(waitMs * tries, signal)
    }
  }
}

const KIND: Record<number, LiveFailure> = { 404: 'gone', 410: 'gone', 429: 'busy' }
/** One request, with a limit that covers its answer as well. */
const asking =
  (base: string, signal: AbortSignal, { answerMs }: Limits) =>
  async <T>(path: string, init: RequestInit = {}): Promise<T> => {
    const request = new AbortController()
    const stop = () => request.abort()
    signal.throwIfAborted()
    signal.addEventListener('abort', stop, { once: true })
    let tooSlow = false
    const timer = setTimeout(() => {
      tooSlow = true
      stop()
    }, answerMs)
    try {
      const response = await fetch(base + path, { ...init, cache: 'no-store', signal: request.signal })
      if (!response.ok) throw new LiveError(KIND[response.status] ?? 'unavailable')
      return (await response.json()) as T
    } catch (error) {
      signal.throwIfAborted()
      if (error instanceof LiveError) throw error
      throw new LiveError(tooSlow || error instanceof SyntaxError ? 'unavailable' : 'offline')
    } finally {
      clearTimeout(timer)
      signal.removeEventListener('abort', stop)
    }
  }

const pause = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason as Error)
    const stop = () => {
      clearTimeout(timer)
      reject(signal.reason as Error)
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', stop)
      resolve()
    }, ms)
    signal.addEventListener('abort', stop, { once: true })
  })
