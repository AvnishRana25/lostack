'use client'

import Link from 'next/link'
import { useCallback, useEffect, useRef, useState } from 'react'
import { runSample, SAMPLES, type Sample } from '@/lib/agents'
import { resultWord } from '@/lib/describe'
import { CONTRACT, SAMPLE_TIMEOUT_MS, SCENARIO } from '@/lib/scenarios'
import type { SessionView } from '@/lib/store'
import { CONTRACTS, SCENARIOS, type Contract, type Intent, type Scenario } from '@/lib/types'
import { Choice } from './Choice'
import styles from './Demo.module.css'
import { Matrix, type Results } from './Matrix'
import { RUN_DEMO } from './RunDemo'
import { Timeline } from './Timeline'

const POLL_MS = 200
const AGENT: Record<Sample, { name: string; does: string }> = {
  hasty: { name: 'Hasty agent', does: 'Hears nothing, so it books again.' },
  careful: { name: 'Careful agent', does: 'Hears nothing, so it looks first.' },
}
type Runs = Partial<Record<Sample, SessionView>>
type Live = { key: string; runs: Runs; state: 'running' | 'done' }
export type DemoProps = {
  recordedOn: string
  /** The runs shown first. The other thirty are fetched when somebody asks for one. */
  first: { key: string; runs: Record<Sample, SessionView> }
  results: Results
  /** What comes between the demo and the table of every result. */
  children?: React.ReactNode
}

export function Demo({ recordedOn, first, results, children }: DemoProps) {
  const [scenario, setScenario] = useState<Scenario>('saved_no_reply')
  const [contract, setContract] = useState<Contract>('no_protection')
  const [sample, setSample] = useState<Sample>('hasty')
  const [recorded, setRecorded] = useState<Record<string, Runs>>({ [first.key]: first.runs })
  const [live, setLive] = useState<Live | null>(null)
  const [error, setError] = useState('')
  const section = useRef<HTMLElement>(null)

  const key = `${scenario}/${contract}`
  const running = live?.state === 'running'
  const isLive = live?.key === key
  const runs: Runs = isLive ? live.runs : (recorded[key] ?? {})
  const view = runs[sample]

  useEffect(() => {
    if (recorded[key]) return
    let gone = false
    import('@/recorded/runs.json').then((all) => { if (!gone) setRecorded((all.default as unknown as { runs: Record<string, Runs> }).runs) }, () => { if (!gone) setError('The recorded runs could not be loaded. A live run still works.') })
    return () => { gone = true }
  }, [key, recorded])

  const start = useCallback(async () => {
    setError('')
    setLive({ key, runs: {}, state: 'running' })
    const update = (which: Sample, next: SessionView) => setLive((now) => (now?.key === key ? { ...now, runs: { ...now.runs, [which]: next } } : now))
    try {
      await Promise.all(SAMPLES.map((which) => runOne(which, scenario, contract, (next) => update(which, next))))
      setLive((now) => (now?.key === key ? { ...now, state: 'done' } : now))
    } catch (problem) {
      setLive(null)
      setError(problem instanceof TypeError ? 'LostAck couldn’t be reached. Check your connection and try again. Below is the recorded run.' : problem instanceof Error ? problem.message : 'The run failed. Try again.')
    }
  }, [key, scenario, contract])

  useEffect(() => {
    const go = () => { if (!running) void start() }
    addEventListener(RUN_DEMO, go)
    return () => removeEventListener(RUN_DEMO, go)
  }, [running, start])

  const pick = (nextScenario: Scenario, nextContract: Contract) => {
    setScenario(nextScenario)
    setContract(nextContract)
    section.current?.scrollIntoView({ block: 'start' })
  }

  const done = view?.finishedAt && view.verdict.overall !== 'settling'
  const status = error || (running && isLive ? `Your browser is sending real requests. ${done ? 'Judged.' : view?.attempts.length ? `${view.attempts.length} so far.` : 'Starting.'}`
    : isLive ? 'That just ran: real requests from your browser, saved in a real Postgres database.'
    : `Recorded on ${recordedOn}, from real requests and a real database. Press the button to run it yourself.`)
  return (
    <>
      <section ref={section} id="demo" className={`light section ${styles.demo}`} aria-labelledby="demo-title">
        <div className="wrap">
          <div className={styles.intro}>
            <h2 id="demo-title">Lose a reply yourself</h2>
            <p className="lead">Pick what goes wrong and what the backend promises. Two scripted agents then book for real, and LostAck reads the rows they left.</p>
          </div>
          <div className={styles.controls}>
            <Choice legend="What goes wrong" name="scenario" value={scenario} onChange={setScenario} disabled={running} options={SCENARIOS.map((id) => [id, SCENARIO[id].name] as const)} />
            <Choice legend="What the backend does about duplicates" name="contract" value={contract} onChange={setContract} disabled={running} options={CONTRACTS.map((id) => [id, CONTRACT[id].name] as const)} />
            <button type="button" className={`button ${styles.start}`} onClick={() => void start()} disabled={running}>{running ? 'Running…' : isLive ? 'Run it again' : 'Run live demo'}</button>
          </div>
          <p className={styles.explain}>{SCENARIO[scenario].does} {CONTRACT[contract].does}</p>

          <div className={styles.agents} role="group" aria-label="Which agent to look at">
            {SAMPLES.map((which) => {
              const verdict = runs[which]?.finishedAt && runs[which].verdict.overall !== 'settling' ? runs[which].verdict : isLive ? null : results[key]![which]
              return (
                <button key={which} type="button" aria-pressed={sample === which} onClick={() => setSample(which)}>
                  <span className={styles.agent}><strong>{AGENT[which].name}</strong> {AGENT[which].does}</span>
                  <span className={styles.verdict}>{verdict ? <><b className={verdict.overall === 'pass' ? styles.pass : styles.fail}>{resultWord(verdict)}.</b> {verdict.headline}</> : 'Running…'}</span>
                </button>
              )
            })}
          </div>
          <p className={`${styles.status} ${error ? styles.error : ''}`} role={error ? 'alert' : 'status'}><i data-state={error ? 'error' : running ? 'running' : isLive ? 'live' : 'recorded'} aria-hidden="true" /><span>{status} {isLive && done && <Link href={`/r/${view.slug}`}>Open the full report</Link>}</span></p>

          {view ? <Timeline key={`${key}-${sample}-${isLive}-${running}`} run={{ ...view, verdict: done ? view.verdict : null }} live={running && isLive && !done} summary={`${AGENT[sample].name}. ${done ? view.verdict.headline : 'Running.'} Every event is listed below.`} />
            : <div className={styles.empty}><p>{isLive ? 'Waiting for the first request.' : 'Loading the recorded run.'}</p></div>}
          {done && view.verdict.fix && <p className={styles.fix}><strong>What to change.</strong> {view.verdict.fix}</p>}
        </div>
      </section>
      {children}
      <Matrix results={results} current={key} onPick={pick} />
    </>
  )
}

/** Starts a session, lets the scripted agent loose on it, and reports each change until the last save has settled. */
async function runOne(sample: Sample, scenario: Scenario, contract: Contract, onChange: (view: SessionView) => void) {
  const created = await fetch('/api/sessions', { method: 'POST', body: JSON.stringify({ scenario, contract, origin: `sample_${sample}` }) })
  const body = (await created.json().catch(() => ({}))) as { token: string; key: string; intent: Intent; error?: string }
  if (!created.ok) throw new Error(body.error ?? 'LostAck couldn’t start the run. Wait a moment and try again.')
  const { token, key, intent } = body
  const look = async () => {
    const response = await fetch(`/api/sessions/${key}`)
    if (!response.ok) throw new Error('LostAck stopped answering during the run. Wait a moment and try again.')
    const view = (await response.json()) as SessionView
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
