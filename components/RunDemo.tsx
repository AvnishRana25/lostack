'use client'

export const RUN_DEMO = 'lostack:run-demo'
export const RUN_RACE = 'lostack:run-race'
const STARTS = { demo: RUN_DEMO, race: RUN_RACE }

type Props = { className?: string; children?: React.ReactNode; what?: keyof typeof STARTS }

/** Goes to the demo, or to the database race, and starts it. Without JavaScript it's a link to the recorded one. */
export function RunDemo({ className = 'button signal', what = 'demo', children = 'Run live demo' }: Props) {
  return (
    <a href={`#${what}`} className={className} onClick={() => window.dispatchEvent(new Event(STARTS[what]))}>
      {children}
    </a>
  )
}
