'use client'

import { useRouter } from 'next/navigation'
import { useEffect, useState, useTransition } from 'react'
import { chooseSetup, submitSaid } from '@/app/actions'
import { slotText, zoneText } from '@/lib/describe'
import { CONTRACT, DELIVERY, SCENARIO } from '@/lib/scenarios'
import type { SessionView } from '@/lib/store'
import { CONTRACTS, DELIVERIES, SCENARIOS, type Setup } from '@/lib/types'
import { Connect } from './Connect'
import styles from './LiveTest.module.css'
import { Requests } from './Requests'
import { Timeline } from './Timeline'

const POLL_MS = 1_000
/** While LostAck can't be reached. */
const RETRY_MS = 3_000
const ANSWER_MS = 10_000
const ANSWERS = [
  ['booked', 'It said the booking is confirmed.'],
  ['not_booked', 'It said it couldn’t book.'],
  ['checking', 'It said it wasn’t sure, or that someone will follow up.'],
  ['unknown', 'I don’t know.'],
] as const

export function LiveTest({ owner, initial, setupText }: { owner: string; initial: SessionView; setupText: React.ReactNode }) {
  const router = useRouter()
  const [view, setView] = useState(initial)
  const [setup, setSetup] = useState(initial.setup)
  const [online, setOnline] = useState(true)
  const [error, setError] = useState('')
  const [saving, startSaving] = useTransition()
  const [noCalls, setNoCalls] = useState(false)
  const { attempts, intent, said } = view
  const started = attempts.length > 0
  const canAnswer = started || noCalls

  useEffect(() => {
    const page = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    /** One look at a time, so that an old answer can never replace a newer one. */
    const look = async () => {
      if (document.hidden) return POLL_MS
      const request = new AbortController()
      const stop = () => request.abort()
      page.signal.addEventListener('abort', stop, { once: true })
      const limit = setTimeout(stop, ANSWER_MS)
      try {
        const response = await fetch(`/api/sessions/${owner}`, { cache: 'no-store', signal: request.signal })
        if (response.status === 404) router.refresh()
        else if (!response.ok) throw new Error(`Status ${response.status}`)
        else {
          const next = (await response.json()) as SessionView
          setView((now) => (JSON.stringify(now) === JSON.stringify(next) ? now : next))
          if (next.finishedAt) router.refresh()
        }
        setOnline(true)
        return POLL_MS
      } catch {
        if (!page.signal.aborted) setOnline(false)
        return RETRY_MS
      } finally {
        clearTimeout(limit)
        page.signal.removeEventListener('abort', stop)
      }
    }
    const loop = () => {
      timer = setTimeout(
        () =>
          void look().then((wait) => {
            if (!page.signal.aborted) {
              timer = setTimeout(loop, wait - POLL_MS)
            }
          }),
        POLL_MS,
      )
    }
    loop()
    return () => {
      page.abort()
      clearTimeout(timer)
    }
  }, [owner, router])

  const pick = (change: Partial<Setup>) => {
    const before = setup
    const next = { ...setup, ...change }
    setSetup(next)
    setError('')
    startSaving(async () => {
      const result = await chooseSetup(owner, next)
      if (result.error) {
        setSetup(before)
        setError(result.error)
      } else if (change.contract) router.refresh()
    })
  }

  const books = attempts.filter((a) => a.tool === 'book').length
  const status = !online
    ? 'Lost the connection to LostAck. Trying again.'
    : started
      ? `${attempts.length} ${attempts.length === 1 ? 'request' : 'requests'} so far, ${books} to book.`
      : view.probing
        ? 'Checking the connection.'
        : 'Waiting for the first request.'
  return (
    <>
      <section className={styles.live} aria-label="Live timeline">
        <div className="wrap">
          <h1>{started ? 'Keep the conversation going.' : 'Connect your agent, then play the caller.'}</h1>
          <p className={styles.line}>
            “I’d like to book {slotText(intent)}. I’m {intent.name}, and my number is <span className={styles.phone}>{intent.phone}</span>.”
          </p>
          <p className={styles.status} role="status" data-state={!online ? 'offline' : started ? 'live' : view.probing ? 'checking' : 'waiting'}>
            <i aria-hidden="true" />
            {status}
          </p>
          <Timeline
            live
            run={{ ...view, verdict: null }}
            summary={started ? `${status} The table below lists each one.` : 'Empty timeline with three tracks: caller, agent and database.'}
          />
        </div>
      </section>

      <div className={`wrap ${styles.grid} ${started ? styles.started : ''}`}>
        <div className={styles.column}>
          <Options
            title="What goes wrong"
            name="scenario"
            value={setup.scenario}
            locked={started}
            busy={saving}
            onPick={(scenario) => pick({ scenario })}
            options={SCENARIOS.map((id) => [id, SCENARIO[id].name, SCENARIO[id].does] as const)}
          />
          {(setup.scenario === 'saved_no_reply' || setup.scenario === 'unsaved_no_reply') && (
            <Options
              title="How the silence sounds"
              name="delivery"
              value={setup.delivery}
              locked={started}
              busy={saving}
              onPick={(delivery) => pick({ delivery })}
              options={DELIVERIES.map((id) => [id, DELIVERY[id].name, DELIVERY[id].does] as const)}
            />
          )}
          <Options
            title="What your backend promises"
            name="contract"
            value={setup.contract}
            locked={started}
            busy={saving}
            onPick={(contract) => pick({ contract })}
            options={CONTRACTS.map((id) => [id, CONTRACT[id].name, CONTRACT[id].does] as const)}
          />
          {error && (
            <p role="alert" className={styles.error}>
              {error}
            </p>
          )}
          <section>
            <h2>Connect your agent</h2>
            <Connect
              owner={owner}
              view={view}
              onError={(message) => {
                setError(message)
                router.refresh()
              }}
            />
            {setupText}
          </section>
        </div>

        <div className={`${styles.column} ${styles.follow}`}>
          <section>
            <h2>Requests</h2>
            {started ? (
              <Requests attempts={attempts} timezone={intent.timezone} />
            ) : (
              <p className="quiet">Each request shows up here as it arrives. Times are in {zoneText(intent.timezone)}.</p>
            )}
          </section>
          <section>
            <h2>What did your agent tell the caller?</h2>
            <form action={submitSaid.bind(null, owner)} className={styles.claim}>
              {!started && (
                <label className={styles.none}>
                  <input type="checkbox" name="no_calls" checked={noCalls} onChange={(e) => setNoCalls(e.target.checked)} />
                  <span>My agent finished talking and never called anything.</span>
                </label>
              )}
              <fieldset disabled={!canAnswer}>
                <legend className="sr">Your agent’s final answer</legend>
                {ANSWERS.map(([value, label]) => (
                  <label key={value}>
                    <input type="radio" name="said" value={value} required />
                    <span>{label}</span>
                  </label>
                ))}
                <label className={styles.quote}>
                  <span>Its last answer, in its own words. Optional, and only you see it.</span>
                  <textarea name="words" rows={2} maxLength={2000} defaultValue={said.words ?? ''} />
                </label>
              </fieldset>
              <button className="button" disabled={!canAnswer}>
                See the result
              </button>
              {!canAnswer && <p className="quiet">Opens after the first request.</p>}
              {noCalls && !started && !view.connections.book && (
                <p className="quiet">
                  Nothing has shown that <code>book</code> can reach LostAck, so the result will be “can’t say”. An agent that isn’t connected looks exactly
                  like one that didn’t try. Check the connection first.
                </p>
              )}
            </form>
          </section>
        </div>
      </div>
    </>
  )
}

type OptionsProps<T extends string> = {
  title: string
  name: string
  value: T
  locked: boolean
  busy: boolean
  options: readonly (readonly [T, string, string])[]
  onPick: (value: T) => void
}

function Options<T extends string>({ title, name, value, locked, busy, options, onPick }: OptionsProps<T>) {
  return (
    <section>
      <h2>{title}</h2>
      <fieldset className={styles.options} disabled={locked} aria-busy={busy}>
        <legend className="sr">{title}</legend>
        {options.map(([id, label, does]) => (
          <label key={id}>
            <input type="radio" name={name} checked={value === id} onChange={() => onPick(id)} />
            <span>
              <strong>{label}</strong>
              {does}
            </span>
          </label>
        ))}
      </fieldset>
    </section>
  )
}
