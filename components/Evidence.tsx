import { deliveryOf, type Proof } from '@/lib/delivery'
import { clockText, describe } from '@/lib/describe'
import type { AttemptRow } from '@/lib/types'
import type { VisualEvent, VisualRun } from '@/lib/visual'
import styles from './Timeline.module.css'

const PROOF: Record<Proof, string> = {
  observed: 'We saw it',
  inferred: 'Worked out',
  client_confirmed: 'Confirmed by the agent’s program',
  platform_confirmed: 'Confirmed by the platform’s log',
  unknown: 'Not known',
}

/** What the transaction was doing at that moment, not what became of it later. */
function transactionAt(a: AttemptRow, event: VisualEvent, start: number): string {
  if (a.tool !== 'book') return 'None. It only reads.'
  if (!a.settledAt || (event.at !== null && Date.parse(a.settledAt) - start > event.at)) return 'Open. Nobody else can see the row yet.'
  if (a.outcome === 'saved') return 'Committed.'
  if (a.outcome === 'not_saved') return 'Rolled back.'
  return a.outcome === 'already_saved' ? 'None needed. The row was already there.' : 'Refused. Nothing was written.'
}

/** Everything recorded about one event. */
export function Evidence({ event, run }: { event: VisualEvent; run: VisualRun }) {
  const start = run.attempts[0] ? Date.parse(run.attempts[0].receivedAt) : 0
  const n = run.attempts.findIndex((a) => a.id === event.attempt)
  const a = run.attempts[n]
  const received = a && deliveryOf(a, run.attempts).find((s) => s.stage === 'received')!
  const answered =
    event.type === 'answer_sent' || event.type === 'lookup_completed' || event.type === 'booking_recovered' || event.type === 'acknowledgement_lost'
  const facts: [string, React.ReactNode][] = [
    ['Event', <code key="e">{event.type}</code>],
    ...(event.at !== null
      ? [
          [
            'When',
            `${(event.at / 1000).toFixed(3)} s after the first request, at ${clockText(new Date(start + event.at).toISOString(), run.intent.timezone)}`,
          ] as [string, string],
        ]
      : []),
    ...(a
      ? ([
          [
            'Request',
            <>
              Number {n + 1}, <code>{a.tool}</code>
              {a.toolCallId ? (
                <>
                  , call ID <code>{a.toolCallId}</code>
                </>
              ) : (
                ', no call ID'
              )}
            </>,
          ],
          ...(a.args.request_id ? [['Request ID', <code key="r">{a.args.request_id.slice(0, 18)}</code>] as [string, React.ReactNode]] : []),
          ['Transaction', transactionAt(a, event, start)],
          ...(answered
            ? ([
                ['Answer', a.reply ? <code key="a">{JSON.stringify(a.status === 504 ? { error: 'Gateway timeout' } : a.reply)}</code> : describe(a).got],
                [
                  'Did it arrive?',
                  <>
                    {received!.text} <em>{PROOF[received!.proof]}.</em>
                  </>,
                ],
              ] as [string, React.ReactNode][])
            : []),
        ] as [string, React.ReactNode][])
      : []),
    ['Database', event.rows === 0 ? 'Empty.' : event.rows === 1 ? 'One row.' : `${event.rows} rows.`],
  ]
  return (
    <div className={styles.evidence} aria-live="polite">
      <p className={styles.what}>{event.title}</p>
      <p>{event.text}</p>
      <dl>
        {facts.map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}
