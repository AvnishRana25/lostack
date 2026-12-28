import { Header } from '@/components/Header'
import styles from '../message.module.css'

export default function Busy() {
  return (
    <>
      <Header tone="dark" />
      <main id="main" className="dark">
        <div className={`wrap ${styles.message}`}>
          <h1>That’s a lot of tests.</h1>
          <p>
            Too many have been started from your connection, or by everyone together. Wait a minute, then go back and try again. If that doesn’t help, try
            tomorrow.
          </p>
        </div>
      </main>
    </>
  )
}
