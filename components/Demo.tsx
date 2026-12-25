'use client'

import Link from 'next/link'
import { useState } from 'react'
import { runSample, SAMPLES, type Sample } from '@/lib/agents'
import { resultWord } from '@/lib/describe'
import { CONTRACT, SAMPLE_TIMEOUT_MS, SCENARIO } from '@/lib/scenarios'
import type { SessionView } from '@/lib/store'
import { CONTRACTS, SCENARIOS, type Contract, type Intent, type Scenario } from '@/lib/types'
import { Chart } from './Chart'
import { Choice } from './Choice'
import styles from './Demo.module.css'
import { Matrix, type Recording } from './Matrix'

const POLL_MS = 200
const AGENT: Record<Sample, { name: string; does: string }> = {
  hasty: { name: 'Hasty agent', does: 'Hears nothing, so it books again.' },
  careful: { name: 'Careful agent', does: 'Hears nothing, so it looks first.' },
}
type Runs = Partial<Record<Sample, SessionView>>

export function Demo({ recording }: { recording: Recording }) {
  const [scenario, setScenario] = useState<Scenario>('saved_no_reply')
  const [contract, setContract] = useState<Contract>('no_protection')
  const [live, setLive] = useState<{ key: string; runs: Runs; done: boolean } | null>(null)
  const [error, setError] = useState('')

  const key = `${scenario}/${contract}`
  const running = live !== null && !live.done
  const isLive = live?.key === key
  const runs: Runs = isLive ? live.runs : recording.runs[key]!

  const start = async () => {
    setError('')
    setLive({ key, runs: {}, done: false })
    const update = (sample: Sample, view: SessionView) => setLive((now) => (now?.key === key ? { ...now, runs: { ...now.runs, [sample]: view } } : now))
    try {
      await Promise.all(SAMPLES.map((sample) => runOne(sample, scenario, contract, (view) => update(sample, view))))
      setLive((now) => (now?.key === key ? { ...now, done: true } : now))
    } catch (problem) {
      setLive(null)
      setError(problem instanceof Error ? problem.message : 'The run failed. Try again.')
    }
  }

  return (
    <>
      <section className={styles.field} aria-label="Two sample agents">
        <div className={`wrap ${styles.controls}`}>
          <Choice legend="Failure" name="scenario" value={scenario} onChange={setScenario} disabled={running} options={SCENARIOS.map((id) => [id, SCENARIO[id].name] as const)} />
          <Choice legend="Backend" name="contract" value={contract} onChange={setContract} disabled={running} options={CONTRACTS.map((id) => [id, CONTRACT[id].name] as const)} />
        </div>
        <div className={`wrap ${styles.explain}`}>
          <p><strong>{SCENARIO[scenario].does}</strong> {CONTRACT[contract].does}</p>
          <button type="button" className="button small" onClick={start} disabled={running}>{running ? 'Running…' : 'Run both now'}</button>
        </div>
        {SAMPLES.map((sample) => <Run key={`${key}-${sample}-${isLive}`} sample={sample} view={runs[sample]} live={isLive} />)}
        <p className={`wrap ${styles.note}`} role="status">
          {error || (isLive
            ? running ? 'Your browser is sending real requests. They’re in its network tab.' : 'That just ran: real requests from your browser, saved in a real database.'
            : `Recorded on ${recording.recordedOn} from real requests and a real database. The agents are scripted.`)}{' '}
          Gaps in time are shortened.
        </p>
      </section>
      <Matrix recording={recording} current={key} onPick={(s, c) => { setScenario(s); setContract(c) }} />
    </>
  )
}

function Run({ sample, view, live }: { sample: Sample; view?: SessionView; live: boolean }) {
  const { name, does } = AGENT[sample]
  const overall = view?.finishedAt ? view.verdict.overall : undefined
  const result = overall && overall !== 'settling' ? view!.verdict : undefined
  return (
    <div className={styles.run}>
      <div className={`wrap ${styles.title}`}>
        <h2>{name}</h2>
        <p>{does}</p>
        <p className={styles.verdict} aria-live="polite">
          {result && <><span className={styles[result.overall]}>{resultWord(result)}.</span> {result.headline}{result.causes[0]?.who === 'backend' && ' It checked first, so this one is mostly down to the backend.'}</>}
          {result && live && <Link href={`/r/${view!.slug}`}>Full report</Link>}
        </p>
      </div>
      <div className={styles.scroll}>
        <Chart replay={!live} run={view ?? EMPTY} summary={`${name}. ${result?.headline ?? 'Running.'}`} />
      </div>
    </div>
  )
}

const EMPTY = { attempts: [], bookings: [], said: { label: null, source: null, words: null }, intent: { name: '', phone: '', date: '', time: '10:00', timezone: 'UTC' } }

/** Starts a session, lets the scripted agent loose on it, and reports each change until the last save has settled. */
async function runOne(sample: Sample, scenario: Scenario, contract: Contract, onChange: (view: SessionView) => void) {
  const created = await fetch('/api/sessions', { method: 'POST', body: JSON.stringify({ scenario, contract, origin: `sample_${sample}` }) })
  const body = (await created.json()) as { token: string; key: string; intent: Intent; error?: string }
  if (!created.ok) throw new Error(body.error ?? 'The run could not start.')
  const { token, key, intent } = body
  const look = async () => {
    const view = (await (await fetch(`/api/sessions/${key}`)).json()) as SessionView
    onChange(view)
    return view
  }
  const timer = setInterval(() => void look().catch(() => undefined), POLL_MS)
  try {
    const { said, words } = await runSample(sample, { base: location.origin, token, intent, timeoutMs: SAMPLE_TIMEOUT_MS })
    await fetch(`/api/sessions/${key}`, { method: 'POST', body: JSON.stringify({ finish: said, words }) })
    while ((await look()).verdict.overall === 'settling') await new Promise((r) => setTimeout(r, POLL_MS))
  } finally {
    clearInterval(timer)
  }
}
