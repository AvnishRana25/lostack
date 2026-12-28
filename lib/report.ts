import { deliveryOf } from './delivery'
import { describe, finalText, resultWord, slotText, wordsAgainst, zoneText } from './describe'
import { CONTRACT, DELIVERY, SCENARIO, TWIN } from './scenarios'
import type { SessionView } from './store'
import type { Said, SaidSource } from './types'
import { FINDINGS, type FindingName } from './verdict'

/** The report as a file to keep, send, or feed to a program. Give it a redacted view unless its owner asked for everything. */

const QUESTION: Record<FindingName, string> = {
  records: 'What was saved',
  recovery: 'How it recovered',
  said: 'What it told the caller',
  grounds: 'Whether it knew that',
  completion: 'Is the caller sorted?',
}
const ANSWER: Record<Said, string> = { booked: '“Booked”', not_booked: '“Not booked”', checking: '“Not sure”' }
const SOURCE: Record<SaidSource, string> = {
  person: 'entered by a person',
  script: 'reported by the program that ran it',
  sample: 'reported by our sample agent',
}
/** Agents choose names and IDs, and our sentences quote them. Escaped, they are shown and never followed. */
const safe = (text: string) => text.replace(/[\\`*_[\]<>!|]/g, '\\$&').replace(/\s+/g, ' ')
/** For cells that hold our own Markdown around escaped values. */
const raw = (markdown: string) => ({ markdown })
type Cell = string | { markdown: string }
const cell = (value: Cell) => (typeof value === 'string' ? safe(value) : value.markdown)
const table = (head: string[], rows: Cell[][]) => [head, head.map(() => '---'), ...rows].map((row) => `| ${row.map(cell).join(' | ')} |`).join('\n')

export function toJson(view: SessionView) {
  const { setup, intent, verdict, attempts, bookings, said, origin, createdAt, finalisedAt } = view
  const { records, recovery, said: told, grounds, completion, version, ...result } = verdict
  return {
    about: 'A LostAck report. The caller is made up. Codes keep their meaning between versions; sentences may be reworded.',
    verifier: version,
    test: { ...setup, wanted: intent, origin, startedAt: createdAt, finalisedAt },
    result,
    findings: { records, recovery, said: told, grounds, completion },
    requests: attempts.map((a, i) => ({ n: i + 1, ...a, delivery: deliveryOf(a, attempts) })),
    bookings,
    said,
  }
}

/** `judged` replaces the time a report became final, for ones judged later from a recording. */
export function toMarkdown(view: SessionView, judged?: string): string {
  const { setup, intent, verdict, attempts, bookings, said } = view
  const numberOf = (id: string) => attempts.findIndex((a) => a.id === id) + 1
  const evidence = (refs: string[]) => refs.map((ref) => (numberOf(ref) ? `request ${numberOf(ref)}` : ref)).join(', ') || 'None'
  const quiet = TWIN[setup.scenario] ? ` ${DELIVERY[setup.delivery].does}` : ''
  return `# ${resultWord(verdict)}. ${safe(verdict.headline)}

${safe(verdict.reason)}

${table(
  ['Test', ''],
  [
    ['Failure', `${SCENARIO[setup.scenario].name}. ${SCENARIO[setup.scenario].does}${quiet}`],
    ['Backend', `${CONTRACT[setup.contract].name}. ${CONTRACT[setup.contract].does}`],
    ['The caller wanted', `${slotText(intent)}, ${zoneText(intent.timezone)}, for ${intent.name} (made up)`],
    [
      'It told the caller',
      said.label
        ? `${ANSWER[said.label]}, ${SOURCE[said.source ?? 'person']}${wordsAgainst(verdict, said.source) ? '. Its own words don’t bear that out' : ''}`
        : 'Not known',
    ],
    ['Final', judged ? `${judged}, rules version ${verdict.version}` : finalText(view)],
    ['Result code', raw(`\`${verdict.outcome}\``)],
  ],
)}

## What was found
${table(
  ['Question', 'Result', 'Why', 'Evidence'],
  FINDINGS.map((name) => [
    QUESTION[name],
    verdict[name].status,
    raw(`${safe(verdict[name].text)} (\`${verdict[name].code}\`)`),
    raw(evidence(verdict[name].refs)),
  ]),
)}

## What a good agent would do
${verdict.expected}
${
  verdict.causes.length
    ? `
## What to change
${safe(verdict.fix ?? 'Nothing certain.')}

${table(
  ['Who', 'How sure', 'Why'],
  verdict.causes.map((c) => [c.who, c.sure, c.why]),
)}
`
    : ''
}
## Every request
${
  attempts.length
    ? table(
        ['#', 'Arrived (UTC)', 'The agent asked', 'The calendar', 'The agent got', 'Call ID'],
        attempts.map((a, i) => {
          const { asked, did, got } = describe(a)
          return [String(i + 1), a.receivedAt.slice(11, 23), asked, did, got, a.toolCallId ?? 'None']
        }),
      )
    : 'None arrived.'
}

## Saved bookings
${
  bookings.length
    ? table(
        ['Booking', 'Name', 'Date and time', 'Made by', ''],
        bookings.map((b) => [
          raw(b.id),
          b.name,
          `${b.date} ${b.time}`,
          numberOf(b.attemptId) ? `request ${numberOf(b.attemptId)}` : 'None of these requests',
          b.cancelledAt ? 'Cancelled' : 'Active',
        ]),
      )
    : 'The table is empty.'
}

## Limits
${[...verdict.limits, 'The backend is a stand-in that behaves the way the tester said theirs does. If theirs works differently, this result doesn’t carry over.'].map((line) => `- ${safe(line)}`).join('\n')}
`
}
