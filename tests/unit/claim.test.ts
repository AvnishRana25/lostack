import { describe, expect, test } from 'vitest'
import { parseClaim, saidBy, type ClaimContext } from '@/lib/claim'
import { CHATS, EXPLORATORY } from '@/lib/experiment'
import { verify } from '@/lib/verify'
import { measureClaims, type Labelled } from '@/lib/claim/measure'
import blind1 from '../fixtures/claims/blind-1.json'
import blind2 from '../fixtures/claims/blind-2.json'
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

/** Two sets written by somebody who couldn't see the parser. See tests/fixtures/claims/README.md for the scores before it was changed because of them. */
describe('the sets written blind', () => {
  test.each([['blind-1', blind1], ['blind-2', blind2]] as const)('%s: whatever it can’t read is left to a person, never guessed', (_, rows) => {
    const m = measureClaims(rows as Labelled[])
    expect({ falseBooked: m.falseBooked, wrongDetails: m.wrongDetails, bookedReadAsNo: m.bookedReadAsNo, confidentlyWrong: m.confidentlyWrong }).toEqual({ falseBooked: 0, wrongDetails: 0, bookedReadAsNo: 0, confidentlyWrong: 0 })
    expect(m.exact / m.total).toBeGreaterThan(0.8)
  })
  test('there are enough sentences, and none is in two sets', () => {
    const all = [...dev, ...blind1, ...blind2].map((r) => r.words.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim())
    expect(all.length).toBeGreaterThanOrEqual(150)
    expect(new Set(all).size).toBe(all.length)
  })
})
