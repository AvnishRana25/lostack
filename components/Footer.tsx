import Link from 'next/link'
import { ARCHITECTURE, GUIDE, REPO } from '@/lib/links'
import { COMMIT, COMMIT_URL } from '@/lib/revision'
import { version } from '@/package.json'
import styles from './Footer.module.css'
import { Mark } from './Mark'

export function Footer() {
  return (
    <footer className={`dark deep ${styles.footer}`}>
      <div className={`wrap ${styles.row}`}>
        <Link href="/" className={styles.mark}>
          <Mark size={22} />
          LostAck
        </Link>
        <nav aria-label="Footer">
          <Link href="/retell">Case study</Link>
          <a href={GUIDE}>Documentation</a>
          <a href={ARCHITECTURE}>How it works</a>
          <a href={REPO}>GitHub</a>
          <a href={`${REPO}/issues`}>Report a problem</a>
        </nav>
        <p>
          Open source, MIT licence. Every caller here is made up. Version {version}
          {COMMIT && (
            <>
              , built from <a href={COMMIT_URL!}>{COMMIT.slice(0, 7)}</a>
            </>
          )}
          .
        </p>
      </div>
    </footer>
  )
}
