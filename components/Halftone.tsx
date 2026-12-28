import { useId } from 'react'

const TILE = 14
/** Side of each square, row by row. It never quite reaches the full tile, so the last row meets the next section as a grid. */
const ROWS = [2, 3.4, 5, 6.8, 8.8, 11, 13] as const

/** Where one ground turns into another: the next section's colour arrives as pixels, the way a signal does. Decoration only. */
export function Halftone({ from, to, flip = false }: { from: string; to: string; flip?: boolean }) {
  const id = useId()
  const height = ROWS.length * TILE
  return (
    <svg aria-hidden="true" width="100%" height={height} style={{ display: 'block', background: from, transform: flip ? 'scaleY(-1)' : undefined }}>
      <defs>
        {ROWS.map((side, row) => (
          <pattern key={side} id={`${id}${row}`} width={TILE} height={TILE} y={row * TILE} x={row % 2 ? TILE / 2 : 0} patternUnits="userSpaceOnUse">
            <rect x={(TILE - side) / 2} y={(TILE - side) / 2} width={side} height={side} fill={to} />
          </pattern>
        ))}
      </defs>
      {ROWS.map((side, row) => (
        <rect key={side} y={row * TILE} width="100%" height={TILE} fill={`url(#${id}${row})`} />
      ))}
    </svg>
  )
}
