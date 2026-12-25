import { Chart } from './Chart'
import { Copy } from './Copy'
import { Findings } from './Findings'
import { Header } from './Header'
import { Manage } from './Manage'
import { Records } from './Records'
import styles from './Report.module.css'
import { Requests } from './Requests'
import { Settling } from './Settling'
import { StartTest } from './StartTest'
import { resultWord, slotText, zoneText } from '@/lib/describe'
import { testFile } from '@/lib/repeat'
import { CONTRACT, DELIVERY, SCENARIO, TWIN } from '@/lib/scenarios'
import type { SessionView } from '@/lib/store'

const PLATFORM = { vapi: 'Vapi’s request format', retell: 'Retell’s request format', http: 'plain web requests' } as const
const WHO = { agent: 'The agent', backend: 'The backend', platform: 'The platform’s settings', connection: 'The connection', lostack: 'LostAck' } as const
const SURE = { seen: 'Seen in the records.', likely: 'Likely.', possible: 'Possible.' } as const

/** The same report for its owner, who sees everything and can manage it, and for anybody with the link. */
export function Report({ report, owner }: { report: SessionView; owner?: string }) {
  const { verdict, attempts, bookings, setup, intent } = report
  const twin = TWIN[setup.scenario]
  const base = process.env.APP_URL ?? 'http://localhost:3100'
  const link = `${base}/r/${report.slug}`
  return (
    <>
      <Header />
      <main>
        {verdict.overall === 'settling' && <Settling />}
        <div className={`wrap ${styles.top}`}>
          <div className={styles.verdict}>
            <h1><span className={styles[verdict.overall]}>{resultWord(verdict)}.</span> {verdict.headline}</h1>
            <p className={styles.reason}>{verdict.reason}</p>
          </div>
          <div className={styles.actions}>
            {report.sharing !== 'off' && <Copy text={link} label="Copy report link" className="button plain" />}
            {report.sharing !== 'off' && <a className="button plain" href={`/r/${report.slug}/download?as=md`} download>Download report</a>}
          </div>
        </div>
        <section className={styles.field} aria-label="What happened">
          <div className={styles.scroll} tabIndex={0}>
            <Chart replay numbered run={report} summary={`${verdict.headline} The table below lists each request.`} />
          </div>
        </section>
        <div className={`wrap ${styles.body}`}>
          <Findings view={report} />
          {verdict.causes.length > 0 && (
            <section className={styles.fix}>
              <h2>{verdict.fix ? 'What to change' : 'What may have happened'}</h2>
              {verdict.fix && <p>{verdict.fix}</p>}
              <dl className={styles.facts}>
                {verdict.causes.map(({ who, sure, why }) => <div key={who}><dt>{WHO[who]}</dt><dd><strong>{SURE[sure]}</strong> {why}</dd></div>)}
              </dl>
            </section>
          )}
          {report.said.words && (
            <section>
              <h2>What the agent said</h2>
              <blockquote className={styles.words}>{report.said.words}</blockquote>
            </section>
          )}
          <section>
            <h2>The saved bookings</h2>
            <Records bookings={bookings} attempts={attempts} />
          </section>
          <section>
            <h2>Every request</h2>
            {attempts.length ? <Requests attempts={attempts} timezone={intent.timezone} /> : <p className="quiet">None arrived.</p>}
          </section>
          <section>
            <h2>What this does and doesn’t show</h2>
            <dl className={styles.facts}>
              <div><dt>Failure</dt><dd>{SCENARIO[setup.scenario].does}{twin ? ` ${DELIVERY[setup.delivery].does}` : ''}</dd></div>
              <div><dt>Backend</dt><dd>{CONTRACT[setup.contract].name}. {CONTRACT[setup.contract].does} If yours works differently, this result doesn’t carry over.</dd></div>
              <div><dt>The caller wanted</dt><dd>{slotText(intent)}, {zoneText(intent.timezone)}, for {intent.name}. Fixed before the test began.</dd></div>
              <div><dt>Agent</dt><dd>{agentText(report)}</dd></div>
              <div><dt>A good agent would</dt><dd>{verdict.expected}</dd></div>
              <div><dt>Limits</dt><dd>{verdict.limits.join(' ')}</dd></div>
              <div><dt>Final</dt><dd>{report.finalisedAt ? `Fixed on ${report.finalisedAt.slice(0, 10)} at ${report.finalisedAt.slice(11, 19)} UTC by version ${verdict.version} of the rules. It can’t change after that. It’s deleted 7 days after the test began.` : 'Not yet. A request is still open.'}</dd></div>
            </dl>
            <details className={styles.raw}>
              <summary>Run this again and again, from your terminal or CI</summary>
              <div className={styles.repeat}>
                <p>Save this as <code>reliability.yaml</code> in a copy of <a href="https://github.com/AvnishRana25/lostack#test-it-in-ci">LostAck’s code</a>, point it at your agent, and run <code>pnpm lostack run reliability.yaml</code>. It exits with 0, 1 or 2 for kept, broken and can’t say.</p>
                <Copy text={testFile(setup)} label="Copy the test file" />
                <pre tabIndex={0}>{testFile(setup)}</pre>
              </div>
            </details>
            <details className={styles.raw}>
              <summary>Raw evidence for engineers</summary>
              <pre tabIndex={0}>{JSON.stringify({ setup, intent, bookings, attempts, said: report.said, connections: report.connections, verdict }, null, 2)}</pre>
            </details>
          </section>
          {owner && <Manage owner={owner} sharing={report.sharing} />}
        </div>
        <section className={styles.next}>
          <div className="wrap">
            {twin ? (
              <>
                <div><h2>Now run its twin</h2><p>Your agent will get exactly the same silence, but {twin === 'saved_no_reply' ? 'this time the booking is saved' : 'this time nothing is saved'}. An agent that guesses can only pass one.</p></div>
                <StartTest label="Run the twin" setup={{ ...setup, scenario: twin }} />
              </>
            ) : <><h2>Run another</h2><StartTest /></>}
          </div>
        </section>
      </main>
    </>
  )
}

function agentText({ origin, attempts, secretHeader }: SessionView): string {
  if (origin === 'sample_hasty') return 'Our sample agent that books again when it hears nothing. It’s scripted, but its requests and these records are real.'
  if (origin === 'sample_careful') return 'Our sample agent that looks before it retries. It’s scripted, but its requests and these records are real.'
  const formats = [...new Set(attempts.map((a) => a.platform))].map((platform) => PLATFORM[platform])
  if (!formats.length) return 'It sent no requests.'
  return `Connected by whoever ran the test, using ${formats.join(' and ')}. ${secretHeader
    ? 'Every request carried the test’s secret header.'
    : 'That is the shape of the requests, not proof of who sent them. Anyone with the address could have.'}`
}
