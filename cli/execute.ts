import { redact } from '../lib/redact'
import type { SessionView } from '../lib/store'
import { kindOf, kindOfFailure, type Drive, type FailureKind } from './drivers'
import { append, createJournal, JournalError, readJournal, setAsideFragment, spentCents, stamp, type Invocation, type Journal } from './journal'
import { measure, type Measures } from './measure'
import { differences, type Provenance } from './provenance'
import { centsFor, fingerprint, plan, type PlannedRun, type Spec } from './spec'

/** Runs the plan and writes each result down as soon as it exists. A new start always tests everything again. Only `resume` uses earlier runs, and only if nothing has changed. */

export type RunRecord = {
  id: string
  cell: string
  agent: string
  scenario: string
  kind: 'simulated' | 'command' | 'live'
  /** Which start of the command made it. Missing in results from before version 2. */
  invocation?: string
  startedAt: string
  tookMs: number
  costCents: number
  /** Null when the run broke before there was a result. Those are counted, never dropped. */
  measures: Measures | null
  error: string | null
  /** Whose fault that was. Missing in results from before version 0.4. */
  failure?: FailureKind
  /** Redacted, and enough to judge the run again. */
  evidence: Pick<SessionView, 'setup' | 'intent' | 'attempts' | 'bookings' | 'said' | 'verdict'> | null
}
export type Options = {
  provenance: Provenance
  limitCents: number
  resume?: boolean
  interrupted?: AbortSignal
  onRun?: (record: RunRecord, done: number, total: number) => void
}
export type Progress = { invocation: string; notRun: PlannedRun[]; spentCents: number }

/** Longer than it takes to stop a program, children included. */
const STOPPING_MS = 1_000

/** A run is done once it has a result. A broken one is tried again when you continue, and both tries stay in the file. */
export const latest = (records: readonly RunRecord[]) => [...new Map(records.map((r) => [r.id, r])).values()]

/** What was there to continue, or a reason why it can't be. */
async function openEarlier(path: string, provenance: Provenance): Promise<Journal> {
  const earlier = await readJournal(path)
  if (!earlier) throw new JournalError(`There is nothing to continue in ${path}.`)
  const start = 'To test it as it is now, run the same command without --resume.'
  if (!earlier.header.provenance) throw new JournalError(`These results don’t say what made them, so they can’t be continued. ${start}`)
  if (earlier.unreadable.length)
    throw new JournalError(
      `${path} is damaged at line ${earlier.unreadable.join(', ')}. What those runs showed or cost isn’t known, so it can’t be continued. ${start}`,
    )
  const changed = differences(earlier.header.provenance, provenance)
  if (changed.length)
    throw new JournalError(
      `These results can’t be continued, because the old runs and the new ones wouldn’t be about the same thing:\n${changed.map((c) => `  - ${c}`).join('\n')}\n${start}`,
    )
  return earlier
}

export async function execute(
  spec: Spec,
  path: string,
  drive: Drive,
  { provenance, limitCents, resume = false, interrupted, onRun = () => {} }: Options,
): Promise<Progress> {
  const runs = plan(spec)
  const earlier = resume ? await openEarlier(path, provenance) : null
  const finished = new Set(earlier?.records.filter((r) => r.measures).map((r) => r.id))
  const queue = runs.filter((r) => !finished.has(r.id))
  if (earlier && !queue.length)
    throw new JournalError(
      `Nothing is left to run. Every result in ${path} is from ${earlier.header.startedAt} or later. To see them, use “report”. To test again, leave out --resume.`,
    )
  if (earlier) await setAsideFragment(path, earlier)
  else await createJournal(path, { name: spec.name, fingerprint: fingerprint(spec), planned: runs.length, provenance })
  const invocation: Invocation = { type: 'invocation', id: stamp(), startedAt: new Date().toISOString() }
  await append(path, invocation)

  const records = [...(earlier?.records ?? [])]
  let spent = earlier ? spentCents(earlier) : 0
  /** Set aside for runs in progress, whose real cost isn't known yet. */
  let reserved = 0
  /** The most that a paid run has cost, if that's more than the file said. Earlier runs count too. */
  let dearest = Math.max(0, ...records.filter((r) => r.kind === 'live').map((r) => r.costCents))

  const work = async (goOn: () => boolean) => {
    while (goOn() && !interrupted?.aborted) {
      const next = queue[0]
      if (!next) return
      const paid = centsFor(next)
      const estimate = paid && Math.max(paid, dearest)
      if (paid && spent + reserved + estimate > limitCents) return
      queue.shift()
      reserved += estimate
      if (paid) await append(path, { type: 'started', run: next.id, at: new Date().toISOString(), estimateCents: estimate })
      const record = await runOne(next, drive, invocation.id, interrupted)
      reserved -= estimate
      // Cut off by hand: it showed nothing and broke nothing, so nothing is written down, and continuing runs it again.
      if (!record) {
        queue.unshift(next)
        return
      }
      // A paid run that broke may still have been charged for. Without a figure, assume the estimate.
      const costCents = paid && !record.costCents ? estimate : record.costCents
      const kept = { ...record, costCents }
      spent += costCents
      if (paid) dearest = Math.max(dearest, costCents)
      records.push(kept)
      const done = latest(records).length
      await append(path, kept)
      onRun(kept, done, runs.length)
    }
  }
  // The price in the file is somebody's guess. One paid run shows the real one, before several start at once.
  await work(() => !dearest && queue.some(centsFor))
  await Promise.all(Array.from({ length: spec.concurrency }, () => work(() => true)))
  return { invocation: invocation.id, notRun: queue, spentCents: spent }
}

/** Null if somebody stopped it before there was a result. A paid conversation is always let finish, because it costs the same either way. */
async function runOne(run: PlannedRun, drive: Drive, invocation: string, interrupted?: AbortSignal): Promise<RunRecord | null> {
  const startedAt = new Date()
  const base = {
    id: run.id,
    cell: run.cell,
    agent: run.agent.label,
    scenario: run.scenario,
    kind: kindOf(run.agent),
    invocation,
    startedAt: startedAt.toISOString(),
  }
  const took = () => Date.now() - startedAt.getTime()
  const isPaid = centsFor(run) > 0
  try {
    const driven = drive(run, interrupted)
    const { view, costCents } = await (isPaid ? driven : unlessStopped(driven, interrupted))
    const { setup, intent, attempts, bookings, said, verdict } = redact(view)
    return { ...base, tookMs: took(), costCents, measures: measure(view), error: null, evidence: { setup, intent, attempts, bookings, said, verdict } }
  } catch (error) {
    if (interrupted?.aborted && !isPaid) return null
    return {
      ...base,
      tookMs: took(),
      costCents: 0,
      measures: null,
      error: error instanceof Error ? error.message : String(error),
      failure: kindOfFailure(error),
      evidence: null,
    }
  }
}

/** A program of the developer's own ends within moments of being stopped, so that is waited for. Anything else is only us waiting. */
async function unlessStopped<T>(work: Promise<T>, interrupted?: AbortSignal): Promise<T> {
  if (!interrupted) return work
  let onAbort: () => void = () => undefined
  const stopped = new Promise<never>((_, reject) => {
    onAbort = () => setTimeout(() => reject(new Error('Stopped.')), STOPPING_MS)
    if (interrupted.aborted)
      onAbort() // while the run was being started
    else interrupted.addEventListener('abort', onAbort, { once: true })
  })
  try {
    return await Promise.race([work, stopped])
  } finally {
    interrupted.removeEventListener('abort', onAbort)
  }
}
