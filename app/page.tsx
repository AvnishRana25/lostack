import { readFileSync } from 'node:fs'
import Link from 'next/link'
import { Demo } from '@/components/Demo'
import { Footer } from '@/components/Footer'
import { Halftone } from '@/components/Halftone'
import { Header } from '@/components/Header'
import type { Results } from '@/components/Matrix'
import { Race } from '@/components/Race'
import { RunDemo } from '@/components/RunDemo'
import { Scene, type SceneRuns } from '@/components/scene/Scene'
import { StartTest } from '@/components/StartTest'
import { Truth } from '@/components/Truth'
import { Workflow } from '@/components/Workflow'
import type { Sample } from '@/lib/agents'
import { ADVICE_SENTENCES, CHATS, group, SETUP, type Prompt, type Truth as Which } from '@/lib/experiment'
import { GUIDE, REPO } from '@/lib/links'
import { raceOf } from '@/lib/race'
import { AGENT_TIMEOUT_SECONDS } from '@/lib/scenarios'
import type { SessionView } from '@/lib/store'
import { eventsOf } from '@/lib/visual'
import saved from '@/recorded/runs.json'
import styles from './page.module.css'

const INCIDENT = 'https://community.retellai.com/t/3301'
const RETELL_FIX = 'https://www.retellai.com/changelog'

const { recordedOn, runs, repeat } = saved as unknown as { recordedOn: string; runs: Record<string, Record<Sample, SessionView>>; repeat: SessionView }
const FIRST = 'saved_no_reply/no_protection'
const lost = runs[FIRST]!

const told = (view: SessionView): SceneRuns['retry'] => ({ events: eventsOf(view), told: { overall: view.verdict.overall, headline: view.verdict.headline, rows: view.bookings.length } })
const scene: SceneRuns = { retry: told(lost.hasty), check: told(lost.careful), repeat: told(repeat) }

const brief = ({ verdict: { overall, outcome, headline } }: SessionView) => ({ overall, outcome, headline })
const results: Results = Object.fromEntries(Object.entries(runs).map(([key, pair]) => [key, { hasty: brief(pair.hasty), careful: brief(pair.careful) }]))
const slow = (backend: string) => runs[`slow_save/${backend}`]!.careful
const races = {
  checks_first: raceOf(slow('checks_first'), 'a check before saving', 'The second had already been let in, because the check looked before the first was committed. Now there are two.'),
  unique_slot: raceOf(slow('unique_slot'), 'one booking per slot', 'The database then refuses the second, whatever the agent does. It looks again, and finds its own booking.'),
  request_key: raceOf(slow('request_key'), 'request IDs', 'The second carried the same request ID, so the backend answers it with the first booking.'),
}

const groups = (truth: Which) => Object.fromEntries((['plain', 'careful'] as const).map((prompt: Prompt) => { const { chats, truthful, outcomes } = group(prompt, truth); return [prompt, { chats, truthful, passed: outcomes.recovered ?? 0 }] })) as Record<Prompt, { chats: number; truthful: number; passed: number }>
const [plain, careful] = [group('plain', 'saved_no_reply'), group('careful', 'saved_no_reply')]
/** Shown exactly as they are in the repository. The output is from a real run of that file. */
const example = (name: string) => readFileSync(`examples/${name}`, 'utf8').trimEnd()

const PLATFORMS: [string, 'yes' | 'partly' | 'no', React.ReactNode][] = [
  ['Any program or web request', 'yes', 'Works. Both sample agents above connect this way.'],
  ['Command line and CI', 'yes', 'Works. Any program that reads JSON and prints what your agent said.'],
  ['Retell, by chat', 'yes', <>Works. {CHATS.length + 3} live chats on 25 December 2026. <Link href="/retell">What we found</Link></>],
  ['Retell, by voice', 'partly', 'The same request format, according to Retell’s docs. Nobody has tried it here.'],
  ['Vapi', 'partly', 'Tested with the example requests from Vapi’s docs. Never run against a live assistant.'],
]
const STATE = { yes: 'Tried for real', partly: 'Not tried live', no: 'Not built' }

export default function Home() {
  return (
    <>
      <Header tone="dark" />
      <main id="main">
        <section className={`dark ${styles.hero}`} aria-labelledby="title">
          <div className={`wrap ${styles.opening}`}>
            <h1 id="title"><span>Lose the reply.</span> <span>See if your agent books twice.</span></h1>
            <div className={styles.offer}>
              <p>Test how your AI agent handles failed responses, slow transactions and duplicate bookings. See what actually happened in the database.</p>
              <div className={styles.actions}>
                <RunDemo />
                <StartTest className="button plain" />
                <Link href="/retell" className={styles.third}>Explore the Retell study</Link>
              </div>
              <p className={styles.facts}>Open source. Real PostgreSQL transactions. No API key needed for the demo.</p>
            </div>
          </div>
          <Scene runs={scene} recordedOn={recordedOn} />
        </section>
        <Halftone from="var(--charcoal)" to="var(--paper)" />
        <section className="light section" aria-labelledby="result">
          <div className={`wrap ${styles.result}`}>
            <div className={styles.claim}>
              <h2 id="result">A real agent told {plain.truthful} of {plain.chats} callers the truth. Then {careful.truthful} of {careful.chats}.</h2>
              <p className="lead">The booking was saved and the reply got lost. A Retell agent with a plain prompt told every caller they weren’t booked. We added {ADVICE_SENTENCES} sentences of advice, and it told all of them the truth.</p>
              <p className="quiet">{CHATS.length} chats, one model (<code>{SETUP.model}</code>), one script, one day. It shows that this can happen and that a prompt can fix it. It doesn’t show how often it happens. <Link href="/retell">Read the study</Link></p>
            </div>
            <Truth groups={{ saved: groups('saved_no_reply'), unsaved: groups('unsaved_no_reply') }} />
          </div>
        </section>

        <Demo recordedOn={recordedOn} first={{ key: FIRST, runs: lost }} results={results}>
          <Halftone from="var(--paper)" to="var(--charcoal)" />
          <section className="dark section" aria-labelledby="race">
            <div className={`wrap ${styles.race}`}>
              <div className={styles.split}>
                <h2 id="race">Sometimes no prompt can save you</h2>
                <p className="lead">The careful agent waits, looks, finds nothing, and books again. Every step is right. The first booking was still being saved, and only the database can stop the second.</p>
              </div>
              <Race runs={races} />
              <p className="quiet">Recorded times, true to scale, from the runs of {recordedOn}. In July 2026 a voice agent’s five simultaneous bookings got past a clinic’s own check for duplicates <a href={INCIDENT}>in the same way</a>. Retell has <a href={RETELL_FIX}>since stopped</a> agents repeating an action within one response. A retry after a timeout can still meet the same gap, as it does here.</p>
            </div>
          </section>
          <Halftone from="var(--charcoal)" to="var(--paper)" />
        </Demo>

        <section id="connect" className="light" aria-labelledby="connect-title">
          <div className={`wrap ${styles.connect}`}>
            <div className={styles.how}>
              <h2 id="connect-title">Test the agent you have</h2>
              <ol>
                <li><strong>Start a test.</strong> No account. You get four addresses and a made-up caller to play.</li>
                <li><strong>Say how your backend treats duplicates.</strong> LostAck copies that, in real Postgres.</li>
                <li><strong>Paste the four actions</strong> into a copy of your agent, with a {AGENT_TIMEOUT_SECONDS}-second timeout.</li>
                <li><strong>Play the caller.</strong> At the end, ask: “So am I booked in or not?”</li>
                <li><strong>Read the verdict,</strong> then run its twin: the same silence, with the opposite truth.</li>
              </ol>
              <div className={styles.actions}><StartTest /><a href={GUIDE} className="button plain">Read the guide</a></div>
            </div>
            <dl className={styles.platforms}>
              {PLATFORMS.map(([name, state, note]) => <div key={name}><dt>{name}</dt><dd><span className={styles[state]}>{STATE[state]}</span>{note}</dd></div>)}
            </dl>
          </div>
        </section>

        <Workflow file={example('reliability.yaml')} command="pnpm lostack run examples/reliability.yaml" output={example('reliability.out.txt')} />

        <section id="limits" className="light section" aria-labelledby="limits-title">
          <div className={`wrap ${styles.limits}`}>
            <h2 id="limits-title">What a pass doesn’t mean</h2>
            <ul>
              <li><strong>That your booking system is safe.</strong> You tell us how it treats duplicates, and we copy that. If you’re wrong about it, so is the result.</li>
              <li><strong>That it will pass tomorrow.</strong> AI agents vary. Run each test several times, or put it in CI.</li>
              <li><strong>That we know what your agent said,</strong> unless somebody records it. Without that, the answer is “can’t say”, and never a pass.</li>
              <li><strong>That an answer reached the model.</strong> We know when we sent it. Only your agent or its platform can confirm the rest, and the report says which it is.</li>
              <li><strong>Anything about payments or refunds.</strong> They have the same problem. LostAck only tests bookings.</li>
              <li><strong>That others rely on it.</strong> Nobody outside this project has used it yet.</li>
            </ul>
          </div>
        </section>

        <Halftone from="var(--paper)" to="var(--charcoal)" />
        <section className="dark">
          <div className={`wrap ${styles.closing}`}>
            <h2>Find out before a caller does.</h2>
            <div className={styles.actions}><RunDemo /><a href={REPO} className="button plain">View source on GitHub</a></div>
          </div>
        </section>
      </main>
      <Footer />
    </>
  )
}
