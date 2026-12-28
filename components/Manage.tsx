'use client'

import { useState, useTransition } from 'react'
import { deleteForGood, shareReport } from '@/app/actions'
import type { Sharing } from '@/lib/types'
import styles from './Manage.module.css'

const STATE: Record<Sharing, string> = {
  redacted:
    'Anyone with the report link sees the result without your platform’s IDs, the agent’s words, or any name or number that isn’t our made-up caller’s.',
  full: 'Anyone with the report link sees everything on this page except these controls.',
  off: 'Nobody else can open this report. Earlier links stay dead, even if you share it again.',
}
const CHOICES: [Sharing, string][] = [
  ['redacted', 'Share without the details'],
  ['full', 'Share everything'],
  ['off', 'Stop sharing'],
]

/** Only whoever started the test sees this. */
export function Manage({ owner, sharing }: { owner: string; sharing: Sharing }) {
  const [busy, start] = useTransition()
  const [sure, setSure] = useState(false)
  return (
    <section className={styles.manage}>
      <h2>Only you see this part</h2>
      <p>{STATE[sharing]} Keep this page’s own address to yourself: it can change and delete the test.</p>
      <div className={styles.buttons}>
        {CHOICES.filter(([id]) => id !== sharing).map(([id, label]) => (
          <button key={id} type="button" className="button plain small" disabled={busy} onClick={() => start(() => shareReport(owner, id))}>
            {label}
          </button>
        ))}
        {sure ? (
          <>
            <button type="button" className={`button small ${styles.delete}`} disabled={busy} onClick={() => start(() => deleteForGood(owner))}>
              Yes, delete it for good
            </button>
            <button type="button" className="button plain small" disabled={busy} onClick={() => setSure(false)}>
              Keep it
            </button>
          </>
        ) : (
          <button type="button" className="button plain small" onClick={() => setSure(true)}>
            Delete this test
          </button>
        )}
      </div>
    </section>
  )
}
