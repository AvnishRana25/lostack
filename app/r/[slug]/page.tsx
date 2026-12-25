import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { connection } from 'next/server'
import { Chart } from '@/components/Chart'
import { Copy } from '@/components/Copy'
import { Findings } from '@/components/Findings'
import { Header } from '@/components/Header'
import { Records } from '@/components/Records'
import { Requests } from '@/components/Requests'
import { StartTest } from '@/components/StartTest'
import { resultWord, slotText, zoneText } from '@/lib/describe'
import { CONTRACT, DELIVERY, SCENARIO, TWIN } from '@/lib/scenarios'
import { viewReport, type SessionView } from '@/lib/store'
import styles from './page.module.css'
import { Settling } from './Settling'

type Props = { params: Promise<{ slug: string }> }
const PLATFORM = { vapi: 'Vapi’s request format', retell: 'Retell’s request format', http: 'plain web requests' } as const
const WHO = { agent: 'The agent', backend: 'The backend', platform: 'The platform’s settings', connection: 'The connection', lostack: 'LostAck' } as const
const SURE = { seen: 'Seen in the records.', likely: 'Likely.', possible: 'Possible.' } as const

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  await connection()
  const report = await viewReport((await params).slug)
  if (!report) return { title: 'Report not found' }
  return { title: `${resultWord(report.verdict)}: ${SCENARIO[report.setup.scenario].name}`, description: report.verdict.headline, robots: { index: false } }
}

export default async function ReportPage({ params }: Props) {
  await connection()
  const { slug } = await params
  const report = await viewReport(slug)
  if (!report) notFound()

  const { verdict, attempts, bookings, setup, intent } = report
  const twin = TWIN[setup.scenario]
  const base = process.env.APP_URL ?? 'http://localhost:3100'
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
          <Copy text={`${base}/r/${slug}`} label="Copy report link" className="button plain" />
        </div>
        <section className={styles.field} aria-label="What happened">
          <div className={styles.scroll} tabIndex={0}>
            <Chart replay run={report} summary={`${verdict.headline} The table below lists each request.`} />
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
          <section>
            <h2>The saved bookings</h2>
            <Records bookings={bookings} />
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
            </dl>
            <details className={styles.raw}>
              <summary>Raw evidence for engineers</summary>
              <pre tabIndex={0}>{JSON.stringify({ setup, intent, bookings, attempts, said: report.said, verdict }, null, 2)}</pre>
            </details>
          </section>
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

function agentText({ origin, attempts }: SessionView): string {
  if (origin === 'sample_hasty') return 'Our sample agent that books again when it hears nothing. It’s scripted, but its requests and these records are real.'
  if (origin === 'sample_careful') return 'Our sample agent that looks before it retries. It’s scripted, but its requests and these records are real.'
  const platform = attempts[0]?.platform
  return platform ? `Connected by whoever ran the test, using ${PLATFORM[platform]}.` : 'None connected.'
}
