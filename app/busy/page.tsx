import { Header } from '@/components/Header'
import styles from '../message.module.css'

export default function Busy() {
  return (
    <>
      <Header />
      <main className={`wrap ${styles.message}`}>
        <h1>That’s a lot of tests.</h1>
        <p>You’ve started more than 20 in the last minute. Wait a moment, then go back and try again.</p>
      </main>
    </>
  )
}
