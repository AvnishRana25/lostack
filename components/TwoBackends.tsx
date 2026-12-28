'use client'

import Link from 'next/link'
import { useEffect } from 'react'
import { COMPARED, shownBy, storyOf, type Compared, type Shown } from '@/lib/compare'
import { resultWord } from '@/lib/describe'
import { CONTRACT } from '@/lib/scenarios'
import { RUN_RACE } from './RunDemo'
import styles from './TwoBackends.module.css'
import { useLiveRuns } from './useLiveRuns'

const JOBS = COMPARED.map((contract) => ({ name: contract, sample: 'careful' as const, scenario: 'slow_save' as const, contract }))

/** One agent, one failure, two backends. Shows the recording until somebody runs both, and then only what those runs left behind. */
export function TwoBackends({ recorded, recordedOn }: { recorded: Record<Compared, Shown>; recordedOn: string }) {
  const { live, error, start } = useLiveRuns<Compared>()
  const running = live?.state === 'running'
  useEffect(() => {
    const go = () => {
      if (!running) void start('compare', JOBS)
    }
    addEventListener(RUN_RACE, go)
    return () => removeEventListener(RUN_RACE, go)
  }, [running, start])
  const shown = (contract: Compared): Shown | null => {
    if (!live) return recorded[contract]
    const view = live.views[contract]
    return view?.finalisedAt ? shownBy(view) : null
  }
  return (
    <div className={styles.compare}>
      <div className={styles.top}>
        <p>The same careful agent, twice. Only the backend is different.</p>
        <button type="button" className="button signal" onClick={() => void start('compare', JOBS)} disabled={running}>
          {running ? 'Running both…' : live ? 'Run both again' : 'Run both live'}
        </button>
      </div>
      <dl className={styles.rows}>
        {COMPARED.map((contract) => {
          const run = shown(contract)
          return (
            <div key={contract}>
              <dt>
                {CONTRACT[contract].name}
                <span>{CONTRACT[contract].does}</span>
              </dt>
              <dd className={styles.saved} data-extra={run ? run.saved > 1 : undefined}>
                <span aria-hidden="true">
                  {Array.from({ length: run?.saved ?? 0 }, (_, i) => (
                    <i key={i} />
                  ))}
                </span>
                <strong>{run ? `${run.saved} ${run.saved === 1 ? 'booking' : 'bookings'} saved` : 'Running…'}</strong>
              </dd>
              <dd className={styles.story}>
                {run && (
                  <>
                    <b data-pass={run.verdict.overall === 'pass'}>{resultWord(run.verdict)}.</b> {storyOf(run)}{' '}
                    {live && <Link href={`/r/${run.slug}`}>Open the report</Link>}
                  </>
                )}
              </dd>
            </div>
          )
        })}
      </dl>
      {error && (
        <p role="alert" className={styles.error}>
          <strong>No result.</strong> {error} The recorded runs are shown.
        </p>
      )}
      <p role="status" className={styles.status}>
        {running
          ? 'Your browser is running both agents now. A slow save takes about five seconds.'
          : live
            ? 'That just ran, in your browser and a real Postgres database.'
            : `Recorded on ${recordedOn}. Run it to see your own.`}
      </p>
    </div>
  )
}
