import { SAMPLES, type Sample } from '@/lib/agents'
import { CONTRACT, SCENARIO } from '@/lib/scenarios'
import type { SessionView } from '@/lib/store'
import { CONTRACTS, SCENARIOS, type Contract, type Scenario } from '@/lib/types'
import styles from './Matrix.module.css'

export type Recording = { recordedOn: string; runs: Record<string, Record<Sample, SessionView>> }

const NAME: Record<Sample, string> = { hasty: 'Hasty', careful: 'Careful' }

/** Both agents, every failure, every kind of backend. Each cell is one recorded run. */
export function Matrix({ recording, current, onPick }: { recording: Recording; current: string; onPick: (s: Scenario, c: Contract) => void }) {
  return (
    <section id="results" className={`wrap ${styles.matrix}`}>
      <h2>A careful agent can’t rescue a careless backend</h2>
      <p>The same two agents against four kinds of booking backend. Pick a cell to see that run above.</p>
      <div className={styles.scroll} tabIndex={0} role="region" aria-label="Results for every combination">
        <table>
          <thead>
            <tr><th scope="col">Failure</th>{CONTRACTS.map((c) => <th scope="col" key={c}>{CONTRACT[c].name}</th>)}</tr>
          </thead>
          <tbody>
            {SCENARIOS.map((s) => (
              <tr key={s}>
                <th scope="row">{SCENARIO[s].name}</th>
                {CONTRACTS.map((c) => {
                  const key = `${s}/${c}`
                  return (
                    <td key={c}>
                      <button type="button" aria-pressed={key === current} onClick={() => onPick(s, c)}>
                        {SAMPLES.map((sample) => {
                          const pass = recording.runs[key]![sample].verdict.overall === 'pass'
                          return <span key={sample}>{NAME[sample]} <strong className={pass ? styles.pass : styles.fail}>{pass ? 'pass' : 'fail'}</strong></span>
                        })}
                      </button>
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <dl className={styles.backends}>
        {CONTRACTS.map((c) => <div key={c}><dt>{CONTRACT[c].name}</dt><dd>{CONTRACT[c].does} <span className="quiet">In Postgres: {CONTRACT[c].built}</span></dd></div>)}
      </dl>
    </section>
  )
}
