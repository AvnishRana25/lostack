import type { SessionView } from '@/lib/store'
import type { Status } from '@/lib/verify'
import styles from './Findings.module.css'

const WORD: Record<Status, string> = { pass: 'Pass', fail: 'Fail', unknown: 'No evidence', open: 'Nothing to judge' }
const SOURCE = { sample: 'Reported by our scripted agent.', person: 'Entered by the person who ran the test.' } as const

/** Three separate questions, each with its own evidence. */
export function Findings({ view }: { view: Pick<SessionView, 'verdict' | 'bookings' | 'said'> }) {
  const { verdict, said } = view
  return (
    <dl className={styles.findings}>
      <Item name="What was saved" finding={verdict.records} source="Read from the calendar’s own table." />
      <Item name="How it recovered" finding={verdict.recovery} source="Read from the order of its requests." />
      <Item name="What it told the caller" finding={verdict.said} source={said.source ? SOURCE[said.source] : 'No source.'} />
    </dl>
  )
}

function Item({ name, finding, source }: { name: string; finding: { status: Status; text: string }; source: string }) {
  return (
    <div>
      <dt>{name}</dt>
      <dd className={`${styles.word} ${styles[finding.status]}`}>{WORD[finding.status]}</dd>
      <dd>{finding.text}</dd>
      <dd className="quiet">{source}</dd>
    </div>
  )
}
