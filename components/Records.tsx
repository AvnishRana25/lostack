import type { AttemptRow, BookingRow } from '@/lib/types'
import styles from './Requests.module.css'

/** The rows themselves, so nobody has to take our word for the result, and the request that made each one. */
export function Records({ bookings, attempts }: { bookings: readonly BookingRow[]; attempts: readonly AttemptRow[] }) {
  if (bookings.length === 0) return <p>The table is empty.</p>
  return (
    <table className={`${styles.table} ${styles.records}`}>
      <caption className="sr">Rows in the calendar’s bookings table</caption>
      <thead>
        <tr>
          <th scope="col">Booking</th>
          <th scope="col">Name</th>
          <th scope="col">Date and time</th>
          <th scope="col">Made by</th>
        </tr>
      </thead>
      <tbody>
        {bookings.map((b) => {
          const by = attempts.findIndex((a) => a.id === b.attemptId) + 1
          return (
            <tr key={b.id}>
              <td>
                <code>{b.id}</code>
              </td>
              <td>{b.name}</td>
              <td>
                {b.date} at {b.time}
                {b.cancelledAt ? ', cancelled' : ''}
              </td>
              <td data-label="Made by">{by ? `request ${by}` : 'none of these requests'}</td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}
