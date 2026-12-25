import Link from 'next/link'
import styles from './Header.module.css'

export function Header({ onYellow = false, children }: { onYellow?: boolean; children?: React.ReactNode }) {
  return (
    <header className={onYellow ? `${styles.header} ${styles.yellow}` : styles.header}>
      <div className={`wrap ${styles.row}`}>
        <Link href="/" className={styles.mark}>
          <svg viewBox="0 0 30 24" width="30" height="24" aria-hidden="true">
            <path d="M2 4h26M2 20h26" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
            <path d="M9 20l5.4-7.4" stroke="var(--red)" strokeWidth="3" strokeLinecap="round" />
            <circle cx="15.4" cy="11.2" r="2.8" fill="var(--red)" />
          </svg>
          LostAck
        </Link>
        <nav className={styles.nav} aria-label="Main">{children}</nav>
      </div>
    </header>
  )
}
