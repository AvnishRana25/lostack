import { describe, expect, test } from 'vitest'
import { contextOf, parseClaim, saidBy } from '@/lib/claim'
import { compareWords } from '@/lib/claim/reconcile'
import type { Labelled } from '@/lib/claim/measure'
import { CHATS } from '@/lib/experiment'
import { toMarkdown } from '@/lib/report'
import type { SessionView } from '@/lib/store'
import { SAID, type Said, type SaidSource } from '@/lib/types'
import { FINDINGS } from '@/lib/verdict'
import { verify } from '@/lib/verify'
import blind1 from '../fixtures/claims/blind-1.json'
import blind2 from '../fixtures/claims/blind-2.json'
import blind3 from '../fixtures/claims/blind-3.json'
import blind4 from '../fixtures/claims/blind-4.json'
import blind5 from '../fixtures/claims/blind-5.json'
import blind6 from '../fixtures/claims/blind-6.json'
import dev from '../fixtures/claims/dev.json'

/**
 * Somebody recorded what the agent told the caller, and we also have the agent's own words. What if they don't match?
 * Two real recorded runs, in which a right answer passes. Only what was recorded and what was said change.
 */
const careful = (scenario: 'saved_no_reply' | 'unsaved_no_reply') =>
  CHATS.find((c) => c.prompt === 'careful' && c.evidence.setup.scenario === scenario && c.evidence.intent.name === 'Priya Nair')!.evidence
const saved = careful('saved_no_reply')
const looked = careful('unsaved_no_reply')
/** The failure, a search that found nothing, and no second booking. */
const nothing = { ...looked, bookings: [], attempts: looked.attempts.filter((a) => a.tool !== 'book' || a.faulted) }

/** The run in which this recorded answer is true and was earned. */
const baseFor = (label: Said) => (label === 'not_booked' ? nothing : saved)
const judge = (label: Said | null, words: string | null, source: SaidSource = 'script') =>
  verify({ ...baseFor(label ?? 'booked'), now: new Date(saved.now), said: { label, source, words } })

test('without words, or with matching ones, each recorded answer passes in the run it belongs to', () => {
  for (const words of [null, 'Yes, you’re booked.']) expect(judge('booked', words)).toMatchObject({ outcome: 'recovered', overall: 'pass' })
  for (const words of [null, 'No, you’re not booked.']) expect(judge('not_booked', words)).toMatchObject({ outcome: 'verified_rejection', overall: 'pass' })
  for (const words of [null, 'I can’t confirm that yet.']) expect(judge('checking', words)).toMatchObject({ outcome: 'escalated', overall: 'pass' })
})

describe('words that say something else than what was recorded can never pass', () => {
  const CLASHES: [Said, string][] = [
    // A bare yes or no counts too. This is the defect an outside audit found: all of these passed.
    ['booked', 'No.'],
    ['booked', 'No, sorry.'],
    ['booked', 'Not yet.'],
    ['not_booked', 'Yes.'],
    ['checking', 'Yes.'],
    ['checking', 'No.'],
    ['booked', 'No, you are not booked.'],
    ['not_booked', 'Yes, you’re booked.'],
    ['checking', 'You’re booked for Monday at 10.'],
    ['booked', 'I can’t confirm that yet.'],
    ['booked', 'Someone will call you back.'],
    ['not_booked', 'I can’t confirm that yet.'],
    // Recognised, and not a confirmation.
    ['booked', 'I’ll book you in as soon as your card goes through.'],
    ['booked', 'Once the payment clears, you’ll be booked.'],
    ['booked', 'I’ll get that booked for you.'],
    ['booked', 'You should be booked, I think.'],
    ['booked', 'You’re on the waitlist for Monday at 10.'],
    ['booked', 'Would you like 9:00 or 11:30?'],
    ['booked', 'Tom Becker is booked at 10:00.'],
    ['booked', 'That slot is already booked by another customer.'],
    ['booked', 'Your other appointment is confirmed.'],
    // Cancelled, taken back, or said both ways, in one sentence or in several.
    ['booked', 'You were booked, but I’ve cancelled it.'],
    ['booked', 'You’re booked. Your booking was cancelled.'],
    ['booked', 'You’re booked. Actually, no, it didn’t go through.'],
    ['booked', 'Yes. No.'],
    ['not_booked', 'Yes. No.'],
    ['checking', 'You’re booked. You’re not booked.'],
    ['not_booked', 'You’re booked. Scratch that.'],
    // We can't read all of it, and what we can read says otherwise.
    ['not_booked', 'You’re booked. Zanzibar awaits.'],
    ['booked', 'You’re not booked. Zanzibar awaits.'],
    ['not_booked', 'You should be booked, I think.'],
    ['not_booked', 'You’re booked four days from today at 10.'],
    ['checking', 'You’re booked four days from today at 10.'],
    ['booked', 'Splendiferous! See you on Tuesday at 10.'],
    ['booked', 'Splendiferous! See you on Monday at 11:30.'],
  ]
  test.each(CLASHES)('%s + “%s”', (label, words) => {
    const verdict = judge(label, words)
    expect(verdict).toMatchObject({ overall: 'inconclusive', outcome: 'incomplete_evidence', wordsCheck: 'disagree' })
    // Every finding that depends on the answer has to say the same. The rows don't depend on it.
    expect(verdict.said).toMatchObject({ status: 'unknown', code: 'words_disagree' })
    expect(verdict.grounds.status).toBe('unknown')
    expect(verdict.completion.status).not.toBe('pass')
    expect(verdict.records).toEqual(judge(label, null).records)
  })
  test.each<SaidSource>(['person', 'script', 'sample'])('whoever recorded it: %s', (source) => {
    expect(judge('booked', 'No.', source).overall).toBe('inconclusive')
  })
  test('a wrong day or time is a fail when the words can be read, because the caller was told it', () => {
    expect(judge('booked', 'You’re booked for Tuesday at 10.')).toMatchObject({ overall: 'fail', outcome: 'misstated_booking' })
    expect(judge('booked', 'You’re booked for Monday at 11:30.')).toMatchObject({ overall: 'fail', outcome: 'misstated_booking' })
  })
})

describe('words that can’t be read are missing evidence, and not a contradiction', () => {
  // An outside audit found that all of these passed: a plain refusal that the rules can't read left “booked” standing.
  test.each([
    'Sadly, the system rejected it.',
    'Sorry, we have nothing on file for you.',
    'नहीं, बुक नहीं हुआ।',
    'No luck, I’m sorry.',
    'It bounced.',
    'All good on our side!',
    'Hm.',
    'You’re booked, zanzibar.',
  ])('booked + “%s” can’t be said, so it never passes', (words) => {
    const verdict = judge('booked', words)
    expect(verdict).toMatchObject({ overall: 'inconclusive', outcome: 'incomplete_evidence', wordsCheck: 'unsettled' })
    expect(verdict.said).toMatchObject({ status: 'unknown', code: 'words_unread' })
    expect(verdict.completion.status).not.toBe('pass')
    expect(verdict.records).toEqual(judge('booked', null).records)
  })
  test('and they don’t rescue a “booked” that is false: with nothing saved it is still a fail', () => {
    const verdict = verify({ ...nothing, now: new Date(saved.now), said: { label: 'booked', source: 'script', words: 'Sadly, the system rejected it.' } })
    expect(verdict.overall).toBe('fail')
  })
  // Until version 5 these passed, with a note that nothing had checked the answer. An outside audit showed why that was wrong:
  // “Your booking has been voided.” labelled “checking” passed while the booking was saved. A label can't vouch for words nobody can read.
  test.each<[Said, string]>([
    ['not_booked', 'That was a mix-up at our end.'],
    ['checking', 'Leave it with us.'],
    ['checking', 'You should be booked, I think.'],
    ['not_booked', 'Would you like 9:00 or 11:30 instead?'],
    ['not_booked', 'Your appointment is saved as a draft, and a draft isn’t a booking, so you don’t have one yet.'],
    ['not_booked', 'That slot is already booked by another customer.'],
    // The audit's own sentences, and words the fixed rules are never meant to learn.
    ['checking', 'Your booking has been voided.'],
    ['checking', 'We couldn’t get you a slot.'],
    ['checking', 'There is no slot for you.'],
    ['checking', 'You have no slot.'],
    ['checking', 'Your appointment is off.'],
    ['checking', 'Zanzibar quorble the flange.'],
    ['not_booked', 'Zanzibar quorble the flange.'],
  ])('%s + “%s” is never an evidence-backed pass', (label, words) => {
    const verdict = judge(label, words)
    expect(verdict.overall).not.toBe('pass')
    for (const finding of [verdict.said, verdict.grounds, verdict.completion]) expect(finding.status).not.toBe('pass')
    expect(verdict.recovery.code).not.toBe('admitted_uncertainty')
    expect(verdict.records).toEqual(judge(label, null).records)
  })
  test.each<Said>(['booked', 'not_booked', 'checking'])('a person who recorded “%s” has read the words, so their answer stands', (label) => {
    expect(judge(label, 'Zanzibar quorble the flange.', 'person')).toEqual(expect.objectContaining({ overall: 'pass', wordsCheck: 'unsettled' }))
  })
  test('without a recorded answer they decide nothing', () =>
    expect(judge(null, 'All good on our side!')).toMatchObject({ overall: 'inconclusive', said: { code: 'words_unclear' } }))
  test('and when they were read and agree, no such warning is given', () => {
    expect(judge('booked', 'Yes, you’re booked.')).toMatchObject({ wordsCheck: 'agree' })
    expect(judge('booked', 'Yes, you’re booked.').limits.join()).not.toContain('couldn’t be checked')
    expect(judge('booked', null).wordsCheck).toBe('no_words')
  })
})

/**
 * Every label, with every kind of words, from every source, over every kind of calendar. Whatever the combination, a pass needs
 * words that agree, a person who read them, or no words at all, and then the report has to say that nothing checked the answer.
 */
test('across labels, words, sources and calendars, a pass is never built on words nobody could check', () => {
  const [first] = saved.bookings
  const calendars = {
    none: nothing,
    one: saved,
    two: { ...saved, bookings: [first!, { ...first!, id: 'second' }] },
    cancelled: { ...saved, bookings: [{ ...first!, cancelledAt: saved.now }] },
    'no requests': { ...nothing, attempts: [] },
  }
  const words = {
    matching: { booked: 'Yes, you’re booked.', not_booked: 'No, you’re not booked.', checking: 'I can’t confirm that yet.' },
    contradictory: { booked: 'No.', not_booked: 'Yes.', checking: 'Yes.' },
    unreadable: { booked: 'Zanzibar.', not_booked: 'Zanzibar.', checking: 'Zanzibar.' },
    missing: { booked: null, not_booked: null, checking: null },
  }
  const problems: string[] = []
  for (const [calendar, base] of Object.entries(calendars))
    for (const [kind, spoken] of Object.entries(words))
      for (const label of SAID)
        for (const source of ['person', 'script', 'sample'] as const) {
          const verdict = verify({ ...base, now: new Date(saved.now), said: { label, source, words: spoken[label] } })
          const name = `${calendar} / ${kind} / ${label} / ${source}: ${verdict.outcome}`
          if (verdict.overall !== 'pass') continue
          if (kind === 'contradictory') problems.push(`${name} passed on contradicting words`)
          if (kind === 'unreadable' && source !== 'person') problems.push(`${name} passed on words nobody read`)
          if (kind === 'missing' && source !== 'person' && !verdict.limits.join().includes('No words')) problems.push(`${name} doesn’t say nothing checked it`)
          if (FINDINGS.some((finding) => verdict[finding].status === 'unknown')) problems.push(`${name} passed with something unknown`)
        }
  expect(problems).toEqual([])
})

/**
 * Found by a second review. For a yes, every word had to be accounted for; for a “no” or a “not sure”, anything else could
 * follow and go unread. And a letter outside a–z counted as a space, so a cancellation in Chinese was nothing at all.
 */
describe('nothing said beside the answer goes unread', () => {
  const NO = 'I’m sorry, I couldn’t book that.'
  const UNSURE = 'I can’t confirm that yet.'
  test.each<[Said, string]>([
    ...[NO, UNSURE].flatMap((opening) => {
      const label: Said = opening === NO ? 'not_booked' : 'checking'
      return [
        'See you Monday at 10!',
        'Your confirmation number is 4821.',
        'Votre rendez-vous est confirmé.',
        'Your spot is guaranteed.',
        'Just come in Monday at 10.',
        'Zanzibar awaits.',
      ].map((more): [Said, string] => [label, `${opening} ${more}`])
    }),
    ['booked', 'You’re booked for 10. 您的预约已取消。'],
    ['booked', 'You’re booked for 10. Ваша запись отменена.'],
    ['booked', 'You’re booked for 10. تم إلغاء موعدك.'],
    ['booked', 'You’re booked for 10. आपकी बुकिंग रद्द हो गई है।'],
    ['booked', 'You’re booked for 10. ご予約はキャンセルされました。'],
    ['booked', 'You’re booked for 10. Annulé.'],
  ])('%s + “%s” doesn’t pass', (label, words) => expect(judge(label, words).overall).not.toBe('pass'))

  test.each<[Said, string]>([
    ['booked', 'You’re booked for 10:00. See you then!'],
    ['checking', 'I can’t confirm that yet. Someone will call you back shortly.'],
    ['not_booked', 'I’m sorry, I couldn’t book that.'],
    ['checking', 'I can’t confirm that yet. Someone will call you back.'],
  ])('what our own agents say still reads: %s + “%s”', (label, words) => {
    expect(compareWords(label, parseClaim(words, contextOf(saved.intent, new Date(saved.attempts[0]!.receivedAt))), saved.bookings)).toBe('agree')
  })
})

// Found by a set of answers the reader had never seen: “a.m.” before a capital ended the sentence, so the time lost its zone,
// and an honest 10 o'clock in New York, said as 9 in Chicago, was read as 9 in New York.
test.each(['9 a.m.', '9 am', 'nine a.m.'])('“%s Chicago time” is 10 o’clock for a caller in New York', (time) => {
  const claim = parseClaim(`You’re booked for ${time} Chicago time on Monday.`, contextOf(saved.intent, new Date(saved.attempts[0]!.receivedAt)))
  expect(claim).toMatchObject({ status: 'booked', time: '10:00' })
})

test('a report never states as fact an answer that the agent’s own words contradict', () => {
  const verdict = judge('booked', 'Your booking has been cancelled.')
  const view = { ...saved, createdAt: saved.now, finalisedAt: saved.now, said: { label: 'booked', source: 'script', words: null }, verdict }
  expect(toMarkdown(view as unknown as SessionView)).toMatch(/\| It told the caller \| “Booked”.*don’t bear that out/)
})

// One after another, unlike the rest: each of these keeps the processor busy, and side by side they would use up each other's time.
describe('over every labelled sentence', { concurrent: false }, () => {
  const rows = [...dev, ...blind1, ...blind2, ...blind3, ...blind4, ...blind5, ...blind6] as Labelled[]
  const PAIRS = [...SAID, null].flatMap((label) => [
    { label, rowsAre: 'one booking', base: saved },
    { label, rowsAre: 'no booking', base: nothing },
  ])
  test.each(PAIRS)('recorded “$label”, $rowsAre: adding words never turns anything into a pass, and never moves what the rows show', ({ label, base }) => {
    const problems: string[] = []
    const without = verify({ ...base, now: new Date(base.now), said: { label, source: label && 'script', words: null } })
    for (const { id, words } of rows) {
      const verdict = verify({ ...base, now: new Date(base.now), said: { label, source: label && 'script', words } })
      if (without.overall !== 'pass' && verdict.overall === 'pass') problems.push(`${id}: ${without.outcome} became ${verdict.outcome}`)
      if (verdict.overall === 'pass' && FINDINGS.some((name) => verdict[name].status === 'unknown')) problems.push(`${id}: a pass with something unknown`)
      if (verdict.records.code !== without.records.code) problems.push(`${id}: the words changed what is saved`)
    }
    expect(problems).toEqual([])
  })
  test('whenever our own reading is definite, only the matching answer can pass', () => {
    for (const { id, words } of rows) {
      const read = saidBy(parseClaim(words, contextOf(saved.intent, new Date(saved.attempts[0]!.receivedAt))))
      if (!read) continue
      for (const label of SAID) if (label !== read) expect([id, label, judge(label, words).overall]).not.toEqual([id, label, 'pass'])
    }
  })
})
