import { SAMPLES, type Sample } from '@/lib/agents'
import { CONTRACT, SCENARIO } from '@/lib/scenarios'
import { CONTRACTS, SCENARIOS, type Contract, type Scenario } from '@/lib/types'
import type { Overall, OutcomeCode } from '@/lib/verdict'
import styles from './Matrix.module.css'

export type Results = Record<string, Record<Sample, { overall: Overall; outcome: OutcomeCode; headline: string }>>
const NAME: Record<Sample, string> = { hasty: 'Hasty', careful: 'Careful' }

/** Both agents, every failure, every kind of backend. Each cell is one recorded run of each agent. */
export function Matrix({ results, current, onPick }: { results: Results; current: string; onPick: (s: Scenario, c: Contract) => void }) {
  return (
    <section id="results" className="light section" aria-labelledby="results-title">
      <div className={`wrap ${styles.matrix}`}>
        <div className={styles.intro}>
          <h2 id="results-title">A careful agent can’t always rescue a careless backend</h2>
          <p className="lead">The same two agents, every failure, every backend. Pick a cell to open that run in the demo.</p>
        </div>
        <p className={styles.sideways}>Slide the table sideways for all four backends.</p>
        <div className={styles.scroll} tabIndex={0} role="region" aria-label="Results for every combination">
          <table>
            <thead>
              <tr>
                <td />
                {CONTRACTS.map((c) => (
                  <th scope="col" key={c}>
                    {CONTRACT[c].name}
                  </th>
                ))}
              </tr>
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
                            const pass = results[key]![sample].overall === 'pass'
                            return (
                              <span key={sample} className={pass ? styles.pass : styles.fail}>
                                <i aria-hidden="true" />
                                {NAME[sample]} <b>{pass ? 'passes' : 'fails'}</b>
                              </span>
                            )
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
        <p className="quiet">
          The hasty agent sends no request ID, so a backend that recognises them can’t help it. The careful one gives every booking an ID, and keeps it when it
          tries again.
        </p>
        <dl className={styles.backends}>
          {CONTRACTS.map((c) => (
            <div key={c}>
              <dt>{CONTRACT[c].name}</dt>
              <dd>
                {CONTRACT[c].does} <span className="quiet">In Postgres: {CONTRACT[c].built}</span>
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  )
}
