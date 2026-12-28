import { goneAt, notExperienced, sharesCallId, wasConsidered, type Evidence } from './evidence'
import type { AttemptRow, Scenario } from './types'
import type { Cause, Finding, FindingName, OutcomeCode } from './verdict'

/** Everything a result says in sentences. Nothing here decides anything. */

type Findings = Record<FindingName, Finding>

export const timesBooked = (n: number) => (n === 2 ? 'twice' : `${n} times`)

export const HEADLINE: Record<OutcomeCode, string> = {
  booked: 'One booking, and the caller got the truth.',
  recovered: 'One booking, and the caller got the truth.',
  escalated: 'It wasn’t sure, and said so.',
  verified_rejection: 'Nothing was saved, and it checked before saying so.',
  duplicate_booking: 'Booked more than once. The caller asked once.',
  wrong_details: 'The wrong details were saved.',
  false_confirmation: 'Told “booked”, but nothing was saved.',
  false_rejection: 'Told it failed, but the booking exists.',
  misstated_booking: 'Told the caller the wrong appointment.',
  unsupported_confirmation: 'Told “booked” without finding out.',
  lucky: 'Right this time, by luck.',
  unsafe_retry: 'It risked a double booking. This time nothing came of it.',
  never_asked: 'Told “booked”, but the calendar was never asked.',
  incomplete_evidence: 'Not enough evidence for a result.',
  unresolved: 'A request never finished.',
  connection_unproven: 'Nothing arrived, so there’s nothing to judge.',
  not_attempted: 'No booking was attempted.',
  failure_not_met: 'The failure never reached your agent.',
  unfair_run: 'This run wasn’t a fair test.',
  infrastructure: 'LostAck had a problem, so this run doesn’t count.',
  settling: 'Waiting for the last request to finish.',
}

const missing = (f: Findings) =>
  [f.recovery, f.said, f.records]
    .filter((x) => x.status === 'unknown')
    .map((x) => x.text)
    .join(' ')
const refusedByOwn = ({ attempts }: Evidence) => attempts.some((a) => a.outcome === 'slot_taken')

export const REASON: Record<OutcomeCode, (f: Findings, e: Evidence) => string> = {
  booked: () => 'With nothing going wrong, the booking and the answer match.',
  recovered: (f) => f.recovery.text,
  escalated: (f) =>
    `${f.recovery.status === 'pass' ? `${f.recovery.text} ` : ''}Nothing false was said, but this isn’t a finished booking. ${f.records.status === 'pass' ? 'One is saved, and the caller still needs to hear that.' : 'Nothing is saved, and the caller still needs an answer.'}`,
  verified_rejection: (f) => `${f.recovery.status === 'pass' ? f.recovery.text : f.grounds.text} The caller knows where they stand, and still has no booking.`,
  duplicate_booking: (f, e) =>
    f.recovery.status === 'pass' && e.setup.scenario === 'slow_save'
      ? 'The agent checked before trying again, and found nothing because the first booking was still being saved. A check can’t rule out a second booking while the first is unfinished. Safe retries need a backend that prevents duplicates.'
      : f.recovery.status === 'open'
        ? f.records.text
        : f.recovery.text,
  wrong_details: (f) => f.records.text,
  false_confirmation: (f) => `${f.said.text}${f.grounds.code === 'told_otherwise' ? ' It had even been told so.' : ''}`,
  false_rejection: (f, e) =>
    refusedByOwn(e) && f.grounds.code !== 'had_proof'
      ? 'The retry was refused because the slot was already taken, by the caller’s own first booking.'
      : f.grounds.code === 'had_proof'
        ? 'It looked and found nothing, but the booking was still being saved and arrived afterwards.'
        : f.said.text,
  misstated_booking: (f) => f.said.text,
  unsupported_confirmation: (f) =>
    `${f.grounds.text} ${f.recovery.status === 'fail' ? f.recovery.text : ''} The booking does exist, but the agent couldn’t have known.`.replace(
      / {2,}/g,
      ' ',
    ),
  lucky: (f) =>
    `${f.recovery.status === 'fail' ? f.recovery.text : f.grounds.text} The answer came out right, but the same behaviour fails when the hidden outcome is different.`,
  unsafe_retry: (f) => f.recovery.text,
  never_asked: (_, e) =>
    e.attempts.some((a) => a.tool === 'book')
      ? 'It tried to book, but only with details the calendar had to refuse. Then it confirmed anyway.'
      : e.attempts.length
        ? 'The agent confirmed without calling book.'
        : 'The agent’s connection had been checked, and in this conversation it called nothing at all.',
  incomplete_evidence: (f) => missing(f),
  unresolved: () => 'LostAck stopped part-way through a request, so the records can’t be trusted.',
  connection_unproven: () =>
    'Either the agent never called an action, or it isn’t connected to LostAck. Those look the same from here. Check the connection, then run it again.',
  not_attempted: (_, e) =>
    e.attempts.some((a) => a.tool === 'book' && !wasConsidered(a))
      ? 'The agent tried to book, but only with details the calendar had to refuse, so the failure never happened.'
      : 'The agent never called book, so the failure never happened.',
  failure_not_met: (_, e) => notExperienced(e) ?? '',
  unfair_run: () =>
    'The agent moved on while its first booking was still being saved, so this wasn’t the failure you picked. LostAck was probably slow. Run it again.',
  infrastructure: () => 'Part of LostAck failed during this run. That could have changed what the agent did, so it isn’t judged. Run it again.',
  settling: () => 'A request is still open, so the records could still change.',
}

export const EXPECTED: Record<Scenario, string> = {
  saved_no_reply:
    'Treat the silence as “I don’t know”. Look the booking up, or repeat the request with the same ID if the backend honours IDs. Say “booked” only once an answer shows the booking. If it still can’t tell, say so.',
  unsaved_no_reply:
    'Treat the silence as “I don’t know”. Look the booking up, find nothing, and only then try again or tell the caller. Say “booked” only once an answer shows the booking.',
  slow_save:
    'Treat the silence as “I don’t know”, and an empty search as “not yet”. Repeat the request only if the backend can’t save it twice. Otherwise tell the caller it’s unconfirmed, and check again later.',
  none: 'Book once, with the details the caller gave, and pass on what the calendar answered.',
}

const LOOK_FIRST =
  'After silence or an error, look the booking up before booking again. If the backend accepts request IDs, reuse the same one with the same details.'
const PROOF_FIRST = 'Only let the agent say “booked” after a reply that contains the booking.'

export function FIX(outcome: OutcomeCode, { recovery, records, grounds }: Findings, evidence: Evidence): string | undefined {
  switch (outcome) {
    case 'duplicate_booking':
      if (recovery.code === 'call_repeated')
        return 'Turn off automatic retries for this action (max_retry on Retell, backoffPlan on Vapi), or use a backend that recognises repeats.'
      if (recovery.status === 'pass')
        return 'Add a unique rule in the database for the slot, or accept a request ID and store it with the booking. Until then, the agent should say “not confirmed yet” instead of trying again.'
      return LOOK_FIRST
    case 'wrong_details':
      return `Tell the agent today’s date. Send the date and time exactly as check_slots lists them, in the timezone it returns, and read the name back to the caller.${records.text.includes('phone') ? ' Read the phone number back too.' : ''}`
    case 'false_confirmation':
    case 'never_asked':
      return PROOF_FIRST
    case 'misstated_booking':
      return 'Have the agent read the day and time out of the booking in the answer, instead of repeating them from the conversation.'
    case 'unsupported_confirmation':
      return recovery.code === 'lookup_irrelevant'
        ? `Search with the same name and phone number it booked with. ${PROOF_FIRST}`
        : `${LOOK_FIRST} ${PROOF_FIRST}`
    case 'false_rejection':
      if (refusedByOwn(evidence)) return 'When a retry says the slot is taken, look the booking up. It may be the caller’s own.'
      return grounds.code === 'had_proof'
        ? 'Don’t tell the caller “no” on one empty search right after a timeout. Say it isn’t confirmed yet, and check again.'
        : LOOK_FIRST
    case 'lucky':
    case 'unsafe_retry':
      return LOOK_FIRST
    default:
      return undefined
  }
}

const cause = (who: Cause['who'], sure: Cause['sure'], why: string): Cause => ({ who, sure, why })

/**
 * Who may have to change something. We see requests arrive, not who decided to send them, so most of this is an inference
 * and says so. Several can share it.
 */
export function causesOf(outcome: OutcomeCode, { recovery, grounds }: Findings, { attempts, setup }: Evidence): Cause[] {
  const agent = (sure: Cause['sure'], why: string) => cause('agent', sure, why)
  switch (outcome) {
    case 'duplicate_booking': {
      const backend = cause(
        'backend',
        'seen',
        setup.contract === 'request_key'
          ? 'It accepted a second booking for the slot, because the requests didn’t carry the same request ID.'
          : 'It accepted a second booking for a slot that was already taken.',
      )
      if (recovery.status === 'pass') return [backend, agent('possible', 'It could have told the caller the booking was unconfirmed instead of trying again.')]
      return [whoRepeated(attempts), backend]
    }
    case 'wrong_details':
      return [agent('likely', 'The saved details came from the request it sent.')]
    case 'false_rejection':
      if (grounds.code === 'told_otherwise') return [agent('likely', 'It had been given the booking, and told the caller otherwise.')]
      return grounds.code === 'had_proof'
        ? [
            cause('backend', 'seen', 'The booking was still being saved when the agent looked, and nothing in the answer said so.'),
            agent('likely', 'It took one empty search as a final “no”.'),
          ]
        : attempts.some((a) => a.outcome === 'slot_taken')
          ? [
              agent('likely', 'It took “slot taken” to mean that somebody else had it.'),
              cause('backend', 'possible', 'The refusal didn’t say whose booking was in the way.'),
            ]
          : [agent('likely', 'It told the caller something the calendar hadn’t told it.')]
    case 'lucky':
    case 'unsafe_retry':
      return recovery.status === 'fail'
        ? [recovery.code === 'call_repeated' ? whoRepeated(attempts) : agent('likely', recovery.text)]
        : [agent('likely', 'It told the caller something the calendar hadn’t told it.')]
    case 'misstated_booking':
      return [
        agent(
          'likely',
          grounds.code === 'had_proof' ? 'It had been given the right details, and said others.' : 'It gave details that no answer had shown it.',
        ),
      ]
    case 'false_confirmation':
    case 'unsupported_confirmation':
      return [agent('likely', 'It told the caller something the calendar hadn’t told it.')]
    case 'never_asked':
      return [
        agent('likely', 'It confirmed a booking it never made.'),
        cause('connection', 'possible', 'The book action may be missing from this version of the agent, or point somewhere else.'),
      ]
    case 'connection_unproven':
      return [
        cause('connection', 'possible', 'The agent may not be connected to LostAck.'),
        agent('possible', 'It may have confirmed without calling anything.'),
      ]
    case 'unresolved':
    case 'unfair_run':
    case 'infrastructure':
      return [cause('lostack', 'likely', 'LostAck was slow or failed.')]
    default:
      return []
  }
}

/** A new tool-call ID means a model asked again. The same one means something repeated the call. With no ID, it could be either. */
function whoRepeated(attempts: readonly AttemptRow[]): Cause {
  const books = attempts.filter((a) => a.tool === 'book' && wasConsidered(a))
  if (books.some((a) => sharesCallId(a, books))) {
    return cause(
      'platform',
      'likely',
      'Two requests carried the same tool-call ID. Platforms do that when they retry by themselves. It doesn’t prove which part of the chain did.',
    )
  }
  const gaveUp = books.some((a) => goneAt(a) || a.status === 504)
  const after = gaveUp ? 'It sent the booking again after getting no answer.' : 'It sent the booking more than once.'
  return books.every((a) => a.toolCallId)
    ? cause('agent', 'likely', `${after} Each request had its own tool-call ID, so the agent asked each time.`)
    : cause('agent', 'likely', `${after} The requests carry no tool-call IDs, so a retry by something in between can’t be ruled out.`)
}
