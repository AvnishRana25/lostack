'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { layoutChart, STATIONS, type ChartInput, type ChartLayout, type Line } from '@/lib/chart'
import { eventsOf, type VisualEvent, type VisualRun } from '@/lib/visual'
import { Evidence } from './Evidence'
import styles from './Timeline.module.css'

type Props = {
  run: VisualRun
  /** Read out in place of the drawing. */
  summary: string
  /** Requests are numbered, to match a table on the same page. */
  numbered?: boolean
  /** Something is still happening, so there is nothing to play back yet. */
  live?: boolean
}

/** Pixels, so that rows can stack below the last track without moving the tracks. */
const WIDE_Y = [58, 156, 254] as const
const LANE = 40
const TALL_X = [14, 48, 78] as const
const STEP_MS = 850
/** A long wait is felt a little when it's played back, and never sat through. */
const MOST_WAIT_MS = 1_300
const SPEEDS = [0.5, 1, 2] as const

const between = (stops: readonly number[], s: number) => {
  const i = Math.min(Math.floor(s), stops.length - 2)
  return stops[i]! + (stops[i + 1]! - stops[i]!) * (s - i)
}
const pct = (n: number) => `${Number(n.toFixed(3))}%`

/** What happened, drawn to the recorded times: messages cross between three tracks, and each saved row is a bar. This is the view to trust; the 3D scene only illustrates. */
export function Timeline({ run, summary, numbered = false, live = false }: Props) {
  const layout = useMemo(() => layoutChart(run as ChartInput, numbered), [run, numbered])
  const events = useMemo(() => eventsOf(run), [run])
  const last = events.length - 1
  const { index, whole, playing, speed, setSpeed, toggle, go } = usePlayback(events)
  const current = events[live ? last : index]
  const until = live || whole || !current ? Infinity : layout.when[current.id]!
  const list = useRef<HTMLOListElement>(null)

  useEffect(() => {
    // Keeps the current event in view inside its own list. It never moves the page.
    const [box, item] = [list.current, list.current?.children[index] as HTMLElement | undefined]
    if (box && item && box.scrollHeight > box.clientHeight) box.scrollTo({ top: (box.children[Math.max(0, index - 3)] as HTMLElement).offsetTop })
  }, [index])

  const keys = (event: React.KeyboardEvent) => {
    const to = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: last }[event.key]
    if (to !== undefined) go(to)
    else if (event.key === ' ' && event.target === event.currentTarget) toggle()
    else return
    event.preventDefault()
  }

  return (
    <figure className={styles.timeline}>
      <div className={styles.plot} role="img" aria-label={summary}>
        <Wide layout={layout} until={until} />
        <Tall layout={layout} until={until} />
      </div>
      {!live && events.length > 0 && (
        <div className={styles.player} role="group" aria-label="Step through the timeline" tabIndex={0} onKeyDown={keys}>
          <div className={styles.controls}>
            <button type="button" onClick={() => go(0)} aria-label="Restart">
              <Icon d="M5 5v14M19 5.5v13L8.5 12z" />
            </button>
            <button type="button" onClick={() => go(index - 1)} disabled={index === 0} aria-label="Step back">
              <Icon d="M15.5 5.5v13L6 12z" />
            </button>
            <button type="button" onClick={toggle} aria-label={playing ? 'Pause' : 'Play'} className={styles.main}>
              <Icon d={playing ? 'M7.5 5v14M16.5 5v14' : 'M7 4.8v14.4L19 12z'} />
            </button>
            <button type="button" onClick={() => go(index + 1)} disabled={index === last} aria-label="Step forward">
              <Icon d="M8.5 5.5v13L18 12z" />
            </button>
            <span className={styles.count}>{whole ? `${events.length} events` : `${index + 1} of ${events.length}`}</span>
            <span className={styles.speeds} role="group" aria-label="Speed">
              {SPEEDS.map((s) => (
                <button key={s} type="button" aria-pressed={speed === s} onClick={() => setSpeed(s)}>
                  {s}×
                </button>
              ))}
            </span>
            <span className={styles.keys}>Arrow keys step through it</span>
          </div>
          <div className={styles.detail}>
            <ol ref={list} className={styles.events} aria-label="Every event, in order">
              {events.map((event, i) => (
                <li key={event.id}>
                  <button type="button" aria-current={i === index ? 'step' : undefined} onClick={() => go(i)} data-tone={toneOf(event)}>
                    <span className={styles.at}>{event.at === null ? '' : seconds(event.at)}</span>
                    <span>{event.title}</span>
                  </button>
                </li>
              ))}
            </ol>
            {current && <Evidence event={current} run={run} />}
          </div>
        </div>
      )}
      <figcaption className={styles.legend}>
        <span>
          <i className={styles.request} />
          Request
        </span>
        <span>
          <i className={styles.reply} />
          Answer
        </span>
        <span>
          <i className={styles.lost} />
          Lost answer
        </span>
        <span>
          <i className={styles.saving} />
          Transaction open
        </span>
        <span>
          <i className={styles.saved} />
          Saved row
        </span>
        <span>
          <i className={styles.extra} />A second one
        </span>
        <span className={styles.scale}>Order and overlap are exact. Long waits are drawn shorter. The real times are in the {live ? 'table' : 'list'}.</span>
      </figcaption>
    </figure>
  )
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(ms < 9_950 ? 2 : 1)} s`
const toneOf = ({ type }: VisualEvent) =>
  type === 'acknowledgement_lost' || type === 'duplicate_committed'
    ? 'lost'
    : type === 'booking_committed' || type === 'booking_recovered'
      ? 'saved'
      : type === 'timeout_observed'
        ? 'doubt'
        : undefined

/** The event worth reading first: what went wrong, or else the end. */
const telling = (events: readonly VisualEvent[]) => {
  const i = events.findIndex((e) => e.type === 'duplicate_committed')
  return i >= 0
    ? i
    : Math.max(
        events.findIndex((e) => e.type === 'acknowledgement_lost'),
        -1,
      )
}

/** Shows everything until somebody presses play or picks an event, so nothing is hidden without JavaScript. */
function usePlayback(events: readonly VisualEvent[]) {
  const last = events.length - 1
  const [at, setAt] = useState<number | null>(null)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState<number>(1)
  const first = telling(events)
  const index = Math.min(at ?? (first < 0 ? last : first), last)
  const whole = at === null || index === last
  const go = (to: number) => {
    setPlaying(false)
    setAt(Math.max(0, Math.min(last, to)))
  }
  const toggle = () => {
    if (!playing && whole) setAt(0)
    setPlaying(!playing)
  }
  useEffect(() => {
    if (!playing) return
    if (index >= last) return setPlaying(false)
    const waited = (events[index + 1]!.at ?? 0) - (events[index]!.at ?? 0)
    const timer = setTimeout(() => setAt(index + 1), (STEP_MS + Math.max(0, Math.min(MOST_WAIT_MS, waited))) / speed)
    return () => clearTimeout(timer)
  }, [playing, index, last, speed, events])
  return { index, whole, playing, speed, setSpeed, toggle, go }
}

function Icon({ d }: { d: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill={/z$/.test(d) ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth="2"
      strokeLinejoin="round"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d={d} />
    </svg>
  )
}

type DrawingProps = { layout: ChartLayout; until: number }
const later = (t: number, until: number): string => (t > until + 0.001 ? styles.later! : '')

function Wide({ layout: { length, lanes, lines, bands, ticks }, until }: DrawingProps) {
  const x = (t: number) => pct((t / length) * 100)
  const y = (s: number) => between(WIDE_Y, s)
  return (
    <div className={styles.wide} aria-hidden="true" style={{ '--units': length, height: WIDE_Y[2] + 12 + lanes * LANE + 8 } as React.CSSProperties}>
      <div className={styles.stations}>
        {STATIONS.map((name, s) => (
          <span key={name} style={{ top: y(s) }}>
            {name}
          </span>
        ))}
      </div>
      <div className={styles.canvas}>
        <svg>
          {STATIONS.map((name, s) => (
            <line key={name} className={styles.track} x1="0" x2="100%" y1={y(s)} y2={y(s)} />
          ))}
          {bands.map((b) => (
            <g
              key={b.key}
              className={`${styles.band} ${styles[b.tone]} ${b.lane > 0 && b.tone === 'saved' ? styles.extra : ''} ${later(b.from, until)}`}
              transform={`translate(0 ${b.track === 'caller' ? -40 : 12 + b.lane * LANE})`}
            >
              <rect x={x(b.from)} y={y(b.track === 'caller' ? 0 : 2)} width={x(b.to - b.from)} height="32" />
              <text x={x(b.from)} y={y(b.track === 'caller' ? 0 : 2)} dx="0.8em" dy="1.45em">
                {b.label}
              </text>
            </g>
          ))}
          {lines.map((l) => (
            <Message
              key={l.key}
              line={l}
              hidden={later(Math.max(l.from.t, 0) + 0.02, until)}
              x1={x(l.from.t)}
              y1={y(l.from.s)}
              x2={x(l.to.t)}
              y2={y(l.to.s)}
              lx={x((l.from.t + l.to.t) / 2)}
              ly={y((l.from.s + l.to.s) / 2)}
            />
          ))}
          {ticks.map((k, i) => (
            <text key={i} className={`${styles.tick} ${styles[k.tone]} ${later(k.t, until)}`} x={x(k.t)} y={y(1)} dy="-0.8em">
              {k.label}
            </text>
          ))}
        </svg>
        {until !== Infinity && <span className={styles.head} style={{ left: x(until) }} />}
      </div>
    </div>
  )
}

function Tall({ layout: { length, lanes, lines, bands, ticks }, until }: DrawingProps) {
  const lane = lanes > 3 ? Math.max(4, 66 / lanes) : 22
  const y = (t: number) => pct((t / length) * 100)
  const x = (s: number) => pct(between(TALL_X, s))
  return (
    <div className={styles.tall} aria-hidden="true" style={{ '--units': length } as React.CSSProperties}>
      <div className={styles.stations}>
        {STATIONS.map((name, s) => (
          <span key={name} style={{ left: x(s) }}>
            {name}
          </span>
        ))}
      </div>
      <div className={styles.canvas}>
        <svg>
          {STATIONS.map((name, s) => (
            <line key={name} className={styles.track} y1="0" y2="100%" x1={x(s)} x2={x(s)} />
          ))}
          {bands.map((b) => (
            <g
              key={b.key}
              className={`${styles.band} ${styles[b.tone]} ${b.lane > 0 && b.tone === 'saved' ? styles.extra : ''} ${later(b.from, until)}`}
              transform={`translate(${b.track === 'caller' ? -26 : 10 + b.lane * lane} 0)`}
            >
              <rect y={y(b.from)} x={x(b.track === 'caller' ? 0 : 2)} height={y(b.to - b.from)} width={b.track === 'caller' ? 16 : lane * 0.8} />
              {b.track === 'caller' && (
                <text x={x(0)} y={y(b.from)} dx="0" dy="1.6em">
                  {b.label}
                </text>
              )}
            </g>
          ))}
          {lines.map((l) => (
            <Message
              key={l.key}
              tall
              line={l}
              hidden={later(Math.max(l.from.t, 0) + 0.02, until)}
              x1={x(l.from.s)}
              y1={y(l.from.t)}
              x2={x(l.to.s)}
              y2={y(l.to.t)}
              lx={x((l.from.s + l.to.s) / 2)}
              ly={y((l.from.t + l.to.t) / 2)}
            />
          ))}
          {ticks.map((k, i) => (
            <text key={i} className={`${styles.tick} ${styles[k.tone]} ${later(k.t, until)}`} x={x(1)} y={y(k.t)} dx="-0.7em" dy="0.3em">
              {k.label}
            </text>
          ))}
        </svg>
        {until !== Infinity && <span className={styles.head} style={{ top: y(until) }} />}
      </div>
    </div>
  )
}

/** Where the pieces of a lost answer end up. */
const PIECES = [
  [0, 0, 7],
  [12, -9, 5],
  [-9, -14, 4],
  [17, 7, 4],
  [-3, 15, 5],
  [27, -3, 3],
  [6, -24, 3],
  [-17, 5, 3],
  [24, 19, 3],
] as const
type MessageProps = {
  line: Line
  hidden: string
  x1: string | number
  y1: string | number
  x2: string | number
  y2: string | number
  lx: string | number
  ly: string | number
  tall?: boolean
}

function Message({ line, hidden, x1, y1, x2, y2, lx, ly, tall }: MessageProps) {
  const lost = line.tone === 'lost'
  return (
    <g className={`${styles.message} ${styles[line.tone]} ${hidden}`}>
      <line x1={x1} y1={y1} x2={x2} y2={y2} pathLength={1} />
      {lost ? (
        <svg x={x2} y={y2} overflow="visible">
          {PIECES.map(([dx, dy, side]) => (
            <rect key={`${dx}${dy}`} x={dx - side / 2} y={dy - side / 2} width={side} height={side} />
          ))}
        </svg>
      ) : (
        <circle cx={x2} cy={y2} r="4" />
      )}
      {line.label && (
        <text x={lx} y={ly} {...(tall ? { dy: '-0.6em', textAnchor: 'middle' } : { dx: lost ? '2.4em' : '0.9em', dy: '0.35em' })}>
          {line.label}
        </text>
      )}
    </g>
  )
}
