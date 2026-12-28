import styles from './Scene.module.css'

/**
 * The scene as a drawing. It's there from the first paint, and stays if 3D can't run. The same class names on the frame show and hide its
 * parts, so every step can still be followed.
 */
type Place = { x: number; y: number }
type Plan = {
  width: number
  height: number
  names: 'under' | 'beside'
  caller: Place
  agent: Place
  database: Place
  out: string
  back: string
  ask: string
  scale: number
}
const WIDE: Plan = {
  width: 1440,
  height: 400,
  names: 'under',
  caller: { x: 205, y: 165 },
  agent: { x: 690, y: 165 },
  database: { x: 1205, y: 165 },
  ask: 'M290 158Q440 80 595 158',
  out: 'M785 155Q940 10 1080 155',
  back: 'M1080 190Q940 335 785 185',
  scale: 1,
}
const TALL: Plan = {
  width: 390,
  height: 640,
  names: 'beside',
  caller: { x: 140, y: 80 },
  agent: { x: 140, y: 268 },
  database: { x: 140, y: 505 },
  ask: 'M140 122Q190 152 140 182',
  out: 'M150 355Q265 390 150 432',
  back: 'M130 432Q15 390 130 355',
  scale: 0.92,
}

const pseudo = (n: number) => {
  const v = Math.sin(n * 127.1) * 43758.5453
  return v - Math.floor(v)
}
const round = (n: number) => Math.round(n * 10) / 10

export function Poster() {
  return (
    <>
      <Drawing plan={WIDE} className={styles.wide} />
      <Drawing plan={TALL} className={styles.tall} />
    </>
  )
}

function Drawing({ plan: { width, height, names, caller, agent, database, out, back, ask, scale }, className }: { plan: Plan; className?: string }) {
  const [, x1, y1, cx, cy, x2, y2] = /M(\S+?) (\S+)Q(\S+) (\S+) (\S+) (\S+)/.exec(back)!.map(Number) as [number, number, number, number, number, number, number]
  const flock = Array.from({ length: 56 }, (_, i) => {
    const t = 0.1 + 0.52 * pseudo(i + 1) ** 0.6
    const k = 1 - t
    const spread = 26 * pseudo(i + 40) * Math.sin(Math.PI * t)
    const angle = pseudo(i + 80) * 6.28
    return {
      x: round(k * k * x1 + 2 * k * t * cx + t * t * x2 + Math.cos(angle) * spread),
      y: round(k * k * y1 + 2 * k * t * cy + t * t * y2 + Math.sin(angle) * spread),
      side: 2 + Math.floor(pseudo(i + 120) * 4),
      dx: round((pseudo(i + 160) - 0.5) * 210),
      dy: round((pseudo(i + 200) - 0.5) * 190),
    }
  })
  return (
    <svg className={className} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="xMidYMid meet" aria-hidden="true">
      <g fill="#7f837b">
        {Array.from({ length: 70 }, (_, i) => {
          const side = 1 + Math.floor(pseudo(i + 9) ** 3 * 5)
          return (
            <rect
              key={i}
              x={round(pseudo(i + 300) * width)}
              y={round(pseudo(i + 500) * height)}
              width={side}
              height={side}
              opacity={round(0.15 + pseudo(i + 700) * 0.4)}
            />
          )
        })}
      </g>
      <g fill="none" stroke="#8a8e85" strokeWidth="1.6" strokeDasharray="1.6 8" opacity="0.7">
        <path d={ask} />
        <path d={out} />
        <path d={back} />
      </g>
      <g transform={`translate(${caller.x} ${caller.y}) scale(${scale})`} fill="#f7f6f2">
        {Array.from({ length: 13 }, (_, i) => {
          const h = round(8 + Math.sin(((i + 0.5) / 13) * Math.PI) * (22 + 44 * pseudo(i + 3)))
          return <rect key={i} x={(i - 6) * 12 - 2.5} y={-h / 2} width="5" height={h} />
        })}
      </g>
      <g transform={`translate(${agent.x} ${agent.y}) scale(${scale})`} fill="none" stroke="#b9abde">
        <circle r="84" fill="#2b2d2a" stroke="none" opacity="0.75" />
        {Array.from({ length: 13 }, (_, i) => {
          const y = (i - 6) * 13
          const r = Math.sqrt(Math.max(0, 84 * 84 - y * y))
          return <path key={i} d={`M${round(-r)} ${y}Q0 ${round(y + 15)} ${round(r)} ${y}`} opacity={round(0.35 + pseudo(i) * 0.5)} strokeWidth="1.2" />
        })}
      </g>
      <g transform={`translate(${database.x} ${database.y}) scale(${scale})`}>
        {Array.from({ length: 6 }, (_, i) => {
          const y = (2.5 - i) * 25
          return (
            <g key={i}>
              {i === 1 && <Drawer className={styles.second} y={y} top="#f07768" side="#c95c4e" />}
              {i === 3 && <Drawer className={styles.first} y={y} top="#79c7a4" side="#5aa684" />}
              <path d={`M-92 ${y}L0 ${y - 34}L92 ${y}L0 ${y + 34}Z`} fill="#383b36" stroke="#6a6f66" />
              <path d={`M-92 ${y}v13L0 ${y + 47}L92 ${y + 13}V${y}L0 ${y + 34}Z`} fill="#2b2d2a" stroke="#6a6f66" />
            </g>
          )
        })}
      </g>
      <Name at={caller} dy={172} beside={names === 'beside'}>
        Caller
      </Name>
      <Name at={agent} dy={172} beside={names === 'beside'}>
        AI agent
      </Name>
      <Name at={database} dy={172} beside={names === 'beside'}>
        {names === 'beside' ? 'Database' : 'Booking database'}
      </Name>
      <g className={styles.flock} fill="#f7d84c">
        {flock.map((p, i) => (
          <rect key={i} x={p.x} y={p.y} width={p.side} height={p.side} style={{ '--dx': `${p.dx}px`, '--dy': `${p.dy}px` } as React.CSSProperties} />
        ))}
      </g>
    </svg>
  )
}
/** A layer like the others, pulled out to the left. */
function Drawer({ className, y, top, side }: { className?: string; y: number; top: string; side: string }) {
  return (
    <g className={className}>
      <path d={`M-140 ${y + 20}L-48 ${y - 14}L44 ${y + 20}L-48 ${y + 54}Z`} fill={top} />
      <path d={`M-140 ${y + 20}v11L-48 ${y + 65}L44 ${y + 31}V${y + 20}L-48 ${y + 54}Z`} fill={side} />
    </g>
  )
}
const Name = ({ at, dy, beside, children }: { at: Place; dy: number; beside: boolean; children: string }) => (
  <text className={styles.drawn} x={at.x + (beside ? 105 : 0)} y={at.y + (beside ? 4 : dy)} textAnchor={beside ? 'start' : 'middle'}>
    {children}
  </text>
)
