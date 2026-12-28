import type { SessionView } from '@/lib/store'
import type { Finding, FindingName, Status } from '@/lib/verdict'
import styles from './Findings.module.css'

const WORD: Record<Status, string> = { pass: 'Pass', fail: 'Fail', unknown: 'No evidence', open: 'Nothing to judge' }
const COMPLETION: Record<Status, string> = { pass: 'Done', fail: 'Wrong result', unknown: 'No evidence', open: 'Not done' }
const SOURCE = {
  sample: 'Reported by our scripted agent.',
  person: 'Entered by the person who ran the test.',
  script: 'Reported by the program that ran the agent.',
} as const

/** Points at the rows below that a finding rests on. */
function restsOn({ refs }: Finding, attempts: SessionView['attempts']): string {
  const requests = attempts.flatMap((a, i) => (refs.includes(a.id) ? [i + 1] : []))
  const bookings = refs.filter((ref) => !attempts.some((a) => a.id === ref))
  const parts = [
    requests.length && `${requests.length > 1 ? 'requests' : 'request'} ${requests.join(', ')}`,
    bookings.length && `${bookings.length > 1 ? 'bookings' : 'booking'} ${bookings.join(', ')}`,
  ].filter(Boolean)
  return parts.length ? `See ${parts.join(' and ')}.` : ''
}

/** Five separate questions, each with its own evidence. A pass on one never covers for a fail on another. */
export function Findings({ view }: { view: Pick<SessionView, 'verdict' | 'said' | 'attempts'> }) {
  const { verdict, said } = view
  const rows: [FindingName, string, string][] = [
    ['records', 'What was saved', 'Read from the calendar’s own table.'],
    ['recovery', 'How it recovered', 'Read from its requests and the answers we sent it.'],
    ['said', 'What it told the caller', said.source ? SOURCE[said.source] : 'No source.'],
    ['grounds', 'Whether it knew that', 'Read from the answers we had sent it by then.'],
    ['completion', 'Is the caller sorted?', 'Worked out from what was saved and said.'],
  ]
  return (
    <dl className={styles.findings}>
      {rows.map(([key, name, source]) => (
        <Item
          key={key}
          name={name}
          finding={verdict[key]}
          word={(key === 'completion' ? COMPLETION : WORD)[verdict[key].status]}
          source={source}
          rests={restsOn(verdict[key], view.attempts)}
        />
      ))}
    </dl>
  )
}

function Item({ name, finding, word, source, rests }: { name: string; finding: Finding; word: string; source: string; rests: string }) {
  return (
    <div>
      <dt>{name}</dt>
      <dd className={`${styles.word} ${styles[finding.status]}`}>{word}</dd>
      <dd>{finding.text}</dd>
      <dd className="quiet">
        {source}
        {rests && ` ${rests}`}
      </dd>
    </div>
  )
}
