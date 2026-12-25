import { appendFile, mkdir, readFile, truncate, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { redact } from '../lib/redact'
import type { SessionView } from '../lib/store'
import { kindOf, type Drive } from './drivers'
import { measure, type Measures } from './measure'
import { centsFor, fingerprint, plan, type PlannedRun, type Spec } from './spec'

/** Runs the plan and writes each result down as soon as it exists, so nothing already paid for is ever lost or paid for twice. */

export type RunRecord = {
  id: string
  cell: string
  agent: string
  scenario: string
  kind: 'simulated' | 'command' | 'live'
  startedAt: string
  tookMs: number
  costCents: number
  /** Null when the run broke before there was a result. Those are counted, never dropped. */
  measures: Measures | null
  error: string | null
  /** Redacted, and enough to judge the run again. */
  evidence: Pick<SessionView, 'setup' | 'intent' | 'attempts' | 'bookings' | 'said' | 'verdict'> | null
}
export type Header = { type: 'lostack-results'; version: 1; name: string; fingerprint: string; planned: number; startedAt: string }
export type Budget = { limitCents: number }
export type Progress = { records: RunRecord[]; notRun: PlannedRun[]; spentCents: number }

/** Reads a results file. A last line cut short by a crash is ignored, and that run happens again. */
export async function readResults(path: string): Promise<{ header: Header; records: RunRecord[]; wholeBytes: number } | null> {
  const text = await readFile(path, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null
    throw error
  })
  if (text === null) return null
  const whole = text.slice(0, text.lastIndexOf('\n') + 1) // what follows the last newline was never finished
  const [first, ...rest] = whole.split('\n').filter(Boolean).map((line) => JSON.parse(line) as unknown)
  if ((first as Header | undefined)?.type !== 'lostack-results') throw new Error(`${path} isn’t a LostAck results file.`)
  return { header: first as Header, records: rest as RunRecord[], wholeBytes: Buffer.byteLength(whole) }
}

/** A run is done once it has a result. A broken one is tried again when you continue, and both tries stay in the file. */
export const latest = (records: readonly RunRecord[]) => [...new Map(records.map((r) => [r.id, r])).values()]

export async function execute(spec: Spec, path: string, drive: Drive, budget: Budget, onRun: (record: RunRecord, done: number, total: number) => void = () => {}): Promise<Progress> {
  const print = fingerprint(spec)
  const runs = plan(spec)
  const earlier = await readResults(path)
  if (earlier && earlier.header.fingerprint !== print) throw new Error(`${path} holds results of a different test file. Move it away, or choose another with --out.`)
  // Cut off a half-written line first, or the next one would be glued to it and ruin both.
  if (earlier) await truncate(path, earlier.wholeBytes)
  else {
    await mkdir(dirname(path), { recursive: true })
    const header: Header = { type: 'lostack-results', version: 1, name: spec.name, fingerprint: print, planned: runs.length, startedAt: new Date().toISOString() }
    await writeFile(path, `${JSON.stringify(header)}\n`)
  }
  const records = [...(earlier?.records ?? [])]
  const finished = new Set(records.filter((r) => r.measures).map((r) => r.id))
  const queue = runs.filter((r) => !finished.has(r.id))
  let spentCents = records.reduce((all, r) => all + r.costCents, 0)
  /** Set aside for runs in progress, whose real cost isn't known yet. */
  let reservedCents = 0
  /** What a run turned out to cost, if that's more than the file said. */
  let dearestCents = 0

  const worker = async () => {
    for (;;) {
      const next = queue[0]
      if (!next) return
      const paid = centsFor(next)
      const estimate = paid && Math.max(paid, dearestCents)
      if (paid && spentCents + reservedCents + estimate > budget.limitCents) return
      queue.shift()
      reservedCents += estimate
      const record = await runOne(next, drive)
      reservedCents -= estimate
      // A paid run that broke may still have been charged for. Without a figure, assume the estimate.
      const costCents = paid && !record.costCents ? estimate : record.costCents
      const kept = { ...record, costCents }
      spentCents += costCents
      if (paid) dearestCents = Math.max(dearestCents, costCents)
      records.push(kept)
      const done = latest(records).length
      await appendFile(path, `${JSON.stringify(kept)}\n`)
      onRun(kept, done, runs.length)
    }
  }
  await Promise.all(Array.from({ length: spec.concurrency }, worker))
  return { records: latest(records), notRun: queue, spentCents }
}

async function runOne(run: PlannedRun, drive: Drive): Promise<RunRecord> {
  const startedAt = new Date()
  const base = { id: run.id, cell: run.cell, agent: run.agent.label, scenario: run.scenario, kind: kindOf(run.agent), startedAt: startedAt.toISOString() }
  const took = () => Date.now() - startedAt.getTime()
  try {
    const { view, costCents } = await drive(run)
    const { setup, intent, attempts, bookings, said, verdict } = redact(view)
    return { ...base, tookMs: took(), costCents, measures: measure(view), error: null, evidence: { setup, intent, attempts, bookings, said, verdict } }
  } catch (error) {
    return { ...base, tookMs: took(), costCents: 0, measures: null, error: error instanceof Error ? error.message : String(error), evidence: null }
  }
}
