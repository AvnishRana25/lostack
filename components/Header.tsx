'use client'

import Link from 'next/link'
import { useEffect, useId, useRef, useState } from 'react'
import { GUIDE, REPO } from '@/lib/links'
import styles from './Header.module.css'
import { Mark } from './Mark'
import { StartTest } from './StartTest'

const LINKS = [
  ['/#demo', 'Demo'],
  ['/retell', 'Case study'],
  [GUIDE, 'Documentation'],
  [REPO, 'GitHub'],
] as const

/** Stays at the top. It gets a ground of its own once the page has moved under it. */
export function Header({ tone = 'light' }: { tone?: 'light' | 'dark' }) {
  const [open, setOpen] = useState(false)
  const menu = useId()
  const toggle = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    const close = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setOpen(false)
      toggle.current?.focus()
    }
    document.addEventListener('keydown', close)
    return () => document.removeEventListener('keydown', close)
  }, [open])

  const links = LINKS.map(([href, name]) => (
    <Link key={name} href={href} onClick={() => setOpen(false)}>
      {name}
    </Link>
  ))
  return (
    <header className={`${tone} ${styles.header}`} data-open={open}>
      <div className={`wrap ${styles.row}`}>
        <Link href="/" className={styles.mark}>
          <Mark />
          LostAck
        </Link>
        <nav className={styles.nav} aria-label="Main">
          {links}
        </nav>
        <div className={styles.action}>
          <StartTest className="button plain small" />
        </div>
        <button ref={toggle} type="button" className={styles.toggle} aria-expanded={open} aria-controls={menu} onClick={() => setOpen(!open)}>
          <span className="sr">Menu</span>
          <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
            <path d="M3 8.5h18" />
            <path d="M3 15.5h18" />
          </svg>
        </button>
      </div>
      <div id={menu} className={styles.menu} hidden={!open}>
        <nav className="wrap" aria-label="Menu">
          {links}
          <StartTest className="button signal" />
        </nav>
      </div>
    </header>
  )
}
