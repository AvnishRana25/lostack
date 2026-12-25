/**
 * Tests an agent again and again against LostAck, and turns what happened into an exit code.
 * Runs on your machine, against a LostAck you point it at. Help: pnpm lostack
 */
import { readFile, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { parseArgs } from 'node:util'
import { parse } from 'yaml'
import { z } from 'zod'
import { driver, kindOf } from './drivers'
import { execute, latest } from './execute'
import { JournalError, lock, newest, readJournal, RESULTS, stamp } from './journal'
import { planText, summaryText } from './print'
import { identify, type Provenance, type Target } from './provenance'
import { centsFor, fingerprint, plan, readSpec, SpecError, type Spec } from './spec'
import { summarise, type Summary } from './summary'

const HELP = `Usage
  pnpm lostack run <file.yaml>       run every test in a file, from the beginning
  pnpm lostack report <file.yaml>    show the newest saved results again. Tests nothing

Options
  --dry-run            show the plan and the cost. Contacts nobody
  --resume             with run: continue the newest results where they stopped, if nothing has changed since
  --revision <name>    which version of your agent this is, like a commit. Needed for --resume with your own program
  --url <address>      where LostAck is. Default: LOSTACK_URL, or http://localhost:3100
  --out <folder>       where results go. Default: a new folder in lostack-results/<name>
  --baseline <file>    a summary.json from before, to compare with
  --spend <dollars>    the most that real platforms may charge. Without it, no paid run starts
  --json               print the summary as JSON

Exit codes
  0  every case kept its rules
  1  a case broke a rule, or got worse than the baseline beyond chance
  2  it can’t be said: too few results, a technical failure, or a mistake in the file`

const OPTIONS = {
  'dry-run': { type: 'boolean' }, resume: { type: 'boolean' }, revision: { type: 'string' }, url: { type: 'string' }, out: { type: 'string' },
  baseline: { type: 'string' }, spend: { type: 'string' }, json: { type: 'boolean' },
} as const
const say = (text: string) => process.stderr.write(`${text}\n`)
const print = (text: string) => process.stdout.write(`${text}\n`)

class Stop extends Error {}

async function main(): Promise<0 | 1 | 2> {
  const { values: options, positionals: [command, file] } = parseArgs({ options: OPTIONS, allowPositionals: true })
  if (!command || !file || !['run', 'report'].includes(command)) {
    print(HELP)
    return 2
  }
  try {
    process.loadEnvFile()
  } catch {
    // Variables may be set directly.
  }
  const spec = readSpec(parse(await readFile(file, 'utf8')), basename(file).replace(/\.ya?ml$/, ''))
  const runs = plan(spec)
  const limitCents = spendLimit(options.spend)
  if (command === 'run') say(planText(spec, runs, limitCents))
  if (options['dry-run']) {
    print('\nDry run. Nobody was contacted, and nothing was tested.')
    return 0
  }

  const root = join('lostack-results', spec.name.replace(/[^\w.-]+/g, '-'))
  const baseline = options.baseline ? readBaseline(await readFile(options.baseline, 'utf8')) : undefined
  const startsNew = command === 'run' && !options.resume
  const folder = options.out ?? (startsNew ? join(root, stamp()) : await newest(root))
  if (!folder) throw new Stop(`There are no results in ${root} yet.`)
  const results = join(folder, RESULTS)
  if (startsNew && await readJournal(results)) throw new Stop(`${folder} already holds results, and they are never overwritten. Choose another folder, leave out --out, or add --resume to continue them.`)

  const url = options.url ?? process.env.LOSTACK_URL ?? 'http://localhost:3100'
  const invocation = command === 'run' ? await run(spec, folder, { url, limitCents, resume: Boolean(options.resume), revision: options.revision }) : null

  const journal = await readJournal(results)
  if (!journal) throw new Stop(`There are no results in ${folder} yet.`)
  if (journal.header.fingerprint !== fingerprint(spec)) throw new Stop(`${folder} holds results of a different test file.`)
  const summary = summarise(spec, runs, journal, { invocation, baseline })
  await writeFile(join(folder, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`)
  say(`\n${summaryText(summary)}\nSaved in ${folder}`)
  if (options.json) print(JSON.stringify(summary, null, 2))
  return summary.exit
}

type RunOptions = { url: string; limitCents: number | null; resume: boolean; revision?: string }

/** Returns the ID of this start, so that only what it made counts as new. */
async function run(spec: Spec, folder: string, { url, limitCents, resume, revision }: RunOptions): Promise<string> {
  const paid = spec.agents.some((a) => kindOf(a) === 'live')
  if (paid && limitCents === null) throw new Stop('This file uses a paid platform. Add --spend with the most it may cost, in dollars, or --dry-run to see the plan.')
  const { PUBLIC_URL: publicUrl, RETELL_API_KEY: retell, VAPI_API_KEY: vapi, RETELL_URL: retellUrl, VAPI_URL: vapiUrl } = process.env
  if (paid && !publicUrl) throw new Stop('Set PUBLIC_URL to an address the platform can reach LostAck at.')
  const missing = [...new Set(spec.agents.map((a) => a.driver))].filter((d) => (d === 'retell' && !retell) || (d === 'vapi' && !vapi))
  if (missing.length) throw new Stop(`Set ${missing.map((d) => `${d.toUpperCase()}_API_KEY`).join(' and ')} first.`)
  const provenance: Provenance = await identify(spec, await reach(url), { revision, platforms: { ...(retellUrl ? { retell: retellUrl } : {}), ...(vapiUrl ? { vapi: vapiUrl } : {}) } })

  const results = join(folder, RESULTS)
  const release = await lock(folder)
  // Stopping by hand has to let go of the folder too. Whatever finished is already written down.
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => process.exit(signal === 'SIGINT' ? 130 : 143))
  try {
    const { invocation, notRun, spentCents } = await execute(spec, results, driver(url, { publicUrl, retell, vapi, retellUrl, vapiUrl }), {
      provenance, resume, limitCents: limitCents ?? 0,
      onRun: (r, done, total) => say(`${String(done).padStart(4)}/${total}  ${r.measures ? r.measures.outcome : `FAILED: ${r.error}`}  ${r.id}`),
    })
    if (notRun.length) say(`Stopped at the spending limit, after $${(spentCents / 100).toFixed(2)}. ${notRun.length} runs are left, about $${(notRun.reduce((all, r) => all + centsFor(r), 0) / 100).toFixed(2)} more. To continue, add --resume and a higher --spend.`)
    const broken = latest((await readJournal(results))!.records).filter((r) => r.error).length
    if (broken) say(`${broken} runs failed for technical reasons. Add --resume to retry only those.`)
    return invocation
  } finally {
    release()
  }
}

const Health = z.object({ ok: z.literal(true), version: z.string().nullable().default(null), verifier: z.number().nullable().default(null), build: z.string().nullable().default(null) })
/** Which LostAck this is. An older one doesn't say, and that's kept as “not known”. */
async function reach(url: string): Promise<Target> {
  const answer = await fetch(`${url}/api/health`).then((r) => r.json() as Promise<unknown>, () => null).catch(() => null)
  const health = Health.safeParse(answer)
  if (!health.success) throw new Stop(`LostAck isn’t answering at ${url}. Start it, or pass --url.`)
  return { url: new URL(url).origin, version: health.data.version, verifier: health.data.verifier, build: health.data.build }
}

function spendLimit(value: string | undefined): number | null {
  if (value === undefined) return null
  const dollars = Number(value)
  if (!Number.isFinite(dollars) || dollars < 0) throw new Stop('--spend needs a number of dollars, like 5 or 2.50.')
  return dollars * 100
}
function readBaseline(text: string): Summary {
  const value = JSON.parse(text) as Summary
  if (value.type !== 'lostack-summary' || value.version !== 1) throw new Stop('The baseline isn’t a summary.json written by this command.')
  return value
}

process.exitCode = await main().catch((error: unknown) => {
  if (error instanceof SpecError) say(`The test file has a mistake.\n${error.message}`)
  else if (error instanceof Stop || error instanceof JournalError || (error as { code?: string }).code === 'ENOENT') say((error as Error).message)
  else say(error instanceof Error ? (error.stack ?? error.message) : String(error))
  return 2 as const
})
