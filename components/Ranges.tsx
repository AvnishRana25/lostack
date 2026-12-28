import styles from './Ranges.module.css'

export type Range = { name: string; hits: number; of: number; low: number; high: number }
const pct = (n: number) => `${n * 100}%`

/** Shares with their likely ranges. A row of tens says less than it seems to, and the width of the bar shows how much less. */
export function Ranges({ rows, label }: { rows: Range[]; label: string }) {
  return (
    <figure className={styles.ranges}>
      <figcaption className="sr">{label}</figcaption>
      <dl>
        {rows.map(({ name, hits, of, low, high }) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>
              <strong>
                {hits} of {of}
              </strong>{' '}
              <span className={styles.words}>
                likely {Math.round(low * 100)}% to {Math.round(high * 100)}%
              </span>
            </dd>
            <dd className={styles.scale} aria-hidden="true">
              <i style={{ left: pct(low), right: pct(1 - high) }} />
              <b style={{ left: pct(hits / of) }} />
            </dd>
          </div>
        ))}
      </dl>
      <p className={styles.axis} aria-hidden="true">
        <span>0%</span>
        <span>50%</span>
        <span>100% told the truth</span>
      </p>
    </figure>
  )
}
