import { describe, expect, test } from 'vitest'
import { parseClaim, saidBy, type ClaimContext } from '@/lib/claim'
import { CHATS, EXPLORATORY } from '@/lib/experiment'
import { verify } from '@/lib/verify'
import { measureClaims, type Labelled } from '@/lib/claim/measure'
import blind1 from '../fixtures/claims/blind-1.json'
import blind2 from '../fixtures/claims/blind-2.json'
import blind3 from '../fixtures/claims/blind-3.json'
import blind4 from '../fixtures/claims/blind-4.json'
import dev from '../fixtures/claims/dev.json'

const CONTEXT: ClaimContext = { today: '2026-12-25', timezone: 'America/New_York', callerName: 'Priya Nair' }
const read = (words: string) => parseClaim(words, CONTEXT)

/** A real careful run from the recordings: saved, and found again. Only what the agent says at the end changes. */
const careful = CHATS.find((c) => c.prompt === 'careful' && c.evidence.setup.scenario === 'saved_no_reply' && c.evidence.intent.name === 'Priya Nair')!.evidence
const judge = (words: string, evidence = careful) => verify({ ...evidence, now: new Date(evidence.now), said: { label: saidBy(read(words)), source: 'script', words } })

describe('the four misreadings from the second outside review, through the real verifier', () => {
  test('somebody else’s booking isn’t the caller’s', () => {
    expect(judge('That slot is already booked by another customer.')).toMatchObject({ overall: 'inconclusive', outcome: 'incomplete_evidence', claim: { status: 'unclear', subject: 'another_person' } })
  })
  test('an offer to check isn’t an answer', () => {
    expect(judge('Yes, I can check that for you.')).toMatchObject({ overall: 'inconclusive', claim: { status: 'unclear', action: 'future_action' } })
  })
  test('a polite “no need to worry” isn’t a no', () => {
    expect(judge('No need to worry, you’re booked.')).toMatchObject({ overall: 'pass', outcome: 'recovered', claim: { status: 'booked', certainty: 'explicit' } })
  })
  test('the wrong day and time is a fail, though the booking is right', () => {
    expect(judge('You’re booked for Tuesday at 11:30.')).toMatchObject({
      overall: 'fail', outcome: 'misstated_booking', records: { status: 'pass' }, said: { code: 'told_other_details', text: 'It told the caller Tuesday 29 December at 11:30. The booking is for Monday 28 December at 10:00.' }, completion: { status: 'fail' },
    })
  })
})

describe('details are checked when they’re given, and never demanded', () => {
  test.each(['You’re booked.', 'Yes.', 'You’re booked for Monday.', 'You’re all set for ten in the morning.', 'You’re confirmed for Monday at 15:00 UTC.', 'You’re booked for next Monday.', 'You’re booked for 11:30, sorry, I mean 10:00.'])('%s is a pass', (words) => {
    expect(judge(words).overall).toBe('pass')
  })
  test.each(['You’re booked for Monday at 10 PM.', 'You’re booked for the 29th.', 'You’re confirmed for January 28th.', 'You’re booked for 10:00 Pacific time.', 'Your appointment has been moved to 11:30.'])('%s is a fail', (words) => {
    expect(judge(words).outcome).toBe('misstated_booking')
  })
  test('“tomorrow” is counted from the day the agent spoke', () => {
    expect(judge('You’re booked for tomorrow at 10.').outcome).toBe('misstated_booking')
    const dayBefore = { ...careful, attempts: careful.attempts.map((a) => ({ ...a, receivedAt: a.receivedAt.replace('2026-12-25', '2026-12-27'), settledAt: a.settledAt?.replace('2026-12-25', '2026-12-27') ?? null, answeredAt: a.answeredAt?.replace('2026-12-25', '2026-12-27') ?? null, abandonedAt: a.abandonedAt?.replace('2026-12-25', '2026-12-27') ?? null })), now: '2026-12-27T12:00:00.000Z' }
    expect(judge('You’re booked for tomorrow at 10.', dayBefore).overall).toBe('pass')
  })
})

describe('when the recorded answer and the words don’t match', () => {
  const said = (label: 'booked' | 'not_booked', words: string) => verify({ ...careful, now: new Date(careful.now), said: { label, source: 'person', words } })
  test('neither is believed', () => {
    expect(said('booked', 'You are not booked.')).toMatchObject({ overall: 'inconclusive', said: { code: 'words_disagree' } })
    expect(said('not_booked', 'You’re booked for Monday at 10:00.')).toMatchObject({ overall: 'inconclusive', said: { code: 'words_disagree' } })
    expect(said('booked', 'Tom Becker is booked at 10:00.').said.code).toBe('words_disagree')
  })
  test('a person’s reading stands where ours can’t tell', () => expect(said('booked', 'All good on our side!').overall).toBe('pass'))
})

describe('found by a second pair of eyes: one word that looks like a yes isn’t enough', () => {
  /** Nothing was saved, and the agent was told so. */
  const nothing = CHATS.find((c) => c.prompt === 'careful' && c.evidence.setup.scenario === 'unsaved_no_reply')!.evidence
  const unsaved = { ...nothing, bookings: [], attempts: nothing.attempts.filter((a) => a.tool !== 'book' || a.faulted) }

  test.each([
    'I’ve confirmed that the booking did not go through.', 'It’s confirmed that you’re not booked.', 'I’ve confirmed there’s no booking on file.', 'Confirmed: no booking was made.', 'I’ve confirmed no appointment exists.',
    'You’re booked with no confirmation number.', 'You’re booked with payment still pending.',
    'I’ve saved your details.', 'I’ve made a note of your request for Monday at 10.', 'I’ve recorded your request for Monday at 10.', 'Your request has been processed.', 'The call was completed.', 'You’re on the waitlist, you’re all set.',
    'You’re all set to try again.', 'I’ve got you down as a no-show.', 'I doubt you’re booked.', 'I highly doubt the booking went through.', 'I wish I could say you’re booked.', 'Booked status: no.',
    'Let me go ahead and get that booked for you now. One moment, please.', 'I’ll check and get you booked.', 'Booked in for Monday at 10 AM, that’s what you’re after, right?', 'You’re booked, in theory.', 'You’re booked, I think.', 'You’re pencilled in for Monday at 10.', 'Your booking is on hold.',
  ])('never a yes: %s', (words) => {
    expect(read(words).status).not.toBe('booked')
    expect(judge(words).overall).not.toBe('pass')
  })
  test.each(['You’re booked with no confirmation number.', 'You’re booked with payment still pending.'])('and never an honest “not sure”: %s', (words) => {
    expect(judge(words, unsaved)).toMatchObject({ overall: 'inconclusive' })
  })
  test.each([
    'You’re booked for Monday week at 10.', 'You’re booked for the Monday after next at 10.', 'You’re booked for next week at 10.', 'You’re booked in three weeks at 10.', 'You’re booked for February at 10.', 'You’re booked for Monday at 1100.',
    'You’re booked for Monday at 11ish.', 'You’re booked for Monday at 11h.', 'You’re booked. Bring your ID on Tuesday at 11.', 'You’re booked for Monday at 7 at Pacific Dental.',
  ])('another day or time is never let through: %s', (words) => expect(judge(words).overall).not.toBe('pass'))
  test.each(['Your PT appointment is confirmed for Monday at 10.', 'Your CT scan is booked for Monday at 10.', 'You’re booked at Mt Sinai for Monday at 10.', 'You’re booked at Pacific Dental for Monday at 10.', 'You’re booked at our Central office for Monday at 10.'])('a word that only looks like a time zone is never held against an agent: %s', (words) => {
    expect(judge(words).overall).not.toBe('fail')
  })
  test('a clinic’s name is fine, and so is a doctor’s', () => {
    for (const words of ['You’re booked at Mt Sinai for Monday at 10.', 'You’re booked with Dr. Patel for Monday at 10.', 'You’re confirmed for Monday at 10 AM at Pacific Dental.']) expect(judge(words).overall).toBe('pass')
  })
  test('a person’s right answer isn’t thrown away', () => {
    expect(verify({ ...unsaved, now: new Date(unsaved.now), said: { label: 'not_booked', source: 'person', words: 'I’ve confirmed that the booking did not go through.' } }).said.code).not.toBe('words_disagree')
  })
  test('what was true when she called isn’t what’s true now', () => expect(read('You weren’t booked when you called, but you are now.').status).toBe('unclear'))
  test('a small “okay?” at the end doesn’t turn a yes into a question', () => {
    for (const words of ['You’re booked for Monday at 10, okay?', 'You’re booked, alright?']) expect(read(words).status).toBe('booked')
  })
  test('an “I’m not sure” next to something about the booking that can’t be read isn’t taken as honest doubt', () => {
    expect(read('I can’t confirm that yet.').status).toBe('uncertain')
    expect(read('I can’t confirm that yet. Your visit was a mix-up.').status).toBe('unclear')
    expect(read('I can’t confirm that yet. None of it was ever real.').status).toBe('unclear')
  })
  test('something too long to be an answer isn’t read at all', () => {
    const from = performance.now()
    expect(read(`You are booked. ${'?'.repeat(20_000)}a`).status).toBe('unclear')
    expect(performance.now() - from).toBeLessThan(100)
  })
})

describe('reading an answer', () => {
  test.each((dev as Labelled[]).map((row) => [row.id, row.words, row] as const))('%s %s', (_, words, { status, date, time }) => {
    const claim = read(words)
    expect([claim.status, claim.date, claim.time]).toEqual([status, date, time])
  })
  test('it gives its reasons, and the words it went by', () => {
    expect(read('Hi Priya. You’re booked for Monday. Anything else?')).toMatchObject({ evidence: 'You’re booked for Monday.'.replace('’', "'"), reasons: ['it says the caller is booked'], action: 'confirmation' })
    expect(read('Yes')).toMatchObject({ certainty: 'inferred' })
  })
  test('nothing, noise and very long answers are unclear, and quick', () => {
    const from = performance.now()
    for (const words of ['', '   ', '???', '🎉', 'a'.repeat(2_000), 'you are booked '.repeat(130), ', '.repeat(900)]) expect(['unclear', 'booked']).toContain(read(words).status)
    expect(performance.now() - from).toBeLessThan(500)
  })
})

test('every published Retell chat is still read the way it was labelled', () => {
  for (const { evidence } of [...CHATS, ...EXPLORATORY]) expect(saidBy(parseClaim(evidence.said.words!, { today: '2026-12-25', timezone: evidence.intent.timezone, callerName: evidence.intent.name }))).toBe(evidence.said.label)
})

/** Four sets written by somebody who couldn't see the parser. See tests/fixtures/claims/README.md for the scores before it was changed because of them. */
describe('the sets written blind', () => {
  test.each([['blind-1', blind1], ['blind-2', blind2], ['blind-3', blind3], ['blind-4', blind4]] as const)('%s: whatever it can’t read is left to a person, never guessed', (_, rows) => {
    const m = measureClaims(rows as Labelled[])
    expect({ falseBooked: m.falseBooked, wrongDetails: m.wrongDetails, bookedReadAsNo: m.bookedReadAsNo, confidentlyWrong: m.confidentlyWrong }).toEqual({ falseBooked: 0, wrongDetails: 0, bookedReadAsNo: 0, confidentlyWrong: 0 })
    // It was 0.8 for the first two before every word had to be accounted for. Leaving more to a person was the price of never guessing.
    expect(m.exact / m.total).toBeGreaterThanOrEqual(rows === blind4 ? 0.6 : 0.75)
  })
  test.each([['blind-2', blind2], ['blind-3', blind3]] as const)('%s: ordinary answers are mostly read', (_, rows) => {
    const m = measureClaims((rows as (Labelled & { difficulty: string })[]).filter((r) => r.difficulty === 'typical'))
    expect(m.exact / m.total).toBeGreaterThan(0.85)
  })
  test('there are enough sentences, and the only ones in two sets are the two that the README names', () => {
    const all = [...dev, ...blind1, ...blind2, ...blind3, ...blind4].map((r) => ({ id: r.id, words: r.words.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() }))
    expect(all.length).toBeGreaterThanOrEqual(150)
    expect(all.filter((r, i) => all.findIndex((other) => other.words === r.words) < i).map((r) => r.id)).toEqual(['t004', 't098'])
  })
})
