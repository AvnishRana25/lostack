'use client'

import { useState } from 'react'
import { resultWord } from '@/lib/describe'
import type { ChartInput } from '@/lib/chart'
import type { Verdict } from '@/lib/verdict'
import { Choice } from './Choice'
import styles from './Compare.module.css'
import { Timeline } from './Timeline'

type Prompt = 'plain' | 'careful'
type Truth = 'saved' | 'unsaved'
export type Side = { run: ChartInput; result: Pick<Verdict, 'overall' | 'outcome' | 'headline'>; words: string; chats: number; truthful: number }
const PROMPT = { plain: 'Plain prompt', careful: 'With recovery advice' } as const

/** Two real chats, as recorded. The only difference between them is the prompt. */
export function Compare({ sides }: { sides: Record<Truth, Record<Prompt, Side>> }) {
  const [truth, setTruth] = useState<Truth>('saved')
  const [prompt, setPrompt] = useState<Prompt>('plain')
  const { run, result } = sides[truth][prompt]
  return (
    <div className={styles.compare}>
      <Choice
        legend="The booking was"
        name="truth"
        value={truth}
        onChange={setTruth}
        options={[
          ['saved', 'Saved'],
          ['unsaved', 'Not saved'],
        ]}
      />
      <div className={styles.sides} role="group" aria-label="Which prompt to look at">
        {(['plain', 'careful'] as const).map((id) => {
          const { words, chats, truthful, result: verdict } = sides[truth][id]
          return (
            <button key={id} type="button" aria-pressed={prompt === id} onClick={() => setPrompt(id)}>
              <span className={styles.name}>{PROMPT[id]}</span>
              <span className={truthful === chats ? styles.good : styles.bad}>
                {truthful} of {chats} callers told the truth.
              </span>
              <q>{words.trim()}</q>
              <span className={styles.verdict}>
                LostAck’s result: {resultWord(verdict)}.{verdict.outcome === 'lucky' ? ' Right, but only by luck.' : ''}
              </span>
            </button>
          )
        })}
      </div>
      <Timeline key={`${truth}-${prompt}`} run={{ ...run, verdict: result }} summary={`${PROMPT[prompt]}. ${result.headline} Every event is listed below.`} />
    </div>
  )
}
