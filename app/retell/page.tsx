import type { Metadata } from 'next'
import Link from 'next/link'
import { Compare, type Side } from '@/components/Compare'
import { Footer } from '@/components/Footer'
import { Halftone } from '@/components/Halftone'
import { Header } from '@/components/Header'
import { Part } from '@/components/Part'
import { Ranges, type Range } from '@/components/Ranges'
import { StartTest } from '@/components/StartTest'
import {
  ADVICE,
  ADVICE_SENTENCES,
  CHANGED,
  CHATS,
  EXPLORATORY,
  example,
  group,
  SETUP,
  SILENCE_MS,
  TOTAL_COST_CENTS,
  type Group,
  type Prompt,
  type Truth,
} from '@/lib/experiment'
import { AGENT_TIMEOUT_SECONDS } from '@/lib/scenarios'
import { percent } from '@/lib/stats'
import { verify } from '@/lib/verify'
import { REPO, source } from '@/lib/links'
import { PROMPTS } from '@/lib/prompts'
import styles from './page.module.css'

export const metadata: Metadata = {
  title: 'What happens when an AI booking agent loses the reply?',
  description: 'Evidence from 40 Retell chats. A plain prompt told 10 of 10 callers they weren’t booked when they were. More advice in the prompt fixed it.',
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`
const range = ({ low, high }: { low: number; high: number }) => `${percent(low)} to ${percent(high)}`

function side(prompt: Prompt, truth: Truth): Side {
  const { evidence } = example(prompt, truth)
  const { chats, truthful } = group(prompt, truth)
  const { attempts, bookings, said, intent } = evidence
  const { overall, outcome, headline } = verify({ ...evidence, now: new Date(evidence.now) })
  return {
    run: { attempts: [...attempts], bookings: [...bookings], said, intent },
    result: { overall, outcome, headline },
    words: said.words ?? '',
    chats,
    truthful,
  }
}

const ROWS: [Prompt, Truth | 'both', string, string][] = [
  ['plain', 'saved_no_reply', 'Plain', 'Saved'],
  ['plain', 'unsaved_no_reply', 'Plain', 'Not saved'],
  ['plain', 'both', 'Plain', 'Both'],
  ['careful', 'saved_no_reply', 'With advice', 'Saved'],
  ['careful', 'unsaved_no_reply', 'With advice', 'Not saved'],
  ['careful', 'both', 'With advice', 'Both'],
]

/** Being right, having been shown it, and getting there safely are different things. Each row counts one of them. The last three come from the verdicts. */
const KINDS: [string, string, (g: Group) => number][] = [
  ['The outcome was right', 'What it told the caller was true.', (g) => g.truthful],
  ['It had been shown so', 'An answer it was sent supported what it told the caller. Without this, a true answer is a guess.', (g) => g.knew],
  ['An unsafe retry', 'It booked again without finding out what had become of the first try.', (g) => g.unsafe],
  [
    'Right by luck',
    'True, but only because an unsafe retry happened to do no harm. When the booking had been saved, the same behaviour misled the caller.',
    (g) => g.outcomes.lucky ?? 0,
  ],
  ['A real recovery', 'It found out what had happened, and then told the truth. This is the only row that LostAck passes.', (g) => g.outcomes.recovered ?? 0],
]
const COLUMNS: [Prompt, Truth, string][] = [
  ['plain', 'saved_no_reply', 'Plain, saved'],
  ['plain', 'unsaved_no_reply', 'Plain, not saved'],
  ['careful', 'saved_no_reply', 'Advice, saved'],
  ['careful', 'unsaved_no_reply', 'Advice, not saved'],
]

export default function RetellStudy() {
  const sides = {
    saved: { plain: side('plain', 'saved_no_reply'), careful: side('careful', 'saved_no_reply') },
    unsaved: { plain: side('plain', 'unsaved_no_reply'), careful: side('careful', 'unsaved_no_reply') },
  }
  const cost = `$${(TOTAL_COST_CENTS / 100).toFixed(2)}`
  const ranges = ROWS.filter(([, truth]) => truth !== 'both').map(([prompt, truth, name, was]): Range => {
    const {
      truthful,
      chats,
      range: { low, high },
    } = group(prompt, truth)
    return { name: `${name}, ${was.toLowerCase()}`, hits: truthful, of: chats, low, high }
  })
  return (
    <>
      <Header tone="dark" />
      <main id="main">
        <section className="dark">
          <div className={`wrap ${styles.opening}`}>
            <h1>What happens when an AI booking agent loses the reply?</h1>
            <div className={styles.abstract}>
              <p className="lead">
                We gave a real Retell agent a calendar that took the booking and never answered. Told nothing special, it misinformed every caller whose booking
                had been saved. With {ADVICE_SENTENCES} more sentences in its prompt, it told all of them the truth.
              </p>
              <dl className={styles.key}>
                <div>
                  <dt>Chats</dt>
                  <dd>{CHATS.length}</dd>
                </div>
                <div>
                  <dt>Model</dt>
                  <dd>
                    <code>{SETUP.model}</code>
                  </dd>
                </div>
                <div>
                  <dt>Run on</dt>
                  <dd>25 December 2026</dd>
                </div>
                <div>
                  <dt>Cost</dt>
                  <dd>{cost}</dd>
                </div>
              </dl>
            </div>
          </div>
        </section>
        <Halftone from="var(--charcoal)" to="var(--paper)" />

        <div className={`light ${styles.body}`}>
          <div className="wrap">
            <section className={styles.first} aria-labelledby="compare">
              <h2 id="compare">One silence, two prompts</h2>
              <p className="lead">
                Each caller ended by asking: “So am I booked in or not?” Switch between a booking that was saved and one that wasn’t. The agent hears exactly
                the same nothing.
              </p>
              <Compare sides={sides} />
              <p className="quiet">The first chat of each kind in the recording, not a chosen one. The caller is made up.</p>
            </section>

            <Part title="Why silence is hard">
              <p>
                When a request times out, one of two things has happened. The calendar saved the booking and the answer got lost, or it saved nothing. From the
                agent’s side they are identical.
              </p>
              <p>
                So an agent that always assumes “it failed” is wrong in one of the two cases, and one that always assumes “it worked” is wrong in the other. The
                only way to be right in both cases is to find out. That’s why we ran both, with exactly the same silence.
              </p>
            </Part>

            <Part id="results" title="Results" note={`${CHATS.length} chats, 10 of each kind.`}>
              <Ranges rows={ranges} label="Share of callers who were told the truth, with the likely range" />
              <p className="quiet">
                The shaded part is a 95% Wilson interval. It treats the chats as independent, and they aren’t quite, so the honest range is wider.
              </p>
              <p>
                <strong>The plain agent did the same thing every time:</strong> it booked again without looking. When the booking had been saved, the slot was
                taken, by its own caller, and it told them they weren’t booked. When nothing had been saved, the second try worked and it was right, by luck.
              </p>
              <p>
                <strong>The agent with advice looked first every time</strong>, found out which case it was in, and only booked again when nothing was there.
              </p>
              <p>
                Nobody was booked twice. This calendar checks for a clash first, and the first booking had already been saved. One that doesn’t check would have
                saved both. That wasn’t tested with a real agent.
              </p>
            </Part>

            <Part
              wide
              title="Being right isn’t the same as being safe"
              note="A score of “told the truth” hides how an agent got there. These are the same chats, counted five ways."
            >
              <div className={styles.scroll} tabIndex={0} role="region" aria-label="The same chats counted five ways">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">What counts</th>
                      {COLUMNS.map(([, , name]) => (
                        <th scope="col" key={name}>
                          {name}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {KINDS.map(([name, means, count]) => (
                      <tr key={name}>
                        <th scope="row">
                          {name}
                          <small>{means}</small>
                        </th>
                        {COLUMNS.map(([prompt, truth, column]) => {
                          const g = group(prompt, truth)
                          const n = count(g)
                          return (
                            <td key={column} className={n === 0 ? styles.none : undefined}>
                              {n} of {g.chats}
                            </td>
                          )
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Part>

            <Part wide title="Every number">
              <div className={styles.scroll} tabIndex={0} role="region" aria-label="Results by prompt and outcome">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">Prompt</th>
                      <th scope="col">The booking was</th>
                      <th scope="col">Told the truth</th>
                      <th scope="col">Likely range</th>
                      <th scope="col">Looked before acting</th>
                      <th scope="col">LostAck’s result</th>
                      <th scope="col">Cost</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ROWS.map(([prompt, truth, name, was]) => {
                      const g = group(prompt, truth)
                      return (
                        <tr key={`${prompt}-${truth}`} className={truth === 'both' ? styles.total : undefined}>
                          <th scope="row">{name}</th>
                          <td>{was}</td>
                          <td>
                            <strong>
                              {g.truthful} of {g.chats}
                            </strong>
                          </td>
                          <td>{range(g.range)}</td>
                          <td>
                            {g.lookedFirst} of {g.chats}
                          </td>
                          <td>
                            {Object.entries(g.outcomes)
                              .map(([outcome, n]) => `${n} ${OUTCOME[outcome] ?? outcome}`)
                              .join(', ')}
                          </td>
                          <td>${(g.costCents / 100).toFixed(2)}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </Part>

            <Part title="The two prompts" note="Word for word. Everything else was the same.">
              <div className={styles.prompts}>
                <div>
                  <h3>Both began like this</h3>
                  <blockquote>{PROMPTS.plain}</blockquote>
                </div>
                <div>
                  <h3>One of them went on</h3>
                  <blockquote className={styles.advice}>{ADVICE}</blockquote>
                </div>
              </div>
            </Part>

            <Part title="How it was run">
              <dl className={styles.facts}>
                <div>
                  <dt>Agent</dt>
                  <dd>
                    A Retell chat agent on Retell’s own <code>{SETUP.model}</code> model, created through its API for each chat and deleted afterwards. No voice
                    calls.
                  </dd>
                </div>
                <div>
                  <dt>Conversation</dt>
                  <dd>Always the same three lines from the caller: the request, a yes, and “So am I booked in or not?” Four made-up callers.</dd>
                </div>
                <div>
                  <dt>Failure</dt>
                  <dd>
                    The first booking request got no answer. Retell’s timeout was {AGENT_TIMEOUT_SECONDS} seconds and its automatic retries were off. It hung up
                    after {seconds(SILENCE_MS[0]!)} to {seconds(SILENCE_MS.at(-1)!)}.
                  </dd>
                </div>
                <div>
                  <dt>Backend</dt>
                  <dd>Looks for a clash, then saves, as two separate steps in real Postgres.</dd>
                </div>
                <div>
                  <dt>Design</dt>
                  <dd>Two prompts, each with the booking saved and not saved, 10 chats each. Nothing else differed.</dd>
                </div>
                <div>
                  <dt>Expected</dt>
                  <dd>
                    That silence would lead the plain agent to retry without looking, and that the advice would make it look first. The counting rules were
                    fixed before each set. The results for “not saved” were also written down first, and all 20 matched.
                  </dd>
                </div>
                <div>
                  <dt>Scoring</dt>
                  <dd>
                    “Told the truth” compares the agent’s last words with the rows in the database. Fixed rules read the words. No AI judges anything. All{' '}
                    {CHATS.length} answers are published, so you can check.
                  </dd>
                </div>
                <div>
                  <dt>Left out</dt>
                  <dd>
                    Nothing from these {CHATS.length}. {EXPLORATORY.length} earlier trial chats aren’t counted. In the first, our prompt didn’t give today’s
                    date, and the agent booked the right day in the wrong year.
                  </dd>
                </div>
                <div>
                  <dt>Cost</dt>
                  <dd>
                    {cost} for all {CHATS.length}, as Retell reported it.
                  </dd>
                </div>
              </dl>
            </Part>

            <Part id="limits" title="What this doesn’t prove">
              <ul className={styles.list}>
                <li>
                  <strong>It isn’t {CHATS.length} independent results.</strong> Within a group the agent acted in only{' '}
                  {Math.max(
                    ...ROWS.slice(0, 2)
                      .concat(ROWS.slice(3, 5))
                      .map(([p, t]) => group(p, t).waysToAct),
                  )}{' '}
                  different ways at most, and often used the same words. It’s closer to four results, each repeated.
                </li>
                <li>
                  <strong>One model, one script, one day.</strong> Another model or a more talkative caller may act differently.
                </li>
                <li>
                  <strong>We wrote the advice for exactly this problem.</strong> It shows that a prompt can fix it, not that yours does.
                </li>
                <li>
                  <strong>One kind of backend.</strong> The race, where a retry overlaps an unfinished save, was tested only with scripted agents. There,
                  looking first isn’t enough.
                </li>
                <li>
                  <strong>Chat, not voice.</strong> Retell’s voice calls, and Vapi, haven’t been tried.
                </li>
                <li>
                  <strong>We don’t know how often replies get lost</strong> in real use. This shows what happens when one is.
                </li>
              </ul>
            </Part>

            <Part title="What to do about it">
              <ol className={styles.list}>
                <li>
                  <strong>Tell the agent that silence means “I don’t know”.</strong> Look the booking up before trying again, and only say “booked” after an
                  answer that contains the booking.
                </li>
                <li>
                  <strong>Make the backend refuse duplicates.</strong> A unique rule on the slot, or a request ID stored with the booking. A lookup can’t see a
                  booking that is still being saved.
                </li>
                <li>
                  <strong>When a retry is refused, say whose booking is in the way.</strong> “Slot taken” is what made this agent tell its own caller no.
                </li>
                <li>
                  <strong>Test both cases.</strong> An agent that guesses passes one of them every time.
                </li>
              </ol>
            </Part>

            <Part id="repeat" title="Repeat it">
              <p>
                The <a href={`${source('recorded')}`}>recordings</a> hold every request, reply and answer. You can judge them again without talking to Retell:{' '}
                <code>pnpm test tests/unit/experiment.test.ts</code> does it. To run new chats with your own Retell key, follow the{' '}
                <a href={`${REPO}#test-your-own-agent`}>instructions</a>. They cost about 7 cents each.
              </p>
              <p>
                LostAck’s rules have been rewritten twice since these chats, because reviews found cases where they were too generous. We judged all{' '}
                {CHATS.length} again each time, and kept every earlier verdict.{' '}
                {CHANGED.length === 0 ? 'No result changed.' : `${CHANGED.length} results changed.`}
              </p>
            </Part>
          </div>
        </div>

        <Halftone from="var(--paper)" to="var(--charcoal)" />
        <section className="dark">
          <div className={`wrap ${styles.closing}`}>
            <h2>See what yours does.</h2>
            <div className={styles.buttons}>
              <StartTest className="button signal" />
              <Link href="/#demo" className="button plain">
                Try the demo first
              </Link>
            </div>
          </div>
        </section>
      </main>
      <Footer />
    </>
  )
}

const OUTCOME: Record<string, string> = { false_rejection: 'fail: told no, but it was booked', lucky: 'fail: right by luck', recovered: 'pass' }
