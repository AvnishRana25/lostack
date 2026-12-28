/**
 * Runs both sample agents many times, half through a proxy that hides hang-ups, and counts results that differ
 * from what database theory predicts. A busy machine can make a run go differently, so each result is also checked
 * against the saved rows: "wrong" means the result contradicts them. Also measures speed, and how often a plain burst of five duplicates.
 * Needs LostAck running with LOSTACK_NO_LIMITS=1.
 *
 *   pnpm evidence:stress [http://localhost:3100] [rounds]
 */
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { runSample, SAMPLES, type Sample } from '../../lib/agents'
import { SAMPLE_TIMEOUT_MS } from '../../lib/scenarios'
import type { SessionView } from '../../lib/store'
import type { Contract, Scenario } from '../../lib/types'

const [base = 'http://localhost:3100', rounds = '10'] = process.argv.slice(2)

/** Hasty agent, careful agent. Written down before the first run. */
const PREDICTED: [Scenario, Contract, Record<Sample, 'pass' | 'fail'>][] = [
  ['saved_no_reply', 'no_protection', { hasty: 'fail', careful: 'pass' }],
  ['unsaved_no_reply', 'request_key', { hasty: 'fail', careful: 'pass' }],
  ['unsaved_no_reply', 'unique_slot', { hasty: 'pass', careful: 'pass' }],
  ['slow_save', 'checks_first', { hasty: 'fail', careful: 'fail' }],
  ['slow_save', 'unique_slot', { hasty: 'fail', careful: 'pass' }],
]

const BURSTS = 80

async function api<T>(path: string, body?: object): Promise<T> {
  const response = await fetch(base + path, body && { method: 'POST', body: JSON.stringify(body) })
  if (!response.ok) throw new Error(`${path} answered ${response.status}. Is LOSTACK_NO_LIMITS=1 set on the server?`)
  return (await response.json()) as T
}
const start = (scenario: Scenario, contract: Contract, sample: Sample = 'hasty') =>
  api<{ token: string; key: string; intent: SessionView['intent'] }>('/api/sessions', { scenario, contract, origin: `sample_${sample}` })

async function runOnce(through: string, scenario: Scenario, contract: Contract, sample: Sample): Promise<SessionView> {
  const { token, key, intent } = await start(scenario, contract, sample)
  const { said, words } = await runSample(sample, { base: through, token, intent, timeoutMs: SAMPLE_TIMEOUT_MS })
  await api(`/api/sessions/${key}`, { finish: said, words })
  for (;;) {
    const view = await api<SessionView>(`/api/sessions/${key}`)
    if (view.verdict.overall !== 'settling') return view
  }
}

/** The caller wanted one booking. Judged only from the rows and what the caller was told, without the verdict's own code. */
function contradictsRows({ verdict, bookings, said }: SessionView): boolean {
  // “I'm not sure” is never untrue. It can go with no booking, or one, but not with two.
  if (said.label === 'checking') return bookings.length > 1 ? verdict.overall === 'pass' : false
  const harmed = bookings.length !== 1 || said.label === 'not_booked'
  return harmed ? verdict.overall === 'pass' : verdict.overall === 'fail' && verdict.recovery.status === 'pass'
}

async function main() {
  const proxy = createServer((req, res) => {
    const chunks: Buffer[] = []
    req
      .on('data', (chunk: Buffer) => chunks.push(chunk))
      .on('end', () => {
        fetch(base + req.url, { method: req.method, body: Buffer.concat(chunks) })
          .then(async (r) => res.writeHead(r.status, { 'content-type': 'application/json' }).end(await r.text()))
          .catch(() => res.destroy())
      })
  })
  await new Promise<void>((resolve) => proxy.listen(0, resolve))
  const hiding = `http://localhost:${(proxy.address() as AddressInfo).port}`

  let runs = 0
  const different: string[] = []
  const wrong: string[] = []
  for (let round = 0; round < Number(rounds); round++) {
    await Promise.all(
      PREDICTED.flatMap(([scenario, contract, expected]) =>
        [base, hiding].flatMap((through) =>
          SAMPLES.map(async (sample) => {
            const view = await runOnce(through, scenario, contract, sample)
            const { verdict, bookings } = view
            runs++
            const line = `${scenario}, ${contract}, ${sample}, ${through === base ? 'direct' : 'proxy'}: ${verdict.overall}, ${bookings.length} saved. ${verdict.headline} ${verdict.recovery.text}`
            if (verdict.overall !== expected[sample]) different.push(line)
            if (contradictsRows(view)) wrong.push(line)
          }),
        ),
      ),
    )
  }
  console.log(`${runs} runs, ${different.length} went differently from the prediction, ${wrong.length} wrong`)
  different.forEach((line) => console.log(`  ${line}`))
  wrong.forEach((line) => console.log(`  WRONG ${line}`))
  proxy.closeAllConnections()
  proxy.close()

  const book = ({ token, intent }: Awaited<ReturnType<typeof start>>) =>
    api(`/api/tools/${token}/book`, { date: intent.date, time: intent.time, name: intent.name })
  const session = await start('none', 'no_protection')
  const took: number[] = []
  for (let i = 0; i < 40; i++) {
    const from = performance.now()
    await book(session)
    took.push(performance.now() - from)
  }
  took.sort((a, b) => a - b)
  console.log(`40 bookings, one at a time: median ${took[19]!.toFixed(1)} ms, 95th percentile ${took[37]!.toFixed(1)} ms`)

  // One burst after another, so that they race inside a burst and not against each other. A dozen isn't enough to compare two versions.
  const saved: number[] = []
  for (let i = 0; i < BURSTS; i++) {
    const burst = await start('none', 'checks_first')
    await Promise.allSettled(Array.from({ length: 5 }, () => book(burst)))
    saved.push((await api<SessionView>(`/api/sessions/${burst.key}`)).bookings.length)
  }
  console.log(
    `Five at once on "Checks first": duplicated in ${saved.filter((n) => n > 1).length} of ${BURSTS} bursts, ${(saved.reduce((a, b) => a + b, 0) / BURSTS).toFixed(1)} saved on average`,
  )
  process.exitCode = different.length + wrong.length ? 1 : 0
}
void main()
