import { Header } from './Header'
import { Manage } from './Manage'
import { StartTest } from './StartTest'
import styles from '@/app/message.module.css'

/** A test nobody finished within a day. Its links have stopped working, but its owner can still delete it. */
export function Expired({ owner }: { owner: string }) {
  return (
    <>
      <Header tone="dark" />
      <main id="main" className="dark">
        <div className={`wrap ${styles.message}`}>
          <h1>This test has expired.</h1>
          <p>A test takes calls for one day. This one was never finished, so it has no result. It will be deleted a week after it began.</p>
          <StartTest label="Start a new test" />
          <Manage owner={owner} sharing="off" />
        </div>
      </main>
    </>
  )
}
