import { clockText, describe } from '@/lib/describe'
import type { AttemptRow } from '@/lib/types'
import styles from './Requests.module.css'

export function Requests({ attempts, timezone }: { attempts: readonly AttemptRow[]; timezone: string }) {
  return (
    <table className={`${styles.table} ${styles.requests}`}>
      <caption className="sr">Every request the calendar received, in order</caption>
      <thead>
        <tr>
          <th scope="col">Request</th>
          <th scope="col">Your agent asked</th>
          <th scope="col">The calendar</th>
          <th scope="col">Your agent got</th>
        </tr>
      </thead>
      <tbody>
        {attempts.map((attempt, i) => {
          const { asked, did, got, trouble } = describe(attempt)
          const earlier = attempt.toolCallId ? attempts.findIndex((a) => a.toolCallId === attempt.toolCallId) : i
          return (
            <tr key={attempt.id}>
              <td data-label="Request">
                {i + 1}
                <small>
                  <time dateTime={attempt.receivedAt}>{clockText(attempt.receivedAt, timezone)}</time>
                </small>
              </td>
              <td>
                {asked}
                {attempt.toolCallId && <small>{earlier < i ? `Same call ID as request ${earlier + 1}` : `Call ID ${attempt.toolCallId}`}</small>}
              </td>
              <td data-label="Calendar">{did}</td>
              <td data-label="Agent got" className={trouble ? styles.trouble : undefined}>
                {got}
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}
