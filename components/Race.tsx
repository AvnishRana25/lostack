'use client'

import { useState } from 'react'
import { Choice } from './Choice'
import styles from './Race.module.css'

/** Milliseconds since the first booking was sent, straight from the recording. */
export type RaceRun = {
  name: string
  /** What stopped the second row, or didn't. */
  ends: string
  rows: number
  gaveUp: number
  first: { from: number; to: number }
  lookup: { from: number; to: number; found: number }
  second: { from: number; to: number; saved: boolean } | null
}
export type Backend = 'checks_first' | 'unique_slot' | 'request_key'

const s = (ms: number) => `${(ms / 1000).toFixed(2)} s`

/** Two transactions at true scale. The point is the gap: a lookup can't see a row that hasn't been committed. */
export function Race({ runs }: { runs: Record<Backend, RaceRun> }) {
  const [backend, setBackend] = useState<Backend>('checks_first')
  const [step, setStep] = useState(4)
  const run = runs[backend]
  const { first, lookup, second, gaveUp } = run
  const end = Math.max(first.to, second?.to ?? 0, lookup.to) * 1.06
  const pct = (ms: number) => `${(ms / end) * 100}%`
  const steps = [
    { title: 'The first booking is being saved', text: `Its transaction opens at 0 s and is still open. Nobody else can see the row.` },
    { title: 'The agent stops waiting', text: `After ${s(gaveUp)} it has heard nothing. It doesn’t know that the save is still running.` },
    {
      title: 'It does the right thing, and looks',
      text: `At ${s(lookup.from)} it searches for the booking. The answer is true, and useless: ${lookup.found === 0 ? 'nothing is there yet' : `${lookup.found} found`}.`,
    },
    {
      title: 'So it books again',
      text: second
        ? `At ${s(second.from)}, while the first transaction is still open.${second.to - second.from > 300 ? ` Postgres makes it wait, until ${s(second.to)}.` : ' Its own check for a clash finds nothing either.'}`
        : '',
    },
    { title: run.rows > 1 ? 'Two bookings, and nobody lied' : 'One booking', text: `The first commits at ${s(first.to)}. ${run.ends}` },
  ]
  const shown = (at: number) => (step >= at ? undefined : styles.later)
  return (
    <div className={styles.race}>
      <div className={styles.controls}>
        <Choice
          legend="Same agent, same timing, on a backend with"
          name="race"
          value={backend}
          onChange={(next) => {
            setBackend(next)
            setStep(4)
          }}
          options={[
            ['checks_first', runs.checks_first.name],
            ['unique_slot', runs.unique_slot.name],
            ['request_key', runs.request_key.name],
          ]}
        />
      </div>
      <div className={styles.chart} role="img" aria-label={`${steps[4]!.title}. ${steps.map((x) => x.text).join(' ')}`}>
        <span className={styles.label}>First booking</span>
        <div className={styles.lane}>
          <span className={`${styles.open}`} style={{ left: 0, width: pct(first.to) }}>
            transaction open
          </span>
          <span className={`${styles.commit} ${shown(4) ?? ''}`} style={{ left: pct(first.to) }}>
            saved
          </span>
        </div>
        <span className={styles.label}>Agent looks</span>
        <div className={styles.lane}>
          <span className={`${styles.look} ${shown(2) ?? ''}`} style={{ left: pct(lookup.from) }}>
            finds nothing
          </span>
        </div>
        <span className={styles.label}>Second booking</span>
        <div className={styles.lane}>
          {second && (
            <>
              <span
                className={`${styles.open} ${styles.again} ${shown(3) ?? ''}`}
                style={{ left: pct(second.from), width: `max(${pct(second.to - second.from)}, 3px)` }}
              >
                {second.to - second.from > 300 ? 'waits' : ''}
              </span>
              <span className={`${second.saved ? styles.double : styles.refused} ${shown(second.saved ? 3 : 4) ?? ''}`} style={{ left: pct(second.to) }}>
                {second.saved ? 'saved too' : 'not saved'}
              </span>
            </>
          )}
        </div>
        <span className={`${styles.gave} ${shown(1) ?? ''}`} style={{ left: `calc(var(--label) + (100% - var(--label)) * ${gaveUp / end})` }}>
          <i>gave up, {s(gaveUp)}</i>
        </span>
      </div>
      <ol className={styles.steps}>
        {steps.map(({ title, text }, i) => (
          <li key={title}>
            <button type="button" aria-current={i === step ? 'step' : undefined} onClick={() => setStep(i)}>
              <strong>{title}</strong>
              <span>{text}</span>
            </button>
          </li>
        ))}
      </ol>
    </div>
  )
}
