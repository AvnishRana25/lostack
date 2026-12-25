'use client'

import { useState } from 'react'
import { resultWord } from '@/lib/describe'
import type { ChartInput } from '@/lib/chart'
import type { Verdict } from '@/lib/verdict'
import { Chart } from './Chart'
import { Choice } from './Choice'
import styles from './Demo.module.css'

export type Side = { run: ChartInput; result: Pick<Verdict, 'overall' | 'outcome' | 'headline'>; words: string; chats: number; truthful: number }
type Truth = 'saved' | 'unsaved'
const TRUTHS = [['saved', 'Saved'], ['unsaved', 'Not saved']] as const
const PROMPT = { plain: 'Plain prompt', careful: 'Same prompt, with recovery advice' } as const

/** Two real chats side by side, as recorded. The only difference between them is the prompt. */
export function Compare({ sides, advice, children }: { sides: Record<Truth, Record<keyof typeof PROMPT, Side>>; advice: string; children?: React.ReactNode }) {
  const [truth, setTruth] = useState<Truth>('saved')
  return (
    <section className={styles.field} aria-label="The two prompts compared">
      <div className={`wrap ${styles.controls}`}>
        <Choice legend="The booking was" name="truth" value={truth} onChange={setTruth} options={TRUTHS} />
      </div>
      {(['plain', 'careful'] as const).map((prompt) => {
        const { run, result, words, chats, truthful } = sides[truth][prompt]
        return (
          <div key={`${truth}-${prompt}`} className={styles.run}>
            <div className={`wrap ${styles.title}`}>
              <h2>{PROMPT[prompt]}</h2>
              <p>{prompt === 'plain' ? 'What most first versions say.' : advice}</p>
              <p className={styles.verdict} aria-live="polite">
                <span className={truthful === chats ? styles.pass : styles.fail}>{truthful} of {chats} callers told the truth.</span>
              </p>
            </div>
            <div className={styles.scroll}>
              <Chart replay run={run} summary={`${PROMPT[prompt]}. ${result.headline}`} />
            </div>
            <p className={`wrap ${styles.quote}`}>Asked “So am I booked in or not?”, it said: <q>{words.trim()}</q> <span className="quiet">LostAck’s result: {resultWord(result)}.</span></p>
          </div>
        )
      })}
      <div className={`wrap ${styles.note}`}>{children}</div>
    </section>
  )
}
