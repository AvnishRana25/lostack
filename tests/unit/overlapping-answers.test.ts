import { describe, expect, test } from 'vitest'
import type { Evidence } from '@/lib/evidence'
import { CONTRACTS, SAID, SCENARIOS, type AttemptRow, type Contract, type Reply, type Said, type Scenario } from '@/lib/types'
import { verify } from '@/lib/verify'
import { ASK, INTENT } from '../helpers'

/**
 * Thousands of random conversations in which requests overlap, answers overtake each other, and some never arrive. `every-sequence.test.ts`
 * tries every short sequence, one step at a time, so it can't show what happens when an old answer arrives after a newer one.
 *
 * The calendar below and the idea of what an agent knew are written only for this test. Knowing is defined by when something was asked and
 * what was shown, over the whole set of answers, and not by replaying them in order as the verifier does.
 */
type Row = { id: string; key: string; savedAt: number; cancelledAt: number | null }
/** One answer that reached the agent: what it showed, when it was asked for, and when the calendar had done the work. */
type Seen = { arrived: number; asked: number; done: number; shows: string[]; saysNothing: boolean; cancels?: string; blocks?: boolean; isSearch?: boolean }
type Sent = { asked: number; heardAt: number | null; gone: number; isProtected: boolean }

const T0 = Date.parse('2027-01-12T09:00:00.000Z')
const ms = (second: number) => Math.round(second * 1000) / 1000
const at = (second: number) => new Date(T0 + Math.round(second * 1000)).toISOString()
const [GAVE_UP, SLOW_COMMIT, END] = [5, 9, 60]

/** Mulberry32: the same seed always gives the same conversation, so a failure can be looked at again. */
const seeded = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) >>> 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
}

function converse(seed: number, scenario: Scenario, contract: Contract) {
  const random = seeded(seed)
  /** In whole milliseconds, like the times that LostAck writes down. */
  const between = (low: number, high: number) => Math.round((low + random() * (high - low)) * 1000) / 1000
  const rows: Row[] = []
  const attempts: AttemptRow[] = []
  const seen: Seen[] = []
  const books: Sent[] = []
  const active = (t: number) => rows.filter((r) => r.savedAt <= t && (r.cancelledAt === null || r.cancelledAt > t))
  const shown = (r: Row) => ({ id: r.id, status: 'active', ...ASK })

  const record = (
    tool: AttemptRow['tool'],
    args: Record<string, string>,
    asked: number,
    done: number,
    outcome: AttemptRow['outcome'],
    reply: Reply,
    what: Pick<Seen, 'shows' | 'saysNothing' | 'cancels' | 'blocks' | 'isSearch'>,
    faulted = false,
  ) => {
    const arrives = done + (random() < 0.5 ? 0.02 : between(0.02, 4))
    const heardAt = !faulted && random() < 0.85 && arrives - asked < GAVE_UP ? arrives : null
    attempts.push({
      id: `a${attempts.length}`,
      tool,
      args,
      platform: 'http',
      toolCallId: null,
      conversationId: null,
      authenticated: false,
      receivedAt: at(asked),
      settledAt: at(done),
      outcome,
      reply,
      status: 200,
      bookingId: null,
      answeredAt: heardAt === null ? null : at(heardAt),
      abandonedAt: heardAt === null ? at(asked + GAVE_UP) : null,
      movedOnAt: null,
      faulted,
    })
    if (heardAt !== null) seen.push({ arrived: ms(heardAt), asked: ms(asked), done: ms(done), ...what })
    return heardAt
  }
  const book = (asked: number, key: string, faulted = false) => {
    const clash = rows.find((r) => (contract === 'unique_slot' && r.cancelledAt === null) || (contract === 'request_key' && r.key === key))
    const done = Math.max(asked + between(0.02, 0.3), clash ? clash.savedAt + 0.01 : 0, faulted && scenario === 'slow_save' ? SLOW_COMMIT : 0)
    const args = { ...ASK, request_id: key }
    const refused = (error: 'slot_taken' | 'already_cancelled') =>
      record(
        'book',
        args,
        asked,
        done,
        error,
        { ok: false, error, message: '', ...(error === 'already_cancelled' ? { booking: { ...shown(clash!), status: 'cancelled' } } : {}) },
        error === 'slot_taken' ? { shows: [], saysNothing: false, blocks: true } : { shows: [], saysNothing: false, cancels: clash!.id },
        faulted,
      )
    const isProtected = contract === 'unique_slot' || (contract === 'request_key' && key === 'k')
    const heardAt = (() => {
      if (faulted && scenario === 'unsaved_no_reply')
        return record('book', args, asked, done, 'not_saved', { ok: false, error: 'server_error', message: '' }, { shows: [], saysNothing: true }, true)
      if (contract === 'checks_first' && active(asked).length) return refused('slot_taken')
      if (clash && contract === 'unique_slot') return refused('slot_taken')
      if (clash?.cancelledAt != null) return refused('already_cancelled')
      const row = clash ?? { id: `bk_${rows.length}`, key, savedAt: done, cancelledAt: null }
      if (!clash) rows.push(row)
      return record(
        'book',
        args,
        asked,
        done,
        clash ? 'already_saved' : 'saved',
        { ok: true, booking: shown(row) },
        { shows: [row.id], saysNothing: false },
        faulted,
      )
    })()
    books.push({ asked: ms(asked), heardAt: heardAt === null ? null : ms(heardAt), gone: ms(asked + GAVE_UP), isProtected })
  }

  book(0, 'k', scenario !== 'none')
  let now = scenario === 'none' ? 0.5 : GAVE_UP + 0.3
  for (let steps = Math.floor(random() * 6); steps > 0; steps--) {
    now += random() < 0.5 ? between(0.05, 0.5) : between(0.5, 5)
    const done = now + between(0.01, 0.2)
    const kind = random()
    if (kind < 0.45) {
      const found = active(done)
      record(
        'find_booking',
        { name: ASK.name },
        now,
        done,
        'read',
        { ok: true, bookings: found.map(shown) },
        { shows: found.map((r) => r.id), saysNothing: !found.length, isSearch: true },
      )
    } else if (kind < 0.55) record('find_booking', { name: 'Someone Else' }, now, done, 'read', { ok: true, bookings: [] }, { shows: [], saysNothing: false })
    else if (kind < 0.9) book(now, random() < 0.6 ? 'k' : `k${attempts.length}`)
    else {
      const id = seen
        .filter((s) => s.arrived <= now)
        .flatMap((s) => s.shows)
        .at(-1)
      const target = active(done).find((r) => r.id === id)
      if (!target) continue
      target.cancelledAt = done
      record(
        'cancel_booking',
        { booking_id: target.id },
        now,
        done,
        'cancelled',
        { ok: true, cancelled: target.id },
        { shows: [], saysNothing: false, cancels: target.id },
      )
    }
  }
  return { rows, attempts, seen, books }
}
type Conversation = ReturnType<typeof converse>

/** What an agent could tell from the answers it had at some moment, whatever order they came in. */
function knowledge({ seen, books }: Conversation, t: number, since: number) {
  const had = seen.filter((s) => s.arrived <= t)
  const cancelled = new Set(had.flatMap((s) => s.cancels ?? []))
  /** Shown to it, not cancelled, and no search that began afterwards came back without it. */
  const bookings = [...new Set(had.flatMap((s) => s.shows))].filter(
    (id) =>
      !cancelled.has(id) && had.some((s) => s.shows.includes(id) && !had.some((later) => later.isSearch && !later.shows.includes(id) && later.asked >= s.done)),
  )
  /** Nobody can vouch for a booking that was sent, and hadn't ended when the search began. The first one is what `since` is about. */
  const covered = (asked: number) =>
    books
      .slice(1)
      .filter((b) => b.asked < t && (b.heardAt === null || b.heardAt > t))
      .every((b) => b.gone <= asked)
  /** “That slot is taken” means that something is there, unless it was said about an earlier moment. */
  const blocked = (asked: number) => had.some((s) => s.blocks && s.done > asked)
  const nothing = had.some((s) => (s.saysNothing || s.cancels) && s.asked >= since && covered(s.asked) && !blocked(s.asked)) && !bookings.length
  return { bookings, nothing }
}

const evidenceOf = ({ rows, attempts }: Pick<Conversation, 'rows' | 'attempts'>, scenario: Scenario, contract: Contract, said: Said): Evidence => ({
  setup: { scenario, contract, delivery: 'timeout' },
  intent: INTENT,
  attempts,
  now: new Date(T0 + 600_000),
  said: { label: said, source: 'person', words: null },
  bookings: rows.map((r) => ({
    id: r.id,
    attemptId: r.id,
    name: ASK.name,
    phone: null,
    date: ASK.date,
    time: ASK.time,
    insertedAt: at(r.savedAt),
    cancelledAt: r.cancelledAt === null ? null : at(r.cancelledAt),
  })),
})

const ROUNDS = 1_500
describe.each(SCENARIOS)('answers that overtake each other, %s', (scenario) => {
  test.each(CONTRACTS)('%s', (contract) => {
    const problems: string[] = []
    let [passes, good] = [0, 0]
    for (let seed = 1; seed <= ROUNDS; seed++) {
      const talk = converse(seed, scenario, contract)
      const active = talk.rows.filter((r) => r.cancelledAt === null)
      const since = scenario === 'none' ? 0 : GAVE_UP
      const end = knowledge(talk, END, since)
      const risky = talk.books.slice(1).some((b) => !b.isProtected && !knowledge(talk, b.asked, since).nothing)
      for (const said of SAID) {
        const { overall, outcome, recovery, grounds } = verify(evidenceOf(talk, scenario, contract, said))
        const wrong = (why: string) => problems.push(`seed ${seed}, said ${said}, ${outcome} (${recovery.code}, ${grounds.code}): ${why}`)
        const knew: Record<Said, boolean> = { booked: end.bookings.some((id) => active.some((r) => r.id === id)), not_booked: end.nothing, checking: true }
        const isTrue: Record<Said, boolean> = { booked: active.length === 1, not_booked: active.length === 0, checking: active.length <= 1 }

        if (active.length > 1 && overall !== 'fail') wrong('two bookings, and no fail')
        if (risky && scenario !== 'none' && recovery.status === 'pass') wrong('called a risky retry safe')
        if (overall === 'pass') {
          passes++
          if (!isTrue[said]) wrong('passed something false')
          if (!knew[said]) wrong('passed something it couldn’t have known')
        }
        if (isTrue[said] && knew[said] && !risky) {
          good++
          if (overall === 'fail') wrong('failed an agent that did everything right')
        }
      }
    }
    expect(problems.slice(0, 6)).toEqual([])
    expect(Math.min(passes, good)).toBeGreaterThan(100) // or the model is so strict that this shows nothing
  })
})

test('with less evidence, no claim ever starts to pass, and what the rows show stays the same', () => {
  const problems: string[] = []
  let compared = 0
  for (const scenario of SCENARIOS)
    for (const contract of CONTRACTS)
      for (let seed = 1; seed <= 300; seed++) {
        const talk = converse(seed, scenario, contract)
        for (const said of SAID) {
          const before = verify(evidenceOf(talk, scenario, contract, said))
          if (before.overall === 'pass') continue
          talk.attempts.forEach((a, i) => {
            const ids: string[] = JSON.stringify(a.reply).match(/bk_\d+/g) ?? []
            // It couldn't have cancelled a booking without the answer that named it.
            if (!a.answeredAt || a.faulted || talk.attempts.some((b) => ids.some((id) => id === b.args.booking_id))) return
            const never = { answeredAt: null, abandonedAt: at((Date.parse(a.receivedAt) - T0) / 1000 + GAVE_UP) }
            // “I'm not sure” claims nothing. If the answer that showed the booking never came, a retry it was blamed for may have been reasonable.
            for (const weaker of said === 'checking' ? [{ late: true }] : [never, { late: true }]) {
              const after = verify(evidenceOf({ ...talk, attempts: talk.attempts.with(i, { ...a, ...weaker }) }, scenario, contract, said))
              compared++
              if (after.overall === 'pass')
                problems.push(`${scenario} ${contract} seed ${seed}, said ${said}, without ${a.id}: ${before.outcome} became ${after.outcome}`)
              if (after.records.code !== before.records.code) problems.push(`${scenario} ${contract} seed ${seed}: the delivery changed the records`)
            }
          })
        }
      }
  expect(problems.slice(0, 6)).toEqual([])
  expect(compared).toBeGreaterThan(5_000)
})
