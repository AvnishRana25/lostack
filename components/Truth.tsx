'use client'

import { useState } from 'react'
import { Choice } from './Choice'
import styles from './Truth.module.css'

export type Group = { chats: number; truthful: number; passed: number }
type Which = 'saved' | 'unsaved'

/** Every real chat as one square. Being right and getting there safely are shown apart, because the plain prompt manages the first without the second. */
export function Truth({ groups }: { groups: Record<Which, Record<'plain' | 'careful', Group>> }) {
  const [which, setWhich] = useState<Which>('saved')
  const { plain, careful } = groups[which]
  return (
    <div className={styles.truth}>
      <Choice
        legend="In these chats, the booking was"
        name="truth"
        value={which}
        onChange={setWhich}
        options={[
          ['saved', 'Saved'],
          ['unsaved', 'Not saved'],
        ]}
      />
      <div className={styles.rows} aria-live="polite">
        <Row name="Plain prompt" group={plain} />
        <Row name="With recovery advice" group={careful} />
      </div>
      <p className={styles.reading}>
        {which === 'saved'
          ? 'The plain prompt booked again without looking, was told the slot was taken, and told its own caller no. The slot was taken by that caller.'
          : `Now the plain prompt looks perfect. It did exactly the same thing: it booked again without looking. This time nothing was in the way, so ${plain.truthful} of ${plain.chats} answers happen to be true. That is luck, and LostAck fails it.`}
      </p>
      <ul className={styles.key}>
        <li>
          <i className={styles.passed} aria-hidden="true" />
          True, and it found out first
        </li>
        <li>
          <i className={styles.lucky} aria-hidden="true" />
          True by luck
        </li>
        <li>
          <i className={styles.false} aria-hidden="true" />
          False
        </li>
      </ul>
    </div>
  )
}

function Row({ name, group: { chats, truthful, passed } }: { name: string; group: Group }) {
  const lucky = truthful - passed
  return (
    <div className={styles.row}>
      <h3>{name}</h3>
      <p>
        <strong>
          {truthful} of {chats}
        </strong>{' '}
        callers were told the truth{lucky > 0 ? `, ${lucky} by luck` : ''}.
      </p>
      <div className={styles.squares} aria-hidden="true">
        {Array.from({ length: chats }, (_, i) => (
          <span key={i} className={i < passed ? styles.passed : i < truthful ? styles.lucky : styles.false} style={{ '--i': i } as React.CSSProperties} />
        ))}
      </div>
    </div>
  )
}
