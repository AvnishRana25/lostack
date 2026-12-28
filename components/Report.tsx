import { Copy } from './Copy'
import { Findings } from './Findings'
import { Footer } from './Footer'
import { Header } from './Header'
import { Manage } from './Manage'
import { Records } from './Records'
import styles from './Report.module.css'
import { Part } from './Part'
import { Requests } from './Requests'
import { Settling } from './Settling'
import { StartTest } from './StartTest'
import { Timeline } from './Timeline'
import { finalText, resultWord, slotText, zoneText } from '@/lib/describe'
import { testFile } from '@/lib/repeat'
import { CONTRACT, DELIVERY, SCENARIO, TWIN } from '@/lib/scenarios'
import { REPO } from '@/lib/links'
import type { SessionView } from '@/lib/store'

const PLATFORM = { vapi: 'Vapi’s request format', retell: 'Retell’s request format', http: 'plain web requests' } as const
const WHO = { agent: 'The agent', backend: 'The backend', platform: 'The platform’s settings', connection: 'The connection', lostack: 'LostAck' } as const
/** How sure, in words and as a number of squares. */
const SURE = { seen: ['Seen in the records.', 3], likely: ['Likely.', 2], possible: ['Possible.', 1] } as const

/** The same report for its owner, who sees everything and can manage it, and for anybody with the link. It reads and prints as a document. */
export function Report({ report, owner }: { report: SessionView; owner?: string }) {
  const { verdict, attempts, bookings, setup, intent } = report
  const twin = TWIN[setup.scenario]
  const base = process.env.APP_URL ?? 'http://localhost:3100'
  const link = `${base}/r/${report.slug}`
  return (
    <>
      <Header />
      <main id="main" className="light">
        {verdict.overall === 'settling' && <Settling />}
        <div className={`wrap ${styles.top}`}>
          <h1>
            <span className={styles[verdict.overall]}>{resultWord(verdict)}.</span> {verdict.headline}
          </h1>
          <div className={styles.beside}>
            <p className="lead">{verdict.reason}</p>
            <div className={styles.actions}>
              {report.sharing !== 'off' && <Copy text={link} label="Copy report link" className="button small" />}
              {report.sharing !== 'off' && (
                <a className="button plain small" href={`/r/${report.slug}/download?as=md`} download>
                  Download report
                </a>
              )}
              {report.sharing !== 'off' && (
                <a className="button plain small" href={`/r/${report.slug}/download?as=json`} download>
                  Download JSON
                </a>
              )}
            </div>
          </div>
        </div>
        <dl className={`wrap ${styles.summary}`}>
          <div>
            <dt>The caller wanted</dt>
            <dd>
              {slotText(intent)}, for {intent.name}
            </dd>
          </div>
          <div>
            <dt>What went wrong</dt>
            <dd>{SCENARIO[setup.scenario].name}</dd>
          </div>
          <div>
            <dt>Backend</dt>
            <dd>{CONTRACT[setup.contract].name}</dd>
          </div>
          <div>
            <dt>In the database</dt>
            <dd>{bookings.filter((b) => !b.cancelledAt).length === 1 ? 'One booking' : `${bookings.filter((b) => !b.cancelledAt).length || 'No'} bookings`}</dd>
          </div>
        </dl>

        <div className={`wrap ${styles.timeline}`}>
          <h2 className="sr">What happened</h2>
          <Timeline numbered run={report} summary={`${verdict.headline} Every event is listed below, and every request in the table further down.`} />
        </div>

        <div className="wrap">
          <Part title="What was found" note="Five separate questions. A pass on one never covers for a fail on another.">
            <Findings view={report} />
          </Part>
          {verdict.causes.length > 0 && (
            <Part title={verdict.fix ? 'What to change' : 'What may have happened'} note="Whoever is most likely to have to change something comes first.">
              {verdict.fix && <p className={styles.fix}>{verdict.fix}</p>}
              <dl className={styles.causes}>
                {verdict.causes.map(({ who, sure, why }) => (
                  <div key={who}>
                    <dt>{WHO[who]}</dt>
                    <dd>
                      <strong>
                        <span className={styles.sure} aria-hidden="true">
                          {[1, 2, 3].map((n) => (
                            <i key={n} className={n <= SURE[sure][1] ? styles.on : undefined} />
                          ))}
                        </span>
                        {SURE[sure][0]}
                      </strong>{' '}
                      {why}
                    </dd>
                  </div>
                ))}
              </dl>
            </Part>
          )}
          {report.said.words && (
            <Part title="What the agent said">
              <blockquote className={styles.words}>{report.said.words}</blockquote>
            </Part>
          )}
          <Part title="The saved bookings" note="The rows themselves. The verdict starts from these, and never from the list of requests.">
            <Records bookings={bookings} attempts={attempts} />
          </Part>
          <Part title="Every request">
            {attempts.length ? <Requests attempts={attempts} timezone={intent.timezone} /> : <p className="quiet">None arrived.</p>}
          </Part>
          <Part title="What this does and doesn’t show">
            <dl className={styles.facts}>
              <div>
                <dt>Failure</dt>
                <dd>
                  {SCENARIO[setup.scenario].does}
                  {twin ? ` ${DELIVERY[setup.delivery].does}` : ''}
                </dd>
              </div>
              <div>
                <dt>Backend</dt>
                <dd>
                  {CONTRACT[setup.contract].name}. {CONTRACT[setup.contract].does} If yours works differently, this result doesn’t carry over.
                </dd>
              </div>
              <div>
                <dt>The caller wanted</dt>
                <dd>
                  {slotText(intent)}, {zoneText(intent.timezone)}, for {intent.name}. Fixed before the test began.
                </dd>
              </div>
              <div>
                <dt>Agent</dt>
                <dd>{agentText(report)}</dd>
              </div>
              <div>
                <dt>A good agent would</dt>
                <dd>{verdict.expected}</dd>
              </div>
              <div>
                <dt>Limits</dt>
                <dd>{verdict.limits.join(' ')}</dd>
              </div>
              <div>
                <dt>Final</dt>
                <dd>
                  {finalText(report)}
                  {report.finalisedAt && ' It can’t change after that. It’s deleted 7 days after the test began.'}
                </dd>
              </div>
            </dl>
          </Part>
          <Part title="Do it again" note="From your terminal or CI, as often as you like.">
            <p>
              Save this as <code>reliability.yaml</code> in a copy of <a href={`${REPO}#test-it-in-ci`}>LostAck’s code</a>, point it at your agent, and run{' '}
              <code>pnpm lostack run reliability.yaml</code>. It exits with 0, 1 or 2 for kept, broken and can’t say.
            </p>
            <div>
              <Copy text={testFile(setup)} label="Copy the test file" />
            </div>
            <pre className={styles.code} tabIndex={0} aria-label="reliability.yaml">
              {testFile(setup)}
            </pre>
            <details className={styles.raw}>
              <summary>Raw evidence for engineers</summary>
              <pre className={styles.code} tabIndex={0} aria-label="Raw evidence as JSON">
                {JSON.stringify({ setup, intent, bookings, attempts, said: report.said, connections: report.connections, verdict }, null, 2)}
              </pre>
            </details>
          </Part>
          {owner && <Manage owner={owner} sharing={report.sharing} />}
        </div>

        <section className={`dark ${styles.next}`} data-screen-only>
          <div className="wrap">
            {twin ? (
              <>
                <div>
                  <h2>Now run its twin</h2>
                  <p className="lead">
                    Your agent will get exactly the same silence, but{' '}
                    {twin === 'saved_no_reply' ? 'this time the booking is saved' : 'this time nothing is saved'}. An agent that guesses can only pass one.
                  </p>
                </div>
                <StartTest label="Run the twin" className="button signal" setup={{ ...setup, scenario: twin }} />
              </>
            ) : (
              <>
                <h2>Run another</h2>
                <StartTest className="button signal" />
              </>
            )}
          </div>
        </section>
      </main>
      <Footer />
    </>
  )
}

function agentText({ origin, attempts, secretHeader }: SessionView): string {
  if (origin === 'sample_hasty')
    return 'Started as our sample agent that books again when it hears nothing. It’s scripted, but its requests and these records are real.'
  if (origin === 'sample_careful')
    return 'Started as our sample agent that looks before it retries. It’s scripted, but its requests and these records are real.'
  const formats = [...new Set(attempts.map((a) => a.platform))].map((platform) => PLATFORM[platform])
  if (!formats.length) return 'It sent no requests.'
  return `Connected by whoever ran the test, using ${formats.join(' and ')}. ${
    secretHeader
      ? 'Every request carried the test’s secret header.'
      : 'That is the shape of the requests, not proof of who sent them. Anyone with the address could have.'
  }`
}
