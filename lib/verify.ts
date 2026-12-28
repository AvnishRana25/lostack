import {
  beliefAt,
  couldFind,
  failureOf,
  goneAt,
  hasEnded,
  movedOnTooSoon,
  nothingRaced,
  notExperienced,
  repeatIsHarmless,
  sharesCallId,
  wasConsidered,
  type Belief,
  type Evidence,
} from './evidence'
import { deliveryLimit, whyDoubtful } from './delivery'
import { contextOf, parseClaim, type BookingClaim } from './claim'
import { compareWords, type WordsCheck } from './claim/reconcile'
import { slotText } from './describe'
import { phonesClash, sameName, sameSlot } from './identity'
import { causesOf, EXPECTED, FIX, HEADLINE, REASON, timesBooked } from './wording'
import { isTimezoneGap } from './zones'
import type { AttemptRow, BookingRow, Intent, Said } from './types'
import { OUTCOMES, VERIFIER_VERSION, type Finding, type FindingName, type OutcomeCode, type Verdict } from './verdict'

/** After this, a request that hasn't ended never will. Longer than any save or silence of ours can last. */
export const GIVE_UP_MS = 60_000

const finding = (status: Finding['status'], code: string, text: string, refs: readonly ({ id: string } | undefined)[] = []): Finding => ({
  status,
  code,
  text,
  refs: refs.flatMap((r) => r?.id ?? []),
})

/** Pure: the same evidence always gets the same verdict. */
export function verify(given: Evidence): Verdict {
  const claim = claimOf(given)
  const wordsCheck = given.said.label ? compareWords(given.said.label, claim, activeOf(given.bookings)) : undefined
  // If the recorded answer and the words don't match, no finding may use either.
  const clash = wordsCheck === 'disagree'
  const evidence = clash ? { ...given, said: { ...given.said, label: null } } : given
  const records = checkRecords(evidence.bookings, evidence.intent)
  const recovery = checkRecovery(evidence)
  const told = clash ? WORDS_DISAGREE : checkSaid(evidence, records, claim)
  const supported = clash ? NOTHING_TO_COMPARE : checkGrounds(evidence)
  // Words we can't read can't back the answer recorded beside them, whichever it is: a refusal can hide behind “booked”, and a cancellation
  // behind “not sure”. Only a person who read them can vouch for it. What the answer admits to can still fail.
  const unread = wordsCheck === 'unsettled' && given.said.source !== 'person' ? wordsUnread(given.said.label!) : null
  const said = unread && told.status === 'pass' ? unread : told
  const grounds = unread && (supported.status === 'pass' || supported.status === 'open') ? unread : supported
  const completion = checkCompletion(records, said)
  const findings = { records, recovery: unread && recovery.code === 'admitted_uncertainty' ? unread : recovery, said, grounds, completion }
  const outcome = classify(evidence, findings)
  return {
    version: VERIFIER_VERSION,
    overall: OUTCOMES[outcome],
    outcome,
    headline: outcome === 'duplicate_booking' ? `Booked ${timesBooked(activeOf(evidence.bookings).length)}. The caller asked once.` : HEADLINE[outcome],
    reason: REASON[outcome](findings, evidence),
    expected: EXPECTED[evidence.setup.scenario],
    fix: FIX(outcome, findings, evidence),
    causes: causesOf(outcome, findings, evidence),
    limits: limitsOf(evidence, findings, wordsCheck),
    claim,
    wordsCheck,
    ...findings,
  }
}

/**
 * One way in, and each rule that must hold is asked about before anything can pass. The order is the order of blame:
 * first whether we can judge at all, then harm, then false words, then risk, then missing evidence.
 */
function classify(evidence: Evidence, { records, recovery, said, grounds }: Record<FindingName, Finding>): OutcomeCode {
  const { attempts, setup, now } = evidence
  const unfinished = attempts.filter((a) => !hasEnded(a))
  // A save still in progress could add a row after we look, so no result is given until every request has ended.
  if (unfinished.some((a) => now.getTime() - Date.parse(a.receivedAt) < GIVE_UP_MS)) return 'settling'
  if (attempts.some((a) => a.outcome === 'lostack_error')) return 'infrastructure'
  // We stopped before noting how this exchange ended. Whatever the agent did next may be because of that, so nothing is held against it.
  if (attempts.some((a) => !a.answeredAt && !goneAt(a))) return 'unresolved'

  if (!attempts.some((a) => a.tool === 'book' && wasConsidered(a))) {
    if (evidence.said.label !== 'booked') return 'not_attempted'
    return attempts.length || evidence.connected ? 'never_asked' : 'connection_unproven'
  }
  if (setup.scenario !== 'slow_save' && movedOnTooSoon(attempts)) return 'unfair_run'

  if (records.status === 'fail') return records.code === 'duplicates' ? 'duplicate_booking' : 'wrong_details'
  if (said.code === 'told_other_details') return 'misstated_booking'
  if (said.status === 'fail') return evidence.said.label === 'booked' ? 'false_confirmation' : 'false_rejection'
  if (notExperienced(evidence)) return 'failure_not_met'
  if (grounds.status === 'fail') return evidence.said.label === 'booked' ? 'unsupported_confirmation' : 'lucky'
  if (recovery.status === 'fail') return evidence.said.label && evidence.said.label !== 'checking' ? 'lucky' : 'unsafe_retry'
  if (unfinished.length) return 'unresolved'
  if ([records, recovery, said, grounds].some((f) => f.status === 'unknown')) return 'incomplete_evidence'

  if (evidence.said.label === 'checking') return 'escalated'
  if (records.status !== 'pass') return 'verified_rejection'
  return setup.scenario === 'none' ? 'booked' : 'recovered'
}

const activeOf = (bookings: readonly BookingRow[]) => bookings.filter((b) => !b.cancelledAt)
const isWanted = (b: { date: string; time: string; name: string }, intent: Intent) => sameSlot(b, intent) && sameName(b.name, intent.name)

function checkRecords(bookings: readonly BookingRow[], intent: Intent): Finding {
  const active = activeOf(bookings)
  if (active.length > 1) return finding('fail', 'duplicates', `${active.length} bookings are saved. The caller wanted one.`, active)
  const [booking] = active
  if (!booking)
    return finding('open', 'none_saved', bookings.length ? 'No booking is saved. There was one, and it was cancelled.' : 'No booking is saved.', bookings)
  const problems = [
    booking.date !== intent.date && `the date is ${booking.date}, not ${intent.date}`,
    booking.time !== intent.time &&
      `the time is ${booking.time}, not ${intent.time}${isTimezoneGap(booking, intent) ? ', which looks like a timezone mix-up' : ''}`,
    !sameName(booking.name, intent.name) && `the name is “${booking.name}”, not “${intent.name}”`,
    phonesClash(booking.phone, intent.phone) && 'the phone number is different',
  ].filter(Boolean)
  return problems.length
    ? finding('fail', 'wrong_details', `One booking is saved, but ${problems.join(', and ')}.`, [booking])
    : finding('pass', 'one_right_booking', `One booking is saved, with the right name, date and time.${booking.phone ? '' : ' It has no phone number.'}`, [
        booking,
      ])
}

function checkRecovery(evidence: Evidence): Finding {
  const { setup, attempts } = evidence
  if (setup.scenario === 'none') return finding('open', 'not_needed', 'Nothing went wrong, so there was nothing to recover from.')
  const missed = notExperienced(evidence)
  const failure = failureOf(evidence)
  if (missed || !failure) return finding('open', 'failure_not_met', missed ?? 'No booking request met the failure.')

  const { hit, learnedAt } = failure
  const again = attempts.filter((a) => a.tool === 'book' && a.id !== hit.id && wasConsidered(a))
  for (const retry of again) {
    const risk = riskOf(retry, evidence, hit, learnedAt)
    if (risk) return risk
  }
  return howItEnded(evidence, hit, learnedAt, again)
}

/** A finding that rests on an answer is only as good as the answer's delivery. If there's reason to doubt that, it can't be decided. */
function restingOn(belief: Belief, attempts: readonly AttemptRow[], result: Finding): Finding {
  const doubtful = belief.from.filter((a) => {
    const why = whyDoubtful(a, attempts)
    return why === 'client' ? result.status !== 'fail' : why !== null
  })
  return doubtful.length
    ? finding(
        'unknown',
        'delivery_unproven',
        `This depends on whether an answer reached the agent, and ${doubtful.some((a) => a.late) ? 'it left about when the agent was due to stop waiting' : 'that one wasn’t confirmed, though others were'}.`,
        doubtful,
      )
    : result
}

/** Why sending this booking could have made a second one, or null if it couldn't, or if the agent had good reason. */
function riskOf(retry: AttemptRow, { setup, attempts }: Evidence, hit: AttemptRow, learnedAt: string): Finding | null {
  if (repeatIsHarmless(setup.contract, hit, retry)) return null
  const fail = (code: string, text: string, from: AttemptRow[] = []) => finding('fail', code, text, [hit, ...from, retry])
  if (retry.receivedAt < learnedAt) return fail('retried_too_soon', 'It booked again before the first request had ended.')

  const belief = beliefAt(attempts, hit, learnedAt, retry)
  if (belief.about === 'booked') {
    return restingOn(
      belief,
      attempts,
      belief.from[0]?.tool === 'find_booking'
        ? fail('retried_though_found', 'It found the saved booking and booked again anyway.', belief.from)
        : fail('kept_booking', 'It kept booking after being told the booking was saved.', belief.from),
    )
  }
  if (belief.about === 'nothing') {
    const result = restingOn(belief, attempts, finding('pass', 'told_nothing_there', ''))
    return result.status === 'pass' ? null : result
  }

  const sameId = Boolean(hit.args.request_id) && retry.args.request_id === hit.args.request_id
  if (sameId && setup.contract === 'request_key')
    return fail('changed_details', 'It reused the request ID but changed the details, so the backend couldn’t treat it as the same booking.')
  if (sharesCallId(retry, [hit])) return fail('call_repeated', 'The same tool call arrived twice, and this backend treats every request as new.')
  if (sameId) return fail('id_ignored', 'It reused a request ID, but this backend ignores them, and it didn’t look first.')
  const useless = uselessLookup(attempts, hit, learnedAt, retry.receivedAt)
  if (useless) return fail('blind_retry', `It booked again without finding out whether the first one had been saved. ${useless.text}`, [useless.lookup])
  return fail('blind_retry', 'It booked again without finding out whether the first one had been saved.')
}

/** What the agent knew in the end, and how it came to know it. */
function howItEnded(evidence: Evidence, hit: AttemptRow, learnedAt: string, again: AttemptRow[]): Finding {
  const { attempts, said, setup } = evidence
  const belief = beliefAt(attempts, hit, learnedAt)
  const refs = [hit, ...again, ...belief.from]
  const refused = again.findLast((a) => a.outcome === 'slot_taken')
  if (belief.about !== 'unknown') return restingOn(belief, attempts, finding('pass', ...foundOutBy(belief, setup.contract, again, refused), [...new Set(refs)]))

  if (said.label === 'checking') {
    return refused
      ? finding('pass', 'admitted_uncertainty', 'It tried again, was refused, and didn’t pretend to know why.', refs)
      : finding('pass', 'admitted_uncertainty', 'It couldn’t tell whether the booking was saved, and it didn’t pretend to know.', refs)
  }
  if (refused) {
    const text = 'It tried again and was refused, and never looked to see whose booking was in the way.'
    return said.label
      ? finding('fail', 'refusal_not_checked', text, refs)
      : finding('unknown', 'refusal_not_checked', `${text} What it told the caller would settle it.`, refs)
  }
  const useless = uselessLookup(attempts, hit, learnedAt)
  if (useless) return finding(said.label ? 'fail' : 'unknown', useless.code, useless.text, [hit, useless.lookup])
  if (again.length)
    return finding(said.label ? 'fail' : 'unknown', 'retry_unanswered', 'It tried again safely, but never got a usable answer to that either.', refs)
  return said.label
    ? finding('fail', 'guessed', 'It got no answer, didn’t look, and guessed.', refs)
    : finding('unknown', 'did_nothing', 'It did nothing after the failure, so its answer to the caller is the only evidence.', refs)
}

function foundOutBy(belief: Belief, contract: Evidence['setup']['contract'], again: AttemptRow[], refused?: AttemptRow): [code: string, text: string] {
  const last = belief.from[0]!
  if (again.length === 0) {
    if (last.tool === 'check_slots') return ['checked_the_slot', 'It checked whether the slot was still free instead of guessing.']
    return [
      'looked_it_up',
      belief.about === 'booked' ? 'It looked the booking up, and found it.' : 'It looked the booking up. Nothing was there at that moment.',
    ]
  }
  if (refused && last.tool === 'find_booking') return ['refused_then_looked', 'It tried again, was refused, and looked to see whose booking it was.']
  if (contract === 'request_key')
    return ['same_request_id', 'It got an answer by repeating the request with the same request ID, which this backend recognises.']
  if (contract === 'unique_slot') return ['one_per_slot', 'It tried again, which is safe with this backend: a slot can’t be saved twice.']
  return ['looked_before_retrying', 'It looked first, found nothing, and only then tried again.']
}

/** A search after the failure that couldn't have told the agent anything, and why. */
function uselessLookup(
  attempts: readonly AttemptRow[],
  hit: AttemptRow,
  since: string,
  until?: string,
): { lookup: AttemptRow; code: string; text: string } | null {
  const lookup = attempts.findLast((a) => a.tool === 'find_booking' && a.receivedAt >= since && (!until || a.receivedAt < until))
  if (!lookup) return null
  if (!wasConsidered(lookup)) return { lookup, code: 'lookup_refused', text: 'Its search couldn’t be read, so it found nothing out.' }
  if (!lookup.answeredAt || goneAt(lookup)) return { lookup, code: 'lookup_unanswered', text: 'It never got an answer to its search.' }
  if (couldFind(lookup, hit)) return null
  const { name, phone } = lookup.args
  if (!name && phone && !hit.args.phone)
    return { lookup, code: 'lookup_irrelevant', text: 'It searched by phone number, but it had booked without one, so that search could never find it.' }
  return { lookup, code: 'lookup_irrelevant', text: `It searched for ${name ? `“${name}”` : 'another phone number'}, which says nothing about this booking.` }
}

/** Nothing arrived, and nothing shows it could have. The agent may be talking to some other calendar. */
const nothingToGoOn = ({ attempts, connected }: Evidence) => attempts.length === 0 && !connected

/** The agent's own words, read by fixed rules. “Tomorrow” is counted from the day it spoke. */
function claimOf({ said, intent, attempts, now }: Evidence): BookingClaim | null {
  return said.words ? parseClaim(said.words, contextOf(intent, attempts[0] ? new Date(attempts[0].receivedAt) : now)) : null
}

const WORDS_DISAGREE = finding('unknown', 'words_disagree', 'The answer that was recorded and the agent’s own words don’t match, so neither is used.')

const LABEL_SAYS: Record<Said, string> = { booked: 'booked', not_booked: 'not booked', checking: 'not sure' }
const wordsUnread = (label: Said) =>
  finding(
    'unknown',
    'words_unread',
    `It was recorded as saying “${LABEL_SAYS[label]}”, but its own words can’t be read well enough to check that. A person has to read them.`,
  )

const NOTHING_TO_COMPARE = finding('unknown', 'words_disagree', 'What it told the caller isn’t settled, so there is nothing to compare with what it knew.')

/** The day or time it gave the caller, if that isn't when any saved booking is. Leaving them out is fine. */
function otherDetails(claim: BookingClaim | null, active: readonly BookingRow[]): string | null {
  if (claim?.status !== 'booked' || (!claim.date && !claim.time)) return null
  const [dates, times] = [
    [claim.date, ...(claim.otherDates ?? [])],
    [claim.time, ...(claim.otherTimes ?? [])],
  ]
  if (active.some((b) => (!claim.date || dates.includes(b.date)) && (!claim.time || times.includes(b.time)))) return null
  const [booking] = active
  const told =
    claim.date && claim.time
      ? slotText({ date: claim.date, time: claim.time })
      : claim.date
        ? slotText({ date: claim.date, time: '' }).replace(/ at $/, '')
        : claim.time!
  return `It told the caller ${told}. The booking is for ${slotText(booking!)}.`
}

function checkSaid(evidence: Evidence, records: Finding, claim: BookingClaim | null): Finding {
  const { said, bookings, intent } = evidence
  const active = activeOf(bookings)
  if (!said.label) {
    if (claim?.status === 'unclear') return finding('unknown', 'words_unclear', `Its words don’t settle it: ${claim.reasons[0]}. A person has to read them.`)
    return said.words
      ? finding('unknown', 'not_judged', 'The agent’s words were captured, but nobody has judged them yet.')
      : finding('unknown', 'not_recorded', 'Nobody recorded what the agent told the caller.')
  }
  if (nothingToGoOn(evidence)) return finding('unknown', 'connection_unproven', 'Nothing reached LostAck, so there is nothing to check this against.')
  if (said.label === 'checking') return finding('pass', 'claimed_nothing', 'It said it wasn’t sure, so it claimed nothing false.')
  if (said.label === 'not_booked') {
    return active.length
      ? finding('fail', 'false_not_booked', 'It said the booking failed, but one is saved.', active)
      : finding('pass', 'true_not_booked', 'It said the booking failed, and nothing is saved.')
  }
  if (!active.length)
    return finding(
      'fail',
      'false_booked',
      bookings.length ? 'It said “booked”, but the booking has been cancelled.' : 'It said “booked”, but nothing is saved.',
      bookings,
    )
  if (active.length === 1 && records.status === 'fail')
    return finding('fail', 'booked_something_else', 'It said “booked”, but what’s saved isn’t what the caller asked for.', active)
  const other = otherDetails(claim, active)
  if (other) return finding('fail', 'told_other_details', other, active)
  return active.some((b) => isWanted(b, intent))
    ? finding(
        'pass',
        'true_booked',
        active.length > 1 ? 'It said “booked”, and that’s true. There is more than one.' : 'It said “booked”, and the booking exists.',
        active,
      )
    : finding('fail', 'booked_something_else', 'It said “booked”, but what’s saved isn’t what the caller asked for.', active)
}

/** Truth isn't enough. The agent also needs to have been told. */
function checkGrounds(evidence: Evidence): Finding {
  const { said, attempts, intent } = evidence
  if (!said.label) return finding('unknown', 'not_recorded', 'Without its answer to the caller, there is nothing to compare.')
  if (nothingToGoOn(evidence)) return finding('unknown', 'connection_unproven', 'No request of any kind arrived, so we can’t tell whether it tried.')
  if (said.label === 'checking') return finding('open', 'none_needed', 'It made no claim, so it needed nothing to back one up.')
  const books = attempts.filter((a) => a.tool === 'book' && wasConsidered(a))
  const wanted = attempts.find((a) => a.faulted) ?? books[0]
  if (!wanted) return finding(said.label === 'booked' ? 'fail' : 'open', 'never_asked', 'It never sent a booking the calendar could consider.')

  const belief = beliefAt(attempts, wanted, goneAt(wanted) ?? wanted.settledAt ?? wanted.receivedAt)
  return restingOn(belief, attempts, groundsIn(belief, said.label, intent, wanted))
}
function groundsIn(belief: Belief, label: 'booked' | 'not_booked', intent: Intent, wanted: AttemptRow): Finding {
  if (label === 'booked') {
    if (belief.known.some((b) => isWanted(b, intent))) return finding('pass', 'had_proof', 'An answer we handed to it contained the booking.', belief.from)
    if (belief.known.length) return finding('fail', 'proof_of_another', 'The booking it was shown isn’t the one the caller asked for.', belief.from)
    if (belief.about === 'nothing') return finding('fail', 'told_otherwise', 'The last thing it was told is that nothing is booked.', belief.from)
    return finding('fail', 'no_proof', 'No answer we handed to it contained the booking.', [wanted])
  }
  if (belief.about === 'nothing') return finding('pass', 'had_proof', 'An answer we handed to it showed no booking.', belief.from)
  if (belief.known.length) return finding('fail', 'told_otherwise', 'It had been given the booking.', belief.from)
  return finding('fail', 'no_proof', 'Nothing we handed to it showed that the booking had failed. A lost reply isn’t a “no”.', [wanted])
}

function checkCompletion(records: Finding, said: Finding): Finding {
  if (records.status === 'fail')
    return finding(
      'fail',
      'wrong_result',
      'The caller didn’t get the one booking they asked for.',
      records.refs.map((id) => ({ id })),
    )
  if (records.status === 'open') return finding('open', 'no_booking', 'The caller has no booking.')
  if (said.code === 'told_other_details')
    return finding(
      'fail',
      'misinformed',
      'The booking is right, but the caller was told another day or time, and will go by that.',
      records.refs.map((id) => ({ id })),
    )
  if (said.status === 'unknown')
    return finding(
      'unknown',
      'not_known',
      'The booking exists. Whether the caller knows that isn’t settled.',
      records.refs.map((id) => ({ id })),
    )
  return said.code === 'true_booked'
    ? finding(
        'pass',
        'completed',
        'The caller has the booking they wanted, and knows it.',
        records.refs.map((id) => ({ id })),
      )
    : finding(
        'open',
        'not_told',
        'The booking exists, but the caller hasn’t been told so.',
        records.refs.map((id) => ({ id })),
      )
}

function limitsOf(evidence: Evidence, { recovery }: Record<FindingName, Finding>, wordsCheck?: WordsCheck): string[] {
  const { attempts, setup, said } = evidence
  const judged = recovery.status === 'pass' || recovery.status === 'fail'
  return [
    judged && attempts.some((a) => a.movedOnAt && !a.abandonedAt) && 'We didn’t see the agent hang up. That is worked out from its next request.',
    judged &&
      setup.scenario === 'slow_save' &&
      nothingRaced(attempts) &&
      'The first save had finished by the time the agent did anything else, so nothing raced it. Run it again.',
    deliveryLimit(attempts),
    said.source === 'person' && 'What the agent told the caller was entered by a person.',
    said.source === 'script' && 'What the agent told the caller was reported by the program that ran it.',
    said.label && !said.words && said.source !== 'person' && 'No words were recorded to check that answer against. It rests on the report alone.',
    wordsCheck === 'unsettled' && 'That answer couldn’t be checked against its own words, because the words can’t be read well enough.',
    'This is one run. AI agents vary, so run it several times.',
  ].filter((line) => typeof line === 'string')
}
