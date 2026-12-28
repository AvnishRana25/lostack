'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { VisualEvent, VisualType } from '@/lib/visual'
import { Poster } from './Poster'
import styles from './Scene.module.css'
import type { Anchor, Cue, Stage } from './stage'

export type Way = 'retry' | 'check' | 'repeat'
export type Told = { overall: string; headline: string; rows: number; backend: string }
/** Three recorded runs in which the same thing goes wrong, and the agent handles it in three ways. */
export type SceneRuns = Record<Way, { events: VisualEvent[]; told: Told }>

const WAYS: [Way, string][] = [
  ['retry', 'Retry immediately'],
  ['check', 'Check first'],
  ['repeat', 'Reuse the request ID'],
]
const CUE: Partial<Record<VisualType, Cue>> = {
  request_created: 'ask',
  booking_committed: 'commit',
  retry_started: 'retry',
  duplicate_committed: 'duplicate',
  lookup_started: 'lookup',
  lookup_completed: 'answer',
  answer_sent: 'answer',
  booking_recovered: 'recover',
  caller_told: 'tell',
}
/** Written on the scene, next to where it happens. */
const NOTE: Partial<Record<VisualType, [Anchor, string]>> = {
  booking_committed: ['database', 'Booking saved'],
  acknowledgement_lost: ['way', 'Ack lost'],
  timeout_observed: ['way', 'Ack lost'],
  retry_started: ['way', 'Retry sent'],
  lookup_completed: ['way', 'Lookup complete'],
  duplicate_committed: ['database', 'Duplicate detected'],
  booking_recovered: ['agent', 'Recovered'],
}
type Phase = 'opening' | 'travelling' | 'lost' | 'acting' | 'over'
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))
/** How long a step stays readable when there is no 3D to act it out. */
const READ_MS = 900

export function Scene({ runs, recordedOn }: { runs: SceneRuns; recordedOn: string }) {
  const frame = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const stage = useRef<Stage | null>(null)
  /** Goes up whenever somebody interrupts, so that a story already under way stops telling itself. */
  const story = useRef(0)
  const [ready, setReady] = useState(false)
  const [phase, setPhase] = useState<Phase>('opening')
  const [event, setEvent] = useState<VisualEvent | null>(null)
  const [way, setWay] = useState<Way | null>(null)

  const act = useCallback(async (cue: Cue | undefined, mine: number) => {
    if (cue && stage.current) await stage.current.play(cue)
    else await pause(matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : READ_MS)
    return story.current === mine
  }, [])

  /** The caller asks, the booking is saved, and the answer sets off. */
  const open = useCallback(async () => {
    const mine = ++story.current
    stage.current?.reset('start')
    setWay(null)
    setPhase('opening')
    const shared = runs.retry.events
    const show = async (type: VisualType, cue: Cue | undefined, pick = (e: VisualEvent) => e.type === type) => {
      const next = shared.find(pick)
      if (next) setEvent(next)
      return act(cue, mine)
    }
    if (!(await show('request_created', 'ask'))) return
    if (!(await show('request_sent', 'send', (e) => e.id === `${shared.find((s) => s.type === 'booking_committed')?.attempt}-ask`))) return
    if (!(await show('booking_committed', 'commit'))) return
    setPhase('travelling')
    await act('return', mine)
  }, [act, runs])

  useEffect(() => {
    const [box, surface] = [frame.current, canvas.current]
    if (!box || !surface) return
    let gone = false
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches
    const load = async () => {
      try {
        const { createStage } = await import('./stage')
        if (gone) return
        const made = await createStage(surface, {
          still,
          onPlace: (name, x, y) => {
            box.style.setProperty(`--${name}-x`, `${(x * 100).toFixed(2)}%`)
            box.style.setProperty(`--${name}-y`, `${(y * 100).toFixed(2)}%`)
          },
          onLost: () => {
            stage.current = null
            setReady(false)
          },
        })
        if (gone) return made.dispose()
        stage.current = made
        setReady(true)
      } catch {
        // No WebGL, or it couldn't load. The drawing underneath tells the same story.
      }
      if (!gone) void open()
    }
    // After the page can be read and used, and never on a connection that asks to save data.
    const saving = (navigator as { connection?: { saveData?: boolean } }).connection?.saveData
    const idle = 'requestIdleCallback' in window
    const wait = idle ? requestIdleCallback(() => void (saving ? open() : load()), { timeout: 2_500 }) : setTimeout(() => void load(), 600)
    const follow = (e: PointerEvent) => stage.current?.pointer((e.clientX / innerWidth - 0.5) * 2, (0.5 - e.clientY / innerHeight) * 2)
    if (!still && matchMedia('(pointer: fine)').matches) addEventListener('pointermove', follow, { passive: true })
    return () => {
      gone = true
      story.current++
      if (idle) cancelIdleCallback(wait as number)
      else clearTimeout(wait as number)
      removeEventListener('pointermove', follow)
      stage.current?.dispose()
      stage.current = null
    }
  }, [open])

  const drop = async () => {
    const mine = ++story.current
    setEvent(runs.retry.events.find((e) => e.type === 'acknowledgement_lost') ?? null)
    setPhase('lost')
    if (await act('drop', mine)) setEvent(runs.retry.events.find((e) => e.type === 'timeout_observed') ?? null)
  }

  const choose = async (chosen: Way) => {
    const mine = ++story.current
    if (phase === 'over') stage.current?.reset('lost')
    setWay(chosen)
    setPhase('acting')
    const { events } = runs[chosen]
    for (const next of events.slice(events.findIndex((e) => e.type === 'timeout_observed') + 1)) {
      if (next.type === 'evaluation_completed') continue
      setEvent(next)
      if (!(await act(CUE[next.type], mine))) return
    }
    setPhase('over')
  }

  const note = event && NOTE[event.type]
  const told = way && phase === 'over' ? runs[way].told : null
  const rows = event?.rows ?? 0
  return (
    <div ref={frame} className={`${styles.scene} ${styles[phase]}`} data-ready={ready} data-rows={rows} data-phase={phase}>
      <div className={styles.picture}>
        <Poster />
        <canvas ref={canvas} aria-hidden="true" />
        <span className={`${styles.name} ${styles.caller}`} aria-hidden="true">
          Caller
        </span>
        <span className={`${styles.name} ${styles.agent}`} aria-hidden="true">
          AI agent
        </span>
        <span className={`${styles.name} ${styles.database}`} aria-hidden="true">
          Booking database<b>{rows === 1 ? '1 row' : `${rows} rows`}</b>
        </span>
        {note && (
          <span key={note.join()} className={`${styles.note} ${styles[`at_${note[0]}`]} ${styles[event.type] ?? ''}`} aria-hidden="true">
            {note[1]}
          </span>
        )}
      </div>

      <div className={`wrap ${styles.bar}`}>
        <div className={styles.caption} role="status">
          {told ? (
            <p className={told.overall === 'pass' ? styles.good : styles.bad}>
              <strong>{told.headline}</strong> {told.rows === 1 ? 'One row is in the database.' : 'Two rows are in the database.'} {told.backend}
            </p>
          ) : phase === 'travelling' ? (
            <p>
              <strong>The booking is saved.</strong> The database is sending its reply, the acknowledgement, back to the agent. Stop it on its way.
            </p>
          ) : event ? (
            <p>
              <strong>{event.title}.</strong> {event.text}
            </p>
          ) : (
            <p>A caller asks an AI agent to book 10:00. Press play, or read on.</p>
          )}
          <p className={styles.source}>
            LostAck plays the booking backend, and then reads its own rows. Drawn from three recorded runs of scripted agents, {recordedOn}: real requests, and
            a real Postgres database.
          </p>
        </div>
        <div className={styles.controls} role="group" aria-label="What happens next">
          {phase === 'lost' || phase === 'over' ? (
            <>
              {WAYS.map(([id, label]) => (
                <button key={id} type="button" className="button plain small" aria-pressed={way === id} onClick={() => void choose(id)}>
                  {label}
                </button>
              ))}
              {phase === 'over' && (
                <button type="button" className={styles.again} onClick={() => void open()}>
                  Start over
                </button>
              )}
            </>
          ) : (
            <button type="button" className="button plain small" disabled={phase !== 'travelling'} onClick={() => void drop()}>
              <span className={styles.pixel} aria-hidden="true" />
              {phase === 'acting' ? 'Playing it out…' : phase === 'opening' ? 'Sending the booking…' : 'Drop the acknowledgement'}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
