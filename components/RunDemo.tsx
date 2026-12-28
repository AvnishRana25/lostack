'use client'

export const RUN_DEMO = 'lostack:run-demo'

/** Goes to the demo and starts it. Without JavaScript it's a link to the recorded one. */
export function RunDemo({ className = 'button signal', children = 'Run live demo' }: { className?: string; children?: React.ReactNode }) {
  return (
    <a href="#demo" className={className} onClick={() => window.dispatchEvent(new Event(RUN_DEMO))}>
      {children}
    </a>
  )
}
