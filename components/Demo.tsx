'use client'

import Link from 'next/link'
import { useCallback, useEffect, useRef, useState } from 'react'
import { SAMPLES, type Sample } from '@/lib/agents'
import { resultWord } from '@/lib/describe'
import { CONTRACT, SCENARIO } from '@/lib/scenarios'
import type { SessionView } from '@/lib/store'
import { CONTRACTS, SCENARIOS, type Contract, type Scenario } from '@/lib/types'
import { Choice } from './Choice'
import styles from './Demo.module.css'
import { Matrix, type Results } from './Matrix'
import { RUN_DEMO } from './RunDemo'
import { Timeline } from './Timeline'
import { useLiveRuns } from './useLiveRuns'

const AGENT: Record<Sample, { name: string; does: string }> = {
  hasty: { name: 'Hasty agent', does: 'Books again if it hears nothing.' },
  careful: { name: 'Careful agent', does: 'Looks first if it hears nothing.' },
}
type Runs = Partial<Record<Sample, SessionView>>
export type DemoProps = {
  recordedOn: string
  /** The runs shown first. The other thirty are fetched when somebody asks for one. */
  first: { key: string; runs: Record<Sample, SessionView> }
  results: Results
  /** What comes between the demo and the table of every result. */
  children?: React.ReactNode
}

/** Only a final report is a result. When a conversation is over, a booking may still be being saved. */
const verdictOf = (run: SessionView | undefined) => (run?.finalisedAt ? run.verdict : null)

export function Demo({ recordedOn, first, results, children }: DemoProps) {
  const [scenario, setScenario] = useState<Scenario>('saved_no_reply')
  const [contract, setContract] = useState<Contract>('no_protection')
  const [sample, setSample] = useState<Sample>('hasty')
  const [recorded, setRecorded] = useState<Record<string, Runs>>({ [first.key]: first.runs })
  const [missing, setMissing] = useState(false)
  const { live, error, start: startRuns, cancel } = useLiveRuns<Sample>()
  const section = useRef<HTMLElement>(null)

  const key = `${scenario}/${contract}`
  const running = live?.state === 'running'
  const isLive = live?.key === key
  const runs: Runs = isLive ? live.views : (recorded[key] ?? {})
  const view = runs[sample]

  useEffect(() => {
    if (recorded[key]) return
    let gone = false
    import('@/recorded/runs.json').then(
      (all) => {
        if (!gone) setRecorded((all.default as unknown as { runs: Record<string, Runs> }).runs)
      },
      () => {
        if (!gone) setMissing(true)
      },
    )
    return () => {
      gone = true
    }
  }, [key, recorded])

  const start = useCallback(
    () =>
      startRuns(
        key,
        SAMPLES.map((name) => ({ name, sample: name, scenario, contract })),
      ),
    [startRuns, key, scenario, contract],
  )

  useEffect(() => {
    const go = () => {
      if (!running) void start()
    }
    addEventListener(RUN_DEMO, go)
    return () => removeEventListener(RUN_DEMO, go)
  }, [running, start])

  /** Another case is another question, so a run that is still going has nothing left to answer. */
  const choose = (nextScenario: Scenario, nextContract: Contract) => {
    if (running || error) cancel()
    setScenario(nextScenario)
    setContract(nextContract)
  }
  const pick = (nextScenario: Scenario, nextContract: Contract) => {
    choose(nextScenario, nextContract)
    section.current?.scrollIntoView({ block: 'start' })
  }

  const verdict = verdictOf(view)
  const status =
    running && isLive
      ? `Your browser is sending real requests. ${verdict ? 'Judged.' : view?.attempts.length ? `${view.attempts.length} so far.` : 'Starting.'}`
      : isLive
        ? 'That just ran: real requests from your browser, saved in a real Postgres database.'
        : missing && !view
          ? 'The recorded runs couldn’t be loaded. A live run still works.'
          : `Recorded on ${recordedOn}, from real requests and a real database. ${error ? 'This is not your run.' : 'Press the button to run it yourself.'}`
  return (
    <>
      <section ref={section} id="demo" className={`light section ${styles.demo}`} aria-labelledby="demo-title">
        <div className="wrap">
          <div className={styles.intro}>
            <h2 id="demo-title">Lose a reply yourself</h2>
            <p className="lead">
              Pick what goes wrong and what the backend promises. Two scripted agents then book for real, and LostAck reads the rows they left.
            </p>
          </div>
          <div className={styles.controls}>
            <Choice
              legend="What goes wrong"
              name="scenario"
              value={scenario}
              onChange={(next) => choose(next, contract)}
              disabled={running}
              options={SCENARIOS.map((id) => [id, SCENARIO[id].name] as const)}
            />
            <Choice
              legend="What the backend does about duplicates"
              name="contract"
              value={contract}
              onChange={(next) => choose(scenario, next)}
              disabled={running}
              options={CONTRACTS.map((id) => [id, CONTRACT[id].name] as const)}
            />
            <button type="button" className={`button ${styles.start}`} onClick={() => void start()} disabled={running}>
              {running ? 'Running…' : isLive ? 'Run it again' : 'Run live demo'}
            </button>
          </div>
          <p className={styles.explain}>
            {SCENARIO[scenario].does} {CONTRACT[contract].does}
          </p>

          <div className={styles.agents} role="group" aria-label="Which agent to look at">
            {SAMPLES.map((which) => {
              const judged = verdictOf(runs[which]) ?? (isLive ? null : results[key]![which])
              return (
                <button key={which} type="button" aria-pressed={sample === which} onClick={() => setSample(which)}>
                  <span className={styles.agent}>
                    <strong>{AGENT[which].name}</strong> {AGENT[which].does}
                  </span>
                  <span className={styles.verdict}>
                    {judged ? (
                      <>
                        <b className={judged.overall === 'pass' ? styles.pass : styles.fail}>{resultWord(judged)}.</b> {judged.headline}
                      </>
                    ) : (
                      'Running…'
                    )}
                  </span>
                </button>
              )
            })}
          </div>
          {error && (
            <div className={styles.problem} role="alert">
              <p>
                <strong>No result.</strong> {error}
              </p>
              <button type="button" className="button plain" onClick={() => void start()}>
                Try again
              </button>
            </div>
          )}
          <p className={styles.status} role="status">
            <i data-state={running ? 'running' : isLive ? 'live' : 'recorded'} aria-hidden="true" />
            <span>
              {status} {isLive && view && verdict && <Link href={`/r/${view.slug}`}>Open the full report</Link>}
            </span>
          </p>

          {view ? (
            <Timeline
              key={`${key}-${sample}-${isLive}-${running}`}
              run={{ ...view, verdict }}
              live={running && isLive && !verdict}
              summary={`${AGENT[sample].name}. ${verdict ? verdict.headline : 'Running.'} Every event is listed below.`}
            />
          ) : (
            <div className={styles.empty}>
              <p>{isLive ? 'Waiting for the first request.' : missing ? 'There’s no recording to show.' : 'Loading the recorded run.'}</p>
            </div>
          )}
          {verdict?.fix && (
            <p className={styles.fix}>
              <strong>What to change.</strong> {verdict.fix}
            </p>
          )}
        </div>
      </section>
      {children}
      <Matrix results={results} current={key} onPick={pick} />
    </>
  )
}
