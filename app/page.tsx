import Link from 'next/link'
import { Demo } from '@/components/Demo'
import { Header } from '@/components/Header'
import type { Recording } from '@/components/Matrix'
import { StartTest } from '@/components/StartTest'
import { ADVICE_SENTENCES, group } from '@/lib/experiment'
import { AGENT_TIMEOUT_SECONDS } from '@/lib/scenarios'
import recorded from '@/recorded/runs.json'
import styles from './page.module.css'

const INCIDENT = 'https://community.retellai.com/t/3301'
const RETELL_FIX = 'https://www.retellai.com/changelog'

export default function Home() {
  const [plain, careful] = [group('plain', 'both'), group('careful', 'both')]
  return (
    <>
      <Header onYellow>
        <Link href="/retell">Real agent results</Link>
        <a href="#results">All results</a>
        <a href="#limits">What it proves</a>
        <a href="#connect">Connect an agent</a>
      </Header>
      <main>
        <section className={styles.opening}>
          <div className="wrap">
            <h1><span>Lose the reply.</span> <span>See if your agent books twice.</span></h1>
            <div className={styles.offer}>
              <p>LostAck is a test backend for AI agents that book things. It saves the booking, goes quiet, and then checks its own database to see what your agent really did.</p>
              <div className={styles.actions}>
                <StartTest />
                <Link href="/retell" className="button plain">See 40 chats with a real Retell agent</Link>
              </div>
            </div>
          </div>
        </section>
        <Demo recording={recorded as unknown as Recording} />

        <section className={styles.twins}>
          <div className="wrap">
            <h2>The same silence, twice</h2>
            <p>
              In one test the booking was saved. In its twin nothing was. Your agent gets exactly the same silence both times, so an agent
              that guesses can only pass one of them. To pass both, it has to find out.
            </p>
            <p>
              A real Retell agent with a plain prompt told {plain.truthful} of {plain.chats} callers the truth. With {ADVICE_SENTENCES} more sentences, the same agent told {careful.truthful} of {careful.chats}. <Link href="/retell">Compare the two</Link>.
            </p>
          </div>
        </section>

        <section id="limits" className={`wrap ${styles.section} ${styles.limits}`}>
          <h2>What a result proves</h2>
          <div>
            <h3>It shows</h3>
            <ul>
              <li>Which bookings were really saved, read from the database and compared with what the caller wanted</li>
              <li>Whether your agent looked, retried safely, or guessed, and whether it had any reason to say what it said</li>
              <li>Who probably has to change something, and how sure that is</li>
            </ul>
          </div>
          <div>
            <h3>It doesn’t show</h3>
            <ul>
              <li>That your own booking system is safe. You tell us how it treats duplicates, and we copy that</li>
              <li>What your agent said, unless someone records it. Without that, the result is “can’t say”</li>
              <li>That it will behave the same next time. AI agents vary, so run each test several times</li>
              <li>What happens when a connection drops part-way. Any proxy turns that into an ordinary error, so we don’t offer it</li>
            </ul>
          </div>
        </section>

        <section id="connect" className={`wrap ${styles.section} ${styles.connect}`}>
          <div>
            <h2>Connect the agent you have</h2>
            <p>Paste four actions into a copy of your agent and set a {AGENT_TIMEOUT_SECONDS}-second timeout. You get a made-up caller to play, so no customer data is involved.</p>
          </div>
          <dl>
            <div><dt>Any web request</dt><dd>Works. The sample agents above connect this way.</dd></div>
            <div><dt>Retell</dt><dd>Works by chat: 43 live chats on 25 December 2026. <Link href="/retell">What we found</Link>. Not yet tried on a voice call.</dd></div>
            <div><dt>Vapi</dt><dd>Built from Vapi’s docs and tested with their example requests, including several actions in one message. Not yet run against a live assistant.</dd></div>
          </dl>
        </section>

        <section className={styles.origin}>
          <div className="wrap">
            <h2>Where this came from</h2>
            <p>
              In July 2026 a voice agent sent five identical bookings in one turn. The clinic’s system checked for duplicates, but all five
              checks ran before any booking was written, and the patient ended up with seven records. <a href={INCIDENT}>Read the thread</a>.
              Retell has <a href={RETELL_FIX}>since stopped</a> agents repeating an action within one response. A retry after a timeout can still hit the same gap,
              and that’s the slow save above.
            </p>
          </div>
        </section>

        <section className={styles.closing}>
          <div className="wrap">
            <h2>Find out before a caller does.</h2>
            <StartTest />
          </div>
        </section>
      </main>
    </>
  )
}
