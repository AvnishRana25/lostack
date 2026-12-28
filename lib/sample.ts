import { example } from './experiment'
import { redact } from './redact'
import { toMarkdown } from './report'
import type { SessionView } from './store'
import { verify } from './verify'

/** The first chat in the recording, as its owner would send it to a client. */
export function sampleReport(): string {
  const { evidence } = example('plain', 'saved_no_reply')
  const view: SessionView = {
    ...evidence,
    attempts: [...evidence.attempts],
    bookings: [...evidence.bookings],
    verdict: verify({ ...evidence, now: new Date(evidence.now) }),
    slug: '',
    origin: 'agent',
    sharing: 'redacted',
    connections: {},
    probing: false,
    secretHeader: false,
    createdAt: evidence.attempts[0]!.receivedAt,
    finishedAt: null,
    finalisedAt: null,
  }
  return `> A sample. This is the report LostAck makes for one real chat with a Retell agent on 25 December 2026, redacted as shared reports are. The caller is made up. [All 40 chats](CASE-STUDY.md)

${toMarkdown(redact(view), 'Judged from the recording')}`
}
