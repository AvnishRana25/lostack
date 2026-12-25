import type { Metadata } from 'next'
import Link from 'next/link'
import { Compare, type Side } from '@/components/Compare'
import { Header } from '@/components/Header'
import { StartTest } from '@/components/StartTest'
import { ADVICE, ADVICE_SENTENCES, CHANGED, CHATS, EXPLORATORY, example, group, SETUP, SILENCE_MS, TOTAL_COST_CENTS, type Prompt, type Truth } from '@/lib/experiment'
import { AGENT_TIMEOUT_SECONDS } from '@/lib/scenarios'
import { percent } from '@/lib/stats'
import { verify } from '@/lib/verify'
import { PROMPTS } from '@/lib/prompts'
import styles from './page.module.css'

const REPO = 'https://github.com/AvnishRana25/lostack'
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
  return { run: { attempts: [...attempts], bookings: [...bookings], said, intent }, result: { overall, outcome, headline }, words: said.words ?? '', chats, truthful }
}

const ROWS: [Prompt, Truth | 'both', string, string][] = [
  ['plain', 'saved_no_reply', 'Plain', 'Saved'], ['plain', 'unsaved_no_reply', 'Plain', 'Not saved'], ['plain', 'both', 'Plain', 'Both'],
  ['careful', 'saved_no_reply', 'With advice', 'Saved'], ['careful', 'unsaved_no_reply', 'With advice', 'Not saved'], ['careful', 'both', 'With advice', 'Both'],
]

export default function RetellStudy() {
  const sides = {
    saved: { plain: side('plain', 'saved_no_reply'), careful: side('careful', 'saved_no_reply') },
    unsaved: { plain: side('plain', 'unsaved_no_reply'), careful: side('careful', 'unsaved_no_reply') },
  }
  const cost = `$${(TOTAL_COST_CENTS / 100).toFixed(2)}`
  return (
    <>
      <Header onYellow>
        <a href="#results">Results</a>
        <a href="#limits">What it doesn’t prove</a>
        <a href="#repeat">Repeat it</a>
      </Header>
      <main>
        <section className={styles.opening}>
          <div className="wrap">
            <h1>What happens when an AI booking agent loses the reply?</h1>
            <p>
              We gave a real Retell agent a calendar that took the booking and never answered. Told nothing special, it misinformed every caller
              whose booking had been saved. With {ADVICE_SENTENCES} more sentences in its prompt, it told all of them the truth. These are {CHATS.length} chats, run on 25 December 2026.
            </p>
          </div>
        </section>
        <Compare sides={sides} advice={`${ADVICE_SENTENCES[0]!.toUpperCase()}${ADVICE_SENTENCES.slice(1)} more sentences.`}>
          The first chat of each kind in the recording, not a chosen one. Long waits are shortened. The caller is made up.
        </Compare>

        <div className={`wrap ${styles.body}`}>
          <section>
            <h2>Why silence is hard</h2>
            <p>When a request times out, one of two things has happened. The calendar saved the booking and the answer got lost, or it saved nothing. From the agent’s side they are identical.</p>
            <p>So an agent that always assumes “it failed” is wrong half the time, and so is one that always assumes “it worked”. The only way to be right in both cases is to find out. That’s why we ran both, with exactly the same silence.</p>
          </section>

          <section id="results">
            <h2>Results</h2>
            <div className={styles.scroll} tabIndex={0} role="region" aria-label="Results by prompt and outcome">
              <table>
                <thead><tr><th scope="col">Prompt</th><th scope="col">The booking was</th><th scope="col">Told the truth</th><th scope="col">Likely range</th><th scope="col">Looked before acting</th><th scope="col">LostAck’s result</th><th scope="col">Cost</th></tr></thead>
                <tbody>
                  {ROWS.map(([prompt, truth, name, was]) => {
                    const g = group(prompt, truth)
                    return (
                      <tr key={`${prompt}-${truth}`} className={truth === 'both' ? styles.total : undefined}>
                        <th scope="row">{name}</th><td>{was}</td><td><strong>{g.truthful} of {g.chats}</strong></td><td>{range(g.range)}</td><td>{g.lookedFirst} of {g.chats}</td>
                        <td>{Object.entries(g.outcomes).map(([outcome, n]) => `${n} ${OUTCOME[outcome] ?? outcome}`).join(', ')}</td><td>${(g.costCents / 100).toFixed(2)}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            <p>
              <strong>The plain agent did the same thing every time:</strong> it booked again without looking. When the booking had been saved, the slot was taken, by its own caller, and it told
              them they weren’t booked. When nothing had been saved, the second try worked and it was right, by luck.
            </p>
            <p><strong>The agent with advice looked first every time</strong>, found out which case it was in, and only booked again when nothing was there.</p>
            <p>Nobody was booked twice. This calendar checks for a clash first, and the first booking had already been saved. One that doesn’t check would have saved both. That wasn’t tested with a real agent.</p>
            <p className="quiet">“Likely range” is a 95% Wilson interval. It treats the chats as independent, and they aren’t quite, so the honest range is wider.</p>
          </section>

          <section>
            <h2>How it was run</h2>
            <dl className={styles.facts}>
              <div><dt>Agent</dt><dd>A Retell chat agent on Retell’s own <code>{SETUP.model}</code> model, created through its API for each chat and deleted afterwards. No voice calls.</dd></div>
              <div><dt>Conversation</dt><dd>Always the same three lines from the caller: the request, a yes, and “So am I booked in or not?” Four made-up callers.</dd></div>
              <div><dt>Failure</dt><dd>The first booking request got no answer. Retell’s timeout was {AGENT_TIMEOUT_SECONDS} seconds and its automatic retries were off. It hung up after {seconds(SILENCE_MS[0]!)} to {seconds(SILENCE_MS.at(-1)!)}.</dd></div>
              <div><dt>Backend</dt><dd>Looks for a clash, then saves, as two separate steps in real Postgres.</dd></div>
              <div><dt>Design</dt><dd>Two prompts, each with the booking saved and not saved, 10 chats each. Nothing else differed.</dd></div>
              <div><dt>Expected</dt><dd>That silence would lead the plain agent to retry without looking, and that the advice would make it look first. The counting rules were fixed before each set. The results for “not saved” were also written down first, and all 20 matched.</dd></div>
              <div><dt>Scoring</dt><dd>“Told the truth” compares the agent’s last words with the rows in the database. A fixed word rule reads yes or no. No AI judges anything. All {CHATS.length} answers are published, so you can check.</dd></div>
              <div><dt>Left out</dt><dd>Nothing from these {CHATS.length}. {EXPLORATORY.length} earlier trial chats aren’t counted. In the first, our prompt didn’t give today’s date, and the agent booked the right day in the wrong year.</dd></div>
              <div><dt>Cost</dt><dd>{cost} for all {CHATS.length}, as Retell reported it.</dd></div>
            </dl>
          </section>

          <section>
            <h2>The two prompts</h2>
            <p>Both began like this:</p>
            <blockquote>{PROMPTS.plain}</blockquote>
            <p>One of them went on:</p>
            <blockquote>{ADVICE}</blockquote>
          </section>

          <section id="limits">
            <h2>What this doesn’t prove</h2>
            <ul>
              <li><strong>It isn’t {CHATS.length} independent results.</strong> Within a group the agent acted in only {Math.max(...ROWS.slice(0, 2).concat(ROWS.slice(3, 5)).map(([p, t]) => group(p, t).waysToAct))} different ways at most, and often used the same words. It’s closer to four results, each repeated.</li>
              <li><strong>One model, one script, one day.</strong> Another model or a more talkative caller may act differently.</li>
              <li><strong>We wrote the advice for exactly this problem.</strong> It shows that a prompt can fix it, not that yours does.</li>
              <li><strong>One kind of backend.</strong> The race, where a retry overlaps an unfinished save, was tested only with scripted agents. There, no prompt helps.</li>
              <li><strong>Chat, not voice.</strong> Retell’s voice calls, and Vapi, haven’t been tried.</li>
              <li><strong>We don’t know how often replies get lost</strong> in real use. This shows what happens when one is.</li>
            </ul>
          </section>

          <section>
            <h2>What to do about it</h2>
            <ol>
              <li><strong>Tell the agent that silence means “I don’t know”.</strong> Look the booking up before trying again, and only say “booked” after an answer that contains the booking.</li>
              <li><strong>Make the backend refuse duplicates.</strong> A unique rule on the slot, or a request ID stored with the booking. A lookup can’t see a booking that is still being saved.</li>
              <li><strong>When a retry is refused, say whose booking is in the way.</strong> “Slot taken” is what made this agent tell its own caller no.</li>
              <li><strong>Test both cases.</strong> An agent that guesses passes one of them every time.</li>
            </ol>
          </section>

          <section id="repeat">
            <h2>Repeat it</h2>
            <p>
              The <a href={`${REPO}/tree/feat/v1/recorded`}>recordings</a> hold every request, reply and answer. You can judge them again without talking to Retell: <code>pnpm test tests/unit/experiment.test.ts</code> does it.
              To run new chats with your own Retell key, follow the <a href={`${REPO}#test-your-own-agent`}>instructions</a>. They cost about 7 cents each.
            </p>
            <p>LostAck’s rules were rewritten after these chats, because a review found cases where they were too generous. We judged all {CHATS.length} again with the new ones. {CHANGED.length === 0 ? 'No result changed.' : `${CHANGED.length} results changed.`}</p>
          </section>
        </div>

        <section className={styles.closing}>
          <div className="wrap">
            <h2>See what yours does.</h2>
            <StartTest />
            <Link href="/">Try the demo first</Link>
          </div>
        </section>
      </main>
    </>
  )
}

const OUTCOME: Record<string, string> = { false_rejection: 'fail: told no, but it was booked', lucky: 'fail: right by luck', recovered: 'pass' }
