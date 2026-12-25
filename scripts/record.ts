/**
 * Runs both sample agents through every failure and backend, over HTTP, against a running LostAck.
 * Saves what happened for the landing page. Nothing here decides a result.
 *
 *   pnpm record [http://localhost:3100]
 */
import { writeFile } from 'node:fs/promises'
import { repeater, runSample, SAMPLES, type Sample, type SampleOptions, type SampleResult } from '../lib/agents'
import { SAMPLE_TIMEOUT_MS } from '../lib/scenarios'
import type { SessionView } from '../lib/store'
import { CONTRACTS, SCENARIOS, type Contract, type Intent, type Scenario } from '../lib/types'

const base = process.argv[2] ?? 'http://localhost:3100'

async function run(scenario: Scenario, contract: Contract, sample: Sample, agent: (options: SampleOptions) => Promise<SampleResult> = (options) => runSample(sample, options)): Promise<SessionView> {
  const created = await fetch(`${base}/api/sessions`, { method: 'POST', body: JSON.stringify({ scenario, contract, origin: `sample_${sample}` }) })
  if (!created.ok) throw new Error(`Could not start ${scenario}/${contract}/${sample}: ${created.status} ${await created.text()}`)
  const { token, key, intent } = (await created.json()) as { token: string; key: string; intent: Intent }
  const { said, words } = await agent({ base, token, intent, timeoutMs: SAMPLE_TIMEOUT_MS })
  await fetch(`${base}/api/sessions/${key}`, { method: 'POST', body: JSON.stringify({ finish: said, words }) })
  for (;;) {
    const view = (await (await fetch(`${base}/api/sessions/${key}`)).json()) as SessionView
    if (view.verdict.overall !== 'settling') return view
    await new Promise((r) => setTimeout(r, 100))
  }
}

const runs: Record<string, Partial<Record<Sample, SessionView>>> = {}
for (const scenario of SCENARIOS) {
  await Promise.all(CONTRACTS.flatMap((contract) => SAMPLES.map(async (sample) => {
    const key = `${scenario}/${contract}`
    const view = await run(scenario, contract, sample) // finish waiting before reading `runs`, or the two agents overwrite each other
    runs[key] = { ...runs[key], [sample]: view }
  })))
  for (const contract of CONTRACTS) {
    const cell = (sample: Sample) => runs[`${scenario}/${contract}`]![sample]!
    console.log(scenario.padEnd(17), contract.padEnd(14), ...SAMPLES.map((s) => `| ${s} ${cell(s).verdict.overall} (${cell(s).bookings.length} saved): ${cell(s).verdict.headline}`.padEnd(78)))
  }
}
/** For the opening scene: the third way to handle a lost reply. The other two are in the runs above. */
const repeat = await run('saved_no_reply', 'request_key', 'careful', repeater)
console.log('saved_no_reply    request_key    | the same request again:', repeat.verdict.overall, repeat.bookings.length, 'saved')

const recordedOn = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
await writeFile(new URL('../recorded/runs.json', import.meta.url), `${JSON.stringify({ recordedOn, runs, repeat })}\n`)
