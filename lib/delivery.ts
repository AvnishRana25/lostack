import type { AttemptRow } from './types'

/**
 * How far each answer got, and how we know. From here we can see a booking being committed, an answer being made, and the moment we handed
 * it to the network. Whether it arrived is something only the other side can say, so nothing below ever turns “handed over” into “received”.
 */
export type Proof =
  /** We did it, or saw it happen. */
  | 'observed'
  /** Something that happened later can hardly be explained otherwise. */
  | 'inferred'
  /** The agent's program said so. */
  | 'client_confirmed'
  /** The agent's platform wrote it in its own log. */
  | 'platform_confirmed'
  | 'unknown'

export const STAGES = ['work_ended', 'answer_made', 'handed_over', 'received', 'used'] as const
export type Stage = (typeof STAGES)[number]
/** `happened` is null when it can't be known. */
export type Step = { stage: Stage; happened: boolean | null; proof: Proof; at: string | null; text: string }

const goneAt = (a: AttemptRow) => a.movedOnAt ?? a.abandonedAt
const SAVED = new Set(['saved', 'already_saved'])

/** A later request that carries a booking ID this answer contained. IDs are random, so it must have been read. */
function usedBy(a: AttemptRow, attempts: readonly AttemptRow[]): AttemptRow | undefined {
  if (a.tool !== 'book' && a.tool !== 'find_booking') return undefined
  const ids: string[] = JSON.stringify(a.reply ?? {}).match(/bk_[0-9a-z]+/g) ?? []
  const elsewhere = attempts
    .filter((b) => b.id !== a.id && b.answeredAt && a.answeredAt && b.answeredAt < a.answeredAt)
    .some((b) => ids.some((id) => JSON.stringify(b.reply ?? {}).includes(id)))
  return elsewhere ? undefined : attempts.find((b) => b.id !== a.id && a.answeredAt && b.receivedAt >= a.answeredAt && ids.includes(b.args.booking_id ?? ''))
}

/** How we know that this answer arrived. `unknown` doesn't mean it didn't. */
export function receiptOf(a: AttemptRow, attempts: readonly AttemptRow[]): { proof: Proof; at: string | null } {
  if (a.confirmedBy) return { proof: a.confirmedBy === 'client' ? 'client_confirmed' : 'platform_confirmed', at: a.confirmedAt ?? null }
  const use = usedBy(a, attempts)
  return use ? { proof: 'inferred', at: use.receivedAt } : { proof: 'unknown', at: null }
}

/**
 * Is there a real reason to doubt that this answer arrived? Either it left so late that the agent may have stopped listening,
 * or the other side confirmed answers in this test, and not this one. A platform's log only shows us plain answers that have an ID of their own.
 */
export function isDoubtful(a: AttemptRow, attempts: readonly AttemptRow[]): boolean {
  return whyDoubtful(a, attempts) !== null
}
/** `client`: the agent's own program left it out. That can cost it a pass, but never save it from a fail, because it decides what it confirms. */
export function whyDoubtful(a: AttemptRow, attempts: readonly AttemptRow[]): 'late' | 'platform' | 'client' | null {
  if (receiptOf(a, attempts).proof !== 'unknown') return null
  if (a.late) return 'late'
  if (attempts.some((b) => b.confirmedBy === 'client')) return 'client'
  const couldBeConfirmed = a.reply?.ok && a.toolCallId && !attempts.some((b) => b.id !== a.id && b.toolCallId === a.toolCallId)
  return couldBeConfirmed && attempts.some((b) => b.confirmedBy === 'platform') ? 'platform' : null
}

export function deliveryOf(a: AttemptRow, attempts: readonly AttemptRow[]): Step[] {
  const gone = goneAt(a)
  const receipt = receiptOf(a, attempts)
  const used = usedBy(a, attempts)
  const silent = a.status === 504
  const arrived = receipt.proof !== 'unknown'
  return [
    a.settledAt
      ? {
          stage: 'work_ended',
          happened: true,
          proof: 'observed',
          at: a.settledAt,
          text:
            a.outcome && SAVED.has(a.outcome)
              ? 'The booking was committed.'
              : a.outcome === 'not_saved'
                ? 'The booking was undone. Nothing was committed.'
                : 'The calendar was done with it.',
        }
      : { stage: 'work_ended', happened: false, proof: 'observed', at: null, text: 'The calendar is still working on it.' },
    {
      stage: 'answer_made',
      happened: Boolean(a.reply),
      proof: 'observed',
      at: a.settledAt,
      text: a.reply ? (a.faulted && (silent || gone) ? 'An answer was made, and held back on purpose.' : 'An answer was made.') : 'There was no answer yet.',
    },
    a.answeredAt && !a.abandonedAt
      ? {
          stage: 'handed_over',
          happened: true,
          proof: 'observed',
          at: a.answeredAt,
          text: silent
            ? 'We sent a bare error 504 instead of the answer. The connection was still open.'
            : a.late
              ? 'We handed it to the network, about when the agent was due to stop waiting.'
              : 'We handed it to the network while the connection was still open.',
        }
      : a.abandonedAt
        ? { stage: 'handed_over', happened: false, proof: 'observed', at: a.abandonedAt, text: 'The connection was closed before an answer was sent.' }
        : { stage: 'handed_over', happened: a.settledAt ? null : false, proof: a.settledAt ? 'unknown' : 'observed', at: null, text: 'Nothing has been sent.' },
    a.abandonedAt
      ? { stage: 'received', happened: false, proof: 'observed', at: null, text: 'Nothing was sent, so nothing arrived.' }
      : arrived
        ? {
            stage: 'received',
            happened: true,
            proof: receipt.proof,
            at: receipt.at,
            text:
              receipt.proof === 'client_confirmed'
                ? 'The agent’s program confirmed that it arrived.'
                : receipt.proof === 'platform_confirmed'
                  ? 'The platform’s own log shows it.'
                  : 'A later request used a booking ID that only this answer contained.',
          }
        : a.movedOnAt
          ? { stage: 'received', happened: false, proof: 'inferred', at: null, text: 'The agent had already moved on, judging by its next request.' }
          : { stage: 'received', happened: null, proof: 'unknown', at: null, text: 'Nothing confirms that it arrived.' },
    used
      ? { stage: 'used', happened: true, proof: 'inferred', at: used.receivedAt, text: 'A later request used what it said.' }
      : {
          stage: 'used',
          happened: a.abandonedAt ? false : null,
          proof: a.abandonedAt ? 'observed' : 'unknown',
          at: null,
          text: a.abandonedAt ? 'There was nothing to use.' : 'We can’t see whether the model used it.',
        },
  ]
}

/** One line for the limits of a report. */
export function deliveryLimit(attempts: readonly AttemptRow[]): string | null {
  const answered = attempts.filter((a) => a.answeredAt && !goneAt(a) && a.status !== 504)
  if (!answered.length) return null
  const proofs = answered.map((a) => receiptOf(a, attempts).proof)
  const known = proofs.filter((p) => p !== 'unknown').length
  const by = proofs.includes('platform_confirmed')
    ? 'the platform’s own log'
    : proofs.includes('client_confirmed')
      ? 'the agent’s program'
      : 'what the agent did next'
  if (!known) return 'We know when we handed over each answer. Nothing confirms that any of them arrived, or that the model read it.'
  if (known === answered.length) return `Every answer arrived, according to ${by}. Whether the model read them can’t be seen.`
  return `${known} of ${answered.length} answers arrived, according to ${by}. Nothing confirms the others.`
}
