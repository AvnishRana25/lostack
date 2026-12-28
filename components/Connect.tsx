'use client'

import { useTransition } from 'react'
import { setChecking, setSecret } from '@/app/actions'
import { goneAt } from '@/lib/evidence'
import { AGENT_TIMEOUT_SECONDS } from '@/lib/scenarios'
import { SECRET_HEADER } from '@/lib/secret'
import type { SessionView } from '@/lib/store'
import { TOOLS } from '@/lib/types'
import styles from './Connect.module.css'

type Step = { done: boolean; name: React.ReactNode; note: string }

/** What has been shown to work, and what hasn't. Only things that really arrived count. */
function stepsOf({ attempts, connections, secretHeader }: SessionView): Step[] {
  const checks = Object.values(connections)
  const arrived = checks.length > 0 || attempts.length > 0
  const hasIds = checks.some((c) => c.hasIds) || attempts.some((a) => a.toolCallId || a.conversationId)
  const plain = arrived && [...checks, ...attempts].every((c) => c.platform === 'http')
  return [
    ...TOOLS.map((tool) => {
      const seen = connections[tool] ?? attempts.find((a) => a.tool === tool)
      return { done: Boolean(seen), name: <code>{tool}</code>, note: seen ? 'Reached LostAck.' : 'Nothing has arrived yet.' }
    }),
    {
      done: hasIds,
      name: 'Call IDs',
      note: hasIds
        ? 'Your platform sends them.'
        : plain
          ? 'None in these requests. Without them, a retry by your platform looks the same as one by your agent.'
          : 'Not known yet.',
    },
    ...(secretHeader ? [{ done: arrived, name: 'Secret header', note: arrived ? 'Every call carried it.' : 'Calls without it are refused.' }] : []),
    {
      done: attempts.some(goneAt),
      name: 'Timeout',
      note: attempts.some(goneAt)
        ? 'It stopped waiting, as it should.'
        : `Set it to ${AGENT_TIMEOUT_SECONDS} seconds. The first silence shows whether it works.`,
    },
  ]
}

export function Connect({ owner, view, onError }: { owner: string; view: SessionView; onError: (message: string) => void }) {
  const [busy, start] = useTransition()
  const started = view.attempts.length > 0
  const steps = stepsOf(view)
  const act = (change: () => Promise<{ error?: string }>) => start(async () => onError((await change()).error ?? ''))
  return (
    <div className={styles.connect}>
      <ul className={styles.steps}>
        {steps.map(({ done, name, note }, i) => (
          <li key={i} className={done ? styles.done : undefined}>
            <span className={styles.mark} aria-hidden="true">
              {done ? '✓' : ''}
            </span>
            <span>
              <strong>{name}</strong>
              <span className="sr">{done ? ', shown to work' : ', not shown yet'}</span> {note}
            </span>
          </li>
        ))}
      </ul>
      {!started && (
        <>
          <p className="quiet" role="status">
            {view.probing
              ? 'Checking. Make your agent, or its test button, call any action now. Nothing is booked, and nothing counts towards the result.'
              : 'Not sure it’s wired up? Check first. It doesn’t use up the test.'}
          </p>
          <div className={styles.buttons}>
            <button type="button" className="button plain small" disabled={busy} onClick={() => act(() => setChecking(owner, !view.probing))}>
              {view.probing ? 'Stop checking and start the test' : 'Check the connection'}
            </button>
            <button type="button" className="button plain small" disabled={busy} onClick={() => act(() => setSecret(owner, !view.secretHeader))}>
              {view.secretHeader ? `Stop asking for ${SECRET_HEADER}` : 'Add a secret header'}
            </button>
          </div>
        </>
      )}
    </div>
  )
}
