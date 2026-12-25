import { layoutChart, STATIONS, type ChartInput, type ChartLayout, type Line } from '@/lib/chart'
import styles from './Chart.module.css'

type Props = {
  run: ChartInput
  /** Read out in place of the drawing. */
  summary: string
  /** Draw the lines one after another. Off for live tests, where they arrive one at a time anyway. */
  replay?: boolean
  /** Number the requests, to match a table beside it. */
  numbered?: boolean
}

/** Pixels, so bars can stack below the last track without moving the tracks. */
const WIDE_Y = [44, 116, 188] as const
const LANE = 30
const TALL_X = [15, 50, 80] as const
/** Finds the spot between two tracks for a position such as 1.45. */
const between = (stops: readonly number[], s: number) => {
  const i = Math.min(Math.floor(s), stops.length - 2)
  return stops[i]! + (stops[i + 1]! - stops[i]!) * (s - i)
}
const middle = ({ from, to }: Line, axis: 't' | 's') => (from[axis] + to[axis]) / 2
const pct = (n: number) => `${Number(n.toFixed(3))}%`

/** A graphic timetable: each message is a line crossing time between tracks. */
export function Chart({ run, summary, replay = false, numbered = false }: Props) {
  const layout = layoutChart(run, numbered)
  return (
    <figure className={`${styles.chart} ${replay ? styles.replay : ''}`} role="img" aria-label={summary}>
      <Wide layout={layout} />
      <Tall layout={layout} />
    </figure>
  )
}

function Wide({ layout: { length, lanes, lines, bands, ticks } }: { layout: ChartLayout }) {
  const x = (t: number) => pct((t / length) * 100)
  const y = (s: number) => between(WIDE_Y, s)
  const height = WIDE_Y[2] + 6 + lanes * LANE + 6
  return (
    <div className={styles.wide} aria-hidden="true" style={{ '--units': length, height } as React.CSSProperties}>
      {STATIONS.map((name, s) => <span key={name} className={styles.station} style={{ top: y(s) }}>{name}</span>)}
      <svg className={styles.plot}>
        {STATIONS.map((name, s) => <line key={name} className={styles.track} x1="0" x2="100%" y1={y(s)} y2={y(s)} />)}
        {bands.map((b) => (
          <g key={b.key} className={`${styles.band} ${styles[b.tone]}`} transform={`translate(0 ${b.track === 'caller' ? -32 : 6 + b.lane * LANE})`}>
            <rect x={x(b.from)} y={y(b.track === 'caller' ? 0 : 2)} width={x(b.to - b.from)} height="26" />
            <text x={x(b.from)} y={y(b.track === 'caller' ? 0 : 2)} dx="0.7em" dy="1.2em">{b.label}</text>
          </g>
        ))}
        {lines.map((l, i) => (
          <Segment key={l.key} line={l} order={i} x1={x(l.from.t)} y1={y(l.from.s)} x2={x(l.to.t)} y2={y(l.to.s)} lx={x(middle(l, 't'))} ly={y(middle(l, 's'))} />
        ))}
        {ticks.map((k, i) => (
          <text key={i} className={`${styles.tick} ${styles[k.tone]}`} x={x(k.t)} y={y(1)} dy={k.tone === 'gave_up' ? '-0.6em' : '-0.6em'}>{k.label}</text>
        ))}
      </svg>
    </div>
  )
}

function Tall({ layout: { length, lanes, lines, bands, ticks } }: { layout: ChartLayout }) {
  const laneStep = lanes > 3 ? Math.max(3, 58 / lanes) : 18
  const y = (t: number) => pct((t / length) * 100)
  const x = (s: number) => pct(between(TALL_X, s))
  return (
    <div className={styles.tall} aria-hidden="true" style={{ '--units': length } as React.CSSProperties}>
      <div className={styles.columns}>
        {STATIONS.map((name, s) => <span key={name} style={{ left: x(s) }}>{name}</span>)}
      </div>
      <svg className={styles.plot}>
        {STATIONS.map((name, s) => <line key={name} className={styles.track} y1="0" y2="100%" x1={x(s)} x2={x(s)} />)}
        {bands.map((b) => (
          <g key={b.key} className={`${styles.band} ${styles[b.tone]}`} transform={`translate(${b.track === 'caller' ? -22 : 8 + b.lane * laneStep} 0)`}>
            <rect y={y(b.from)} x={x(b.track === 'caller' ? 0 : 2)} height={y(b.to - b.from)} width={b.track === 'caller' ? 14 : laneStep * 0.78} />
          </g>
        ))}
        {lines.map((l, i) => (
          <Segment key={l.key} line={l} order={i} x1={x(l.from.s)} y1={y(l.from.t)} x2={x(l.to.s)} y2={y(l.to.t)} lx={x(middle(l, 's'))} ly={y(middle(l, 't'))} tall />
        ))}
        {ticks.map((k, i) => <text key={i} className={`${styles.tick} ${styles[k.tone]}`} x={x(1)} y={y(k.t)} dx="-0.6em" dy="0.3em">{k.label}</text>)}
      </svg>
    </div>
  )
}

type Spot = string | number
type SegmentProps = { line: Line; order: number; x1: Spot; y1: Spot; x2: Spot; y2: Spot; lx: Spot; ly: Spot; tall?: boolean }

function Segment({ line, order, x1, y1, x2, y2, lx, ly, tall }: SegmentProps) {
  const offset = tall ? { dy: '-0.5em', textAnchor: 'middle' as const } : { dx: '0.75em', dy: '0.3em' }
  return (
    <g className={`${styles.segment} ${styles[line.tone]}`} style={{ '--order': order } as React.CSSProperties}>
      <line x1={x1} y1={y1} x2={x2} y2={y2} pathLength={1} />
      <circle cx={x2} cy={y2} r={line.tone === 'lost' ? 6.5 : 3.5} />
      {line.label && <text x={lx} y={ly} {...offset}>{line.label}</text>}
    </g>
  )
}
