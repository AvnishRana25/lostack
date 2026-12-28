import type { Metadata } from 'next'
import { Header } from '@/components/Header'
import { StartTest } from '@/components/StartTest'
import styles from '../message.module.css'

export const metadata: Metadata = { title: 'Test deleted', robots: { index: false } }

export default function Deleted() {
  return (
    <>
      <Header tone="dark" />
      <main id="main" className="dark">
        <div className={`wrap ${styles.message}`}>
          <h1>That test is gone.</h1>
          <p>Its requests, bookings and report were deleted just now. Any link to the report has stopped working.</p>
          <StartTest className="button signal" />
        </div>
      </main>
    </>
  )
}
