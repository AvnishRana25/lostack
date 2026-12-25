/**
 * Tests an agent again and again against LostAck, and turns what happened into an exit code.
 * Runs on your machine, against a LostAck you point it at. Help: pnpm lostack
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { parseArgs } from 'node:util'
import { parse } from 'yaml'
import { driver, kindOf } from './drivers'
import { execute, latest, readResults } from './execute'
import { planText, summaryText } from './print'
import { centsFor, fingerprint, plan, readSpec, SpecError, type Spec } from './spec'
import { summarise, type Summary } from './summary'

const HELP = `Usage
  pnpm lostack run <file.yaml>       run the tests in a file, or continue where they stopped
  pnpm lostack report <file.yaml>    work out the results again from what was saved

Options
  --dry-run            show the plan and the cost. Contacts nobody
  --url <address>      where LostAck is. Default: LOSTACK_URL, or http://localhost:3100
  --out <folder>       where results go. Default: lostack-results/<name>
  --baseline <file>    a summary.json from before, to compare with
  --spend <dollars>    the most that real platforms may charge. Without it, no paid run starts
  --json               print the summary as JSON

Exit codes
  0  every case kept its rules
  1  a case broke a rule, or got worse than the baseline beyond chance
  2  it can’t be said: too few results, a technical failure, or a mistake in the file`

const OPTIONS = { 'dry-run': { type: 'boolean' }, url: { type: 'string' }, out: { type: 'string' }, baseline: { type: 'string' }, spend: { type: 'string' }, json: { type: 'boolean' } } as const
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
  say(planText(spec, runs, limitCents))
  if (options['dry-run']) {
    print('\nDry run. Nobody was contacted, and nothing was tested.')
    return 0
  }

  const folder = options.out ?? join('lostack-results', spec.name.replace(/[^\w.-]+/g, '-'))
  const results = join(folder, 'runs.jsonl')
  const baseline = options.baseline ? readBaseline(await readFile(options.baseline, 'utf8')) : undefined
  if (command === 'run') await run(spec, results, options.url ?? process.env.LOSTACK_URL ?? 'http://localhost:3100', limitCents)

  const saved = await readResults(results)
  if (!saved) throw new Stop(`There are no results in ${results} yet.`)
  if (saved.header.fingerprint !== fingerprint(spec)) throw new Stop(`${results} holds results of a different test file.`)
  const summary = summarise(spec, saved.header.fingerprint, runs, saved.records, baseline)
  await mkdir(dirname(results), { recursive: true })
  await writeFile(join(folder, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`)
  say(`\n${summaryText(summary)}\nSaved in ${folder}`)
  if (options.json) print(JSON.stringify(summary, null, 2))
  return summary.exit
}

async function run(spec: Spec, results: string, url: string, limitCents: number | null) {
  const paid = spec.agents.some((a) => kindOf(a) === 'live')
  if (paid && limitCents === null) throw new Stop('This file uses a paid platform. Add --spend with the most it may cost, in dollars, or --dry-run to see the plan.')
  const { PUBLIC_URL: publicUrl, RETELL_API_KEY: retell, VAPI_API_KEY: vapi, RETELL_URL: retellUrl, VAPI_URL: vapiUrl } = process.env
  if (paid && !publicUrl) throw new Stop('Set PUBLIC_URL to an address the platform can reach LostAck at.')
  const missing = [...new Set(spec.agents.map((a) => a.driver))].filter((d) => (d === 'retell' && !retell) || (d === 'vapi' && !vapi))
  if (missing.length) throw new Stop(`Set ${missing.map((d) => `${d.toUpperCase()}_API_KEY`).join(' and ')} first.`)
  const alive = await fetch(`${url}/api/health`).then((r) => r.ok, () => false)
  if (!alive) throw new Stop(`LostAck isn’t answering at ${url}. Start it, or pass --url.`)

  const { notRun, spentCents } = await execute(spec, results, driver(url, { publicUrl, retell, vapi, retellUrl, vapiUrl }), { limitCents: limitCents ?? 0 }, (r, done, total) =>
    say(`${String(done).padStart(4)}/${total}  ${r.measures ? r.measures.outcome : `FAILED: ${r.error}`}  ${r.id}`))
  if (notRun.length) say(`Stopped at the spending limit, after $${(spentCents / 100).toFixed(2)}. ${notRun.length} runs are left, about $${(notRun.reduce((all, r) => all + centsFor(r), 0) / 100).toFixed(2)} more. Run it again with a higher --spend to continue.`)
  const broken = latest((await readResults(results))!.records).filter((r) => r.error).length
  if (broken) say(`${broken} runs failed for technical reasons. Run the same command again to retry only those.`)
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
  else if (error instanceof Stop || (error as { code?: string }).code === 'ENOENT') say((error as Error).message)
  else say(error instanceof Error ? (error.stack ?? error.message) : String(error))
  return 2 as const
})
