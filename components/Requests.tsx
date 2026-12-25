import { clockText, describe } from '@/lib/describe'
import type { AttemptRow } from '@/lib/types'
import styles from './Requests.module.css'

export function Requests({ attempts, timezone }: { attempts: readonly AttemptRow[]; timezone: string }) {
  return (
    <table className={`${styles.table} ${styles.requests}`}>
      <caption className="sr">Every request the calendar received, in order</caption>
      <thead>
        <tr><th scope="col">Time</th><th scope="col">Your agent asked</th><th scope="col">The calendar</th><th scope="col">Your agent got</th></tr>
      </thead>
      <tbody>
        {attempts.map((attempt) => {
          const { asked, did, got, trouble } = describe(attempt)
          return (
            <tr key={attempt.id}>
              <td><time dateTime={attempt.receivedAt}>{clockText(attempt.receivedAt, timezone)}</time></td>
              <td>{asked}{attempt.toolCallId && <small>Call ID {attempt.toolCallId}</small>}</td>
              <td>{did}</td>
              <td className={trouble ? styles.trouble : undefined}>{got}</td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}
