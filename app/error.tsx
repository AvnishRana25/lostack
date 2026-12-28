'use client'

import styles from './message.module.css'

export default function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <main id="main" className="dark">
      <div className={`wrap ${styles.message}`}>
        <h1>LostAck couldn’t load this.</h1>
        <p>The problem is on our side, not with your agent. Anything already recorded is safe.</p>
        <button className="button signal" onClick={reset}>
          Try again
        </button>
      </div>
    </main>
  )
}
