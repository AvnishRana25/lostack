import { Header } from '@/components/Header'
import { StartTest } from '@/components/StartTest'
import styles from './message.module.css'

export default function NotFound() {
  return (
    <>
      <Header />
      <main className={`wrap ${styles.message}`}>
        <h1>There’s no test here.</h1>
        <p>The link may be incomplete, or the test may have been deleted. Tests are deleted after 7 days.</p>
        <StartTest />
      </main>
    </>
  )
}
