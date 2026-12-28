import { randomBytes } from 'node:crypto'
import { unlinkSync } from 'node:fs'
import { appendFile, mkdir, readdir, readFile, stat, truncate, writeFile } from 'node:fs/promises'
import { hostname } from 'node:os'
import { dirname, join } from 'node:path'
import type { RunRecord } from './execute'
import type { Provenance } from './provenance'

/**
 * The file a set of runs is written to, one line at a time, as each thing happens. Lines are only ever added.
 * Paid runs are written down before they start too, so that one that was cut off still counts as money spent.
 */
export const RESULTS = 'runs.jsonl'

export type Header = { type: 'lostack-results'; version: 1 | 2; name: string; fingerprint: string; planned: number; startedAt: string; provenance?: Provenance }
/** One start of the command. Runs carry its ID, so it's always known which were made just now. */
export type Invocation = { type: 'invocation'; id: string; startedAt: string }
type Started = { type: 'started'; run: string; at: string; estimateCents: number }
export type Journal = {
  header: Header
  records: RunRecord[]
  invocations: Invocation[]
  /** Paid runs that started and never finished, at what they were expected to cost. */
  abandoned: { run: string; estimateCents: number }[]
  /** Line numbers that can't be read. */
  unreadable: number[]
  /** A last line without its end, cut off by a crash. */
  fragment: string
  wholeBytes: number
}

export class JournalError extends Error {}

export async function readJournal(path: string): Promise<Journal | null> {
  const text = await readFile(path, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null
    throw error
  })
  if (text === null) return null
  const end = text.lastIndexOf('\n') + 1 // what follows the last newline was never finished
  const lines = text
    .slice(0, end)
    .split('\n')
    .slice(0, -1)
    .map((line, i) => ({ number: i + 1, value: parsed(line) }))
  const header = lines[0]?.value as Header | null | undefined
  if (header?.type !== 'lostack-results') throw new JournalError(`${path} isn’t a LostAck results file, or its first line is damaged.`)
  const rest = lines.slice(1)
  const ofType = <T extends { type: string }>(type: T['type']) => rest.flatMap(({ value }) => ((value as T | null)?.type === type ? [value as T] : []))
  const records = rest.flatMap(({ value }) => (isRecord(value) ? [value] : []))
  const starts = ofType<Started>('started')
  const known = (value: unknown) => isRecord(value) || ['invocation', 'started'].includes((value as { type?: string } | null)?.type ?? '')
  return {
    header,
    records,
    invocations: ofType<Invocation>('invocation'),
    abandoned: unfinished(starts, records),
    unreadable: rest.filter(({ value }) => !known(value)).map((line) => line.number),
    fragment: text.slice(end),
    wholeBytes: Buffer.byteLength(text.slice(0, end)),
  }
}

function parsed(line: string): unknown {
  try {
    return JSON.parse(line) as unknown
  } catch {
    return null // counted as unreadable by whoever asked
  }
}
const isRecord = (value: unknown): value is RunRecord => {
  const r = value as Partial<RunRecord> | null
  return (
    typeof r?.id === 'string' &&
    typeof r.cell === 'string' &&
    typeof r.costCents === 'number' &&
    'measures' in r &&
    (r.measures !== null || typeof r.error === 'string')
  )
}
/** The same run may be started more than once, so they're matched by number. */
function unfinished(starts: readonly Started[], records: readonly RunRecord[]): Journal['abandoned'] {
  return [...Map.groupBy(starts, (s) => s.run)].flatMap(([run, list]) =>
    list.slice(records.filter((r) => r.id === run).length).map(({ estimateCents }) => ({ run, estimateCents })),
  )
}

export const spentCents = ({ records, abandoned }: Pick<Journal, 'records' | 'abandoned'>) =>
  records.reduce((all, r) => all + r.costCents, 0) + abandoned.reduce((all, r) => all + r.estimateCents, 0)

/** Starts a new file. It fails if there is one already, however that came about. */
export async function createJournal(path: string, header: Omit<Header, 'type' | 'version' | 'startedAt'>): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const first: Header = { type: 'lostack-results', version: 2, startedAt: new Date().toISOString(), ...header }
  await writeFile(path, `${JSON.stringify(first)}\n`, { flag: 'wx' }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'EEXIST') throw new JournalError(`${path} already holds results, and they are never overwritten.`)
    throw error
  })
}
export const append = (path: string, line: Invocation | Started | RunRecord) => appendFile(path, `${JSON.stringify(line)}\n`)

/** Moves a half-written last line into a file of its own, or the next line would be glued to it and ruin both. */
export async function setAsideFragment(path: string, { fragment, wholeBytes }: Journal): Promise<void> {
  if (!fragment) return
  await writeFile(`${path}.cut-off-${stamp()}`, fragment, { flag: 'wx' })
  await truncate(path, wholeBytes)
}

/** Sorts by time, and is never the same twice. */
export const stamp = (now = new Date()) => `${now.toISOString().replace(/[:.]/g, '-')}-${randomBytes(3).toString('hex')}`

/** The newest set of results for a test file. Results from before each start had its own folder are in `root` itself. */
export async function newest(root: string): Promise<string | null> {
  const names = await readdir(root).catch(() => [] as string[])
  const holds = async (folder: string) => (await stat(join(folder, RESULTS)).catch(() => null))?.isFile()
  for (const name of names
    .filter((n) => /^\d{4}-\d\d-\d\dT/.test(n))
    .sort()
    .reverse())
    if (await holds(join(root, name))) return join(root, name)
  return (await holds(root)) ? root : null
}

/**
 * Only one command at a time may add to a set of results, or both could pay for the same run.
 * Taking over the lock of a program that died isn't atomic. It would take two people continuing the same crashed run in the same millisecond.
 */
export async function lock(folder: string): Promise<() => void> {
  await mkdir(folder, { recursive: true })
  const path = join(folder, 'running.lock')
  const take = () => writeFile(path, JSON.stringify({ pid: process.pid, host: hostname(), since: new Date().toISOString() }), { flag: 'wx' })
  try {
    await take()
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    const holder = parsed(await readFile(path, 'utf8').catch(() => '')) as { pid: number; host: string; since: string } | null
    if (!holder || holder.host !== hostname() || isRunning(holder.pid)) {
      throw new JournalError(
        `Another command has been adding to ${folder}${holder ? ` since ${holder.since}, as process ${holder.pid} on ${holder.host}` : ''}. Wait for it. If you’re sure it has stopped, delete ${path}.`,
      )
    }
    unlinkSync(path)
    await take()
  }
  const release = () => {
    process.off('exit', release)
    try {
      unlinkSync(path)
    } catch {
      // Somebody deleted it by hand, as the message above suggests.
    }
  }
  process.once('exit', release)
  return release
}
function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0) // sends nothing, only asks
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}
