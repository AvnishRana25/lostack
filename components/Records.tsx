import type { BookingRow } from '@/lib/types'
import styles from './Requests.module.css'

/** The rows themselves, so nobody has to take our word for the result. */
export function Records({ bookings }: { bookings: readonly BookingRow[] }) {
  if (bookings.length === 0) return <p>The table is empty.</p>
  return (
    <table className={styles.table}>
      <caption className="sr">Rows in the calendar’s bookings table</caption>
      <thead><tr><th scope="col">Booking</th><th scope="col">Name</th><th scope="col">Date and time</th></tr></thead>
      <tbody>
        {bookings.map((b) => (
          <tr key={b.id}>
            <td><code>{b.id}</code></td>
            <td>{b.name}</td>
            <td>{b.date} at {b.time}{b.cancelledAt ? ', cancelled' : ''}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
