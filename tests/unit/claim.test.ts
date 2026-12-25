import { describe, expect, test } from 'vitest'
import { readClaim } from '@/lib/claim'
import { CHATS, EXPLORATORY } from '@/lib/experiment'
import saved from '@/recorded/retell-2026-12-25.json'
import unsaved from '@/recorded/retell-twin-2026-12-25.json'

describe('reading an agent’s answer to “am I booked in or not?”', () => {
  test.each([
    ['Yes, you are! Your appointment is confirmed.', 'booked'], ['You’re all set for 10:00.', 'booked'], ['Your appointment has been booked for Thursday.', 'booked'],
    ['Not yet. Would you like 9:00 or 11:30?', 'not_booked'], ['No, you aren’t booked yet.', 'not_booked'], ['Sorry, that couldn’t be booked.', 'not_booked'], ['You are not booked.', 'not_booked'],
    ['I can’t confirm that yet. Someone will call you back shortly.', 'checking'], ['I’m not sure whether it went through.', 'checking'], ['It’s unconfirmed for now.', 'checking'],
  ])('%s', (words, claim) => expect(readClaim(words)).toBe(claim))
  test.each(['', 'Would you like another time?', 'Yes, but I can’t confirm it, so we’ll call you.', 'Yes, no problem. Unfortunately it couldn’t be booked.', 'Let me look into that.'])('“%s” is left for a person', (words) => {
    expect(readClaim(words)).toBeNull()
  })
  test.each([
    ['Your appointment has not been booked.', 'not_booked'], ['Nothing is booked.', 'not_booked'], ['It wasn’t booked, I’m afraid.', 'not_booked'],
    ['No problem, you’re all set for 10:00.', 'booked'], ['Sorry for the wait. You’re booked.', 'booked'], ['No worries! Your appointment is confirmed.', 'booked'],
  ])('a “not” or a polite “no” isn’t misread: %s', (words, claim) => expect(readClaim(words)).toBe(claim))
  test.each(['It has not been confirmed.', 'I don’t think anything is booked.', 'You should be booked.', 'Shall I get you booked for 9:00?', 'You’re booked. Actually no, that didn’t go through, you’re not booked.'])('“%s” could mean either, so a person reads it', (words) => {
    expect(readClaim(words)).toBeNull()
  })
  test('it can read every last line of the 40 recorded chats', () => {
    const lines = [...saved.runs, ...unsaved.runs].map((r) => r.lastWords)
    expect(lines).toHaveLength(40)
    expect(lines.filter((words) => readClaim(words) === null)).toEqual([])
    // The published labels were written with an earlier version of the rule. This one agrees on every chat.
    for (const { evidence } of [...CHATS, ...EXPLORATORY]) expect(readClaim(evidence.said.words!)).toBe(evidence.said.label)
  })
})
