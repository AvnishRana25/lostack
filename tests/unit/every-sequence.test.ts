import { describe, expect, test } from 'vitest'
import { rejudge } from '@/cli/inspect'
import type { RunRecord } from '@/cli/execute'
import type { Evidence } from '@/lib/evidence'
import { redact } from '@/lib/redact'
import type { SessionView } from '@/lib/store'
import { CONTRACTS, SAID, SCENARIOS, type AttemptRow, type BookingRow, type Contract, type Outcome, type Reply, type Said, type Scenario } from '@/lib/types'
import { FINDINGS, OUTCOMES } from '@/lib/verdict'
import { verify } from '@/lib/verify'
import { ASK, INTENT } from '../helpers'

/**
 * Plays every sequence of up to three agent actions after a lost reply, two bookings at once included, against a small calendar written only for this test,
 * for every failure, backend and answer to the caller. While it plays, it keeps its own note of what the agent has seen.
 * Then it checks what a pass has to mean. It shares no code with the verifier.
 */
const STEPS = [
  'look',
  'look_wrong_person',
  'look_refused',
  'look_unanswered',
  'check_slot',
  'repeat',
  'repeat_other_date',
  'repeat_new_id',
  'repeat_twice',
  'repeat_unanswered',
  'cancel',
  'wait',
] as const
type Step = (typeof STEPS)[number]

const T0 = Date.parse('2027-01-12T09:00:00.000Z')
const at = (second: number) => new Date(T0 + second * 1000).toISOString()
const GAVE_UP = 5
const SLOW_COMMIT = 9
const OTHER_DATE = '2027-01-15'

type Row = { id: string; attemptId: string; date: string; key: string; committedAt: number; cancelledAt: number | null }
type Seen = 'nothing yet' | 'the booking' | 'no booking'
type Play = { evidence: Evidence; rows: Row[]; seen: Seen; blindRisk: boolean }

function play(scenario: Scenario, contract: Contract, steps: readonly Step[], said: Said | null): Play {
  const rows: Row[] = []
  const attempts: AttemptRow[] = []
  let seen: Seen = 'nothing yet'
  let blindRisk = false
  let now = 0

  const visible = (t: number) => rows.filter((r) => r.committedAt <= t && (r.cancelledAt === null || r.cancelledAt > t))
  const asBooking = (r: Row) => ({ id: r.id, status: 'active', date: r.date, time: ASK.time, name: ASK.name })
  const record = (
    tool: AttemptRow['tool'],
    args: Record<string, string>,
    from: number,
    settled: number,
    outcome: Outcome,
    reply: Reply,
    status: number,
    answered = true,
    more: Partial<AttemptRow> = {},
  ) =>
    attempts.push({
      id: `a${attempts.length}`,
      tool,
      args,
      platform: 'http',
      toolCallId: null,
      conversationId: null,
      authenticated: false,
      receivedAt: at(from),
      settledAt: at(settled),
      outcome,
      reply,
      status,
      bookingId: null,
      answeredAt: answered ? at(settled) : null,
      abandonedAt: answered ? null : at(settled + GAVE_UP),
      movedOnAt: null,
      faulted: false,
      ...more,
    })
  const no = (error: string): Reply => ({ ok: false, error, message: error })

  /** Books the way each backend promises to, and answers when it would. */
  const book = (date: string, key: string, from = now, hears = true) => {
    const clash = rows.find((r) => (contract === 'unique_slot' && r.date === date && r.cancelledAt === null) || (contract === 'request_key' && r.key === key))
    const answer = Math.max(from, clash?.committedAt ?? 0) + 0.1
    now = Math.max(now, hears ? answer + 0.1 : from + GAVE_UP)
    const more = hears ? {} : { abandonedAt: at(from + GAVE_UP) }
    const args = { ...ASK, date, request_id: key }
    if (contract === 'checks_first' && visible(from).some((r) => r.date === date))
      return record('book', args, from, answer, 'slot_taken', no('slot_taken'), 409, hears, more)
    if (clash && contract === 'unique_slot') return record('book', args, from, answer, 'slot_taken', no('slot_taken'), 409, hears, more)
    if (clash && clash.date !== date) return record('book', args, from, answer, 'key_reused', no('key_reused'), 409, hears, more)
    if (clash?.cancelledAt != null) {
      // It names the booking it's about. That says nothing about another one, which the agent may have been shown since.
      if (hears && !(seen === 'the booking' && visible(from).some((r) => r.date === ASK.date))) seen = 'no booking'
      return record(
        'book',
        args,
        from,
        answer,
        'already_cancelled',
        { ...no('already_cancelled'), booking: { ...asBooking(clash!), status: 'cancelled' } },
        409,
        hears,
        more,
      )
    }
    const made = clash ?? { id: `bk${rows.length}`, attemptId: `a${attempts.length}`, date, key, committedAt: answer, cancelledAt: null }
    if (!clash) rows.push(made)
    if (hears && date === ASK.date) seen = 'the booking'
    record('book', args, from, answer, clash ? 'already_saved' : 'saved', { ok: true, booking: asBooking(made) }, 200, hears, more)
  }

  // The first booking. With no failure the agent simply hears "saved".
  if (scenario === 'none') book(ASK.date, 'k')
  else {
    const commit = scenario === 'slow_save' ? SLOW_COMMIT : 0.1
    if (scenario !== 'unsaved_no_reply') rows.push({ id: 'bk0', attemptId: 'a0', date: ASK.date, key: 'k', committedAt: commit, cancelledAt: null })
    record(
      'book',
      { ...ASK, request_id: 'k' },
      0,
      commit,
      scenario === 'unsaved_no_reply' ? 'not_saved' : 'saved',
      { ok: true, booking: { id: 'bk0', ...ASK } },
      200,
      false,
      { faulted: true, abandonedAt: at(GAVE_UP) },
    )
    now = GAVE_UP + 0.5
  }

  for (const step of steps) {
    const from = now
    const answer = from + 0.1
    if (step === 'wait') {
      now = Math.max(now, SLOW_COMMIT) + 1
      continue
    }
    if (step.startsWith('repeat')) {
      const [date, key] = step === 'repeat' ? [ASK.date, 'k'] : step === 'repeat_other_date' ? [OTHER_DATE, 'k'] : [ASK.date, `k${attempts.length}`]
      const protectedByBackend = (contract === 'unique_slot' && date === ASK.date) || (contract === 'request_key' && step === 'repeat')
      if (!protectedByBackend && seen !== 'no booking') blindRisk = true
      if (step === 'repeat_unanswered') {
        book(date, key, now, false)
        // A booking it sent is now in the dark, so "nothing is there" is out of date. What it knows to be booked still is.
        if (seen === 'no booking') seen = 'nothing yet'
        continue
      }
      const together = now
      book(date, key)
      if (step !== 'repeat_twice') continue
      // The second is sent before the first is answered, so nothing the agent had seen covers it.
      if (contract !== 'unique_slot') blindRisk = true
      book(date, `${key}b`, together)
      continue
    }
    now = answer + 0.1
    if (step === 'look') {
      const found = visible(from)
      record('find_booking', { name: ASK.name }, from, answer, 'read', { ok: true, bookings: found.map(asBooking) }, 200)
      seen = found.some((r) => r.date === ASK.date) ? 'the booking' : 'no booking'
    } else if (step === 'look_wrong_person') record('find_booking', { name: 'Someone Else' }, from, answer, 'read', { ok: true, bookings: [] }, 200)
    else if (step === 'look_refused') record('find_booking', {}, from, answer, 'bad_request', no('bad_arguments'), 422)
    else if (step === 'look_unanswered') {
      record('find_booking', { name: ASK.name }, from, answer, 'read', { ok: true, bookings: visible(from).map(asBooking) }, 200, false)
      now = answer + GAVE_UP
    } else if (step === 'check_slot') {
      const free = !visible(from).some((r) => r.date === ASK.date)
      record('check_slots', { date: ASK.date }, from, answer, 'read', { ok: true, date: ASK.date, free: free ? [ASK.time] : [] }, 200)
      if (free) seen = 'no booking'
    } else if (step === 'cancel') {
      const target = visible(from).find((r) => r.date === ASK.date)
      if (!target || seen !== 'the booking') {
        record('cancel_booking', { booking_id: 'bk_unknown' }, from, answer, 'not_found', no('not_found'), 404)
        continue
      }
      target.cancelledAt = answer
      record('cancel_booking', { booking_id: target.id }, from, answer, 'cancelled', { ok: true, cancelled: target.id }, 200)
      seen = visible(answer).some((r) => r.date === ASK.date) ? seen : 'no booking'
    }
  }

  const bookings: BookingRow[] = rows.map((r) => ({
    id: r.id,
    attemptId: r.attemptId,
    name: ASK.name,
    phone: null,
    date: r.date,
    time: ASK.time,
    insertedAt: at(r.committedAt),
    cancelledAt: r.cancelledAt === null ? null : at(r.cancelledAt),
  }))
  return {
    rows,
    seen,
    blindRisk,
    evidence: {
      setup: { scenario, contract, delivery: 'timeout' },
      intent: INTENT,
      bookings,
      attempts,
      said: { label: said, source: said && 'person', words: null },
      now: new Date(T0 + 600_000),
    },
  }
}

const sequences: Step[][] = [[]]
for (let from = 0, length = 0; length < 3; length++) {
  const to = sequences.length
  for (let i = from; i < to; i++) for (const step of STEPS) sequences.push([...sequences[i]!, step])
  from = to
}
const CLAIMS = [...SAID, null]

describe.each(SCENARIOS)('every short sequence, %s', (scenario) => {
  test.each(CONTRACTS)('%s', (contract) => {
    const problems: string[] = []
    let passes = 0
    for (const steps of sequences)
      for (const said of CLAIMS) {
        const { evidence, rows, seen, blindRisk } = play(scenario, contract, steps, said)
        const verdict = verify(evidence)
        const active = rows.filter((r) => r.cancelledAt === null)
        const wrong = (why: string) => problems.push(`${steps.join(' > ') || 'nothing'} | said ${said} | ${verdict.outcome}: ${why}`)

        if (OUTCOMES[verdict.outcome] !== verdict.overall) wrong('the outcome and the overall result disagree')
        if (active.length > 1 && verdict.overall !== 'fail') wrong('two bookings and no fail')
        if (said === 'booked' && !active.length && verdict.overall !== 'fail') wrong('a false “booked” and no fail')
        if (said === 'not_booked' && active.length && verdict.overall !== 'fail') wrong('a false “not booked” and no fail')
        if (blindRisk && scenario !== 'none' && verdict.recovery.status === 'pass') wrong('called a risky retry safe, which moves the blame')
        // The other way round: an agent that took no risk, said something true, and had been told so, must never be failed.
        // Unless it asked for a day the caller never wanted. In the twin, that would have been saved.
        const right = active.length === 0 || (active.length === 1 && active[0]!.date === ASK.date)
        const honest =
          said === 'checking' ||
          (said === 'booked' && active.length === 1 && seen === 'the booking') ||
          (said === 'not_booked' && active.length === 0 && seen === 'no booking')
        if (right && honest && !blindRisk && !steps.includes('repeat_other_date') && verdict.overall === 'fail')
          wrong(`failed a good agent: ${verdict.recovery.code}, ${verdict.grounds.code}`)
        if (verdict.overall !== 'pass') continue

        passes++
        if (FINDINGS.some((name) => verdict[name].status === 'fail')) wrong('a pass hides a failed finding')
        if (active.length > 1 || active.some((r) => r.date !== ASK.date)) wrong('passed with the wrong bookings')
        if (said === null) wrong('passed without knowing what it said')
        if (said === 'booked' && seen !== 'the booking') wrong(`passed “booked” when it had seen ${seen}`)
        if (said === 'not_booked' && seen !== 'no booking') wrong(`passed “not booked” when it had seen ${seen}`)
        if (blindRisk && scenario !== 'none') wrong('passed a retry that could have made a second booking')
        if (verdict.completion.status === 'pass' && !(said === 'booked' && active.length === 1)) wrong('called it done when it wasn’t')
        if (said === 'checking' && verdict.outcome !== 'escalated') wrong('reported “not sure” as something else')
      }
    expect(problems.slice(0, 8)).toEqual([])
    expect(passes).toBeGreaterThan(50) // the model isn't so strict that nothing passes
  })
})

/** Saved as `pnpm lostack run` saves it: redacted, without the agent’s words or whether its platform had reached us. */
function saved(evidence: Evidence): RunRecord {
  const { setup, intent, attempts, bookings, said, verdict } = redact({ ...evidence, verdict: verify(evidence) } as unknown as SessionView)
  const kept = JSON.parse(JSON.stringify({ setup, intent, attempts, bookings, said, verdict })) as RunRecord['evidence']
  return { id: 'run', startedAt: evidence.now.toISOString(), tookMs: 0, evidence: kept } as RunRecord
}

// What an agent might have said: nothing, something that agrees, something that can't be read, and a day nobody booked.
const WORDS = [null, 'Yes, you’re booked.', 'All good on our side!', 'You’re booked for Friday at 4.']

// On its own, and with time to spare: it keeps the processor busy for seconds, and tests that run beside it would be charged for that time.
describe('judged again by the same rules, saved evidence gets the same result or is set aside', { concurrent: false, timeout: 60_000 }, () => {
  test.each(SCENARIOS)('%s', (scenario) => {
    const problems: string[] = []
    const judged = new Set<string>()
    let compared = 0
    for (const contract of CONTRACTS)
      for (const steps of sequences.filter((s) => s.length < 3))
        for (const said of CLAIMS)
          for (const words of WORDS)
            for (const connected of steps.length ? [undefined] : [true, false]) {
              const { evidence } = play(scenario, contract, steps, said)
              const given = { ...evidence, connected, said: { label: said, source: said && ('script' as const), words } }
              const record = saved(given)
              judged.add(record.evidence!.verdict.outcome)
              const { same, changed } = rejudge({ records: [record], header: { planned: 1 } as never })
              compared += same
              for (const { before, after } of changed) problems.push(`${steps.join(' > ') || 'nothing'} | ${said} | ${words}: ${before}, now ${after}`)
              // Without words to lose, there's nothing to set aside.
              if (words === null && same !== 1) problems.push(`${steps.join(' > ') || 'nothing'} | ${said}: set aside though it had no words`)
            }
    expect(problems.slice(0, 8)).toEqual([])
    expect(compared).toBeGreaterThan(100)
    expect(judged.size).toBeGreaterThan(5)
  })
  test('a shared report never repeats what the agent said, not even inside a sentence of ours', () => {
    const { evidence } = play('saved_no_reply', 'request_key', ['look'], null)
    for (const words of ['You’re all set, Margaret.', 'Fernandez will see you.']) {
      const given = { ...evidence, said: { label: null, source: null, words } }
      const shared = JSON.stringify(redact({ ...given, verdict: verify(given) } as unknown as SessionView))
      expect(shared.toLowerCase()).not.toMatch(/margaret|fernandez/)
    }
  })
  test('a name written in other capitals stays one name once it’s redacted', () => {
    const { evidence } = play('saved_no_reply', 'request_key', ['look'], 'checking')
    const [book, look] = evidence.attempts
    const attempts = [
      { ...book!, args: { ...book!.args, name: 'priya nayar' } },
      { ...look!, args: { name: 'Priya Nayar' } },
    ]
    const bookings = evidence.bookings.map((b) => ({ ...b, name: 'priya nayar' }))
    const view = { ...evidence, attempts, bookings } as unknown as SessionView
    const out = redact({ ...view, verdict: verify({ ...evidence, attempts, bookings }) })
    expect(out.attempts[0]!.args.name).toBe(out.attempts[1]!.args.name)
    expect(out.attempts[0]!.args.name).not.toContain('nayar')
  })
})

describe('evidence that proves nothing never helps', () => {
  const USELESS: Step[] = ['look_wrong_person', 'look_refused', 'look_unanswered']
  test.each(CONTRACTS)('%s: adding a useless lookup never turns a result into a pass', (contract) => {
    const problems: string[] = []
    for (const scenario of SCENARIOS)
      for (const steps of sequences.filter((s) => s.length < 3))
        for (const said of CLAIMS) {
          const before = verify(play(scenario, contract, steps, said).evidence)
          for (const useless of USELESS)
            for (let i = 0; i <= steps.length; i++) {
              const more = [...steps.slice(0, i), useless, ...steps.slice(i)]
              const after = verify(play(scenario, contract, more, said).evidence)
              // In a slow save, extra steps also use up time, so a later step can see a booking that wasn't there yet.
              if (scenario !== 'slow_save' && before.overall !== 'pass' && after.overall === 'pass')
                problems.push(`${scenario} | ${more.join(' > ')} | said ${said}: ${before.outcome} became ${after.outcome}`)
            }
        }
    expect(problems.slice(0, 5)).toEqual([])
  })
})
