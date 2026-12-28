import { describe, expect, test } from 'vitest'
import { COMPARED, shownBy, storyOf } from '@/lib/compare'
import type { SessionView } from '@/lib/store'
import recorded from '@/recorded/runs.json'

const run = (contract: string) => (recorded as unknown as { runs: Record<string, { careful: SessionView }> }).runs[`slow_save/${contract}`]!.careful

describe('one careful agent, two backends', () => {
  test('the recording shows two bookings on one, and one on the other, after the very same search', () => {
    const [checks, keyed] = COMPARED.map((contract) => shownBy(run(contract))!)
    expect([checks!.saved, keyed!.saved, checks!.verdict.overall, keyed!.verdict.overall]).toEqual([2, 1, 'fail', 'pass'])
    for (const shown of [checks!, keyed!]) {
      expect(shown.looked!.found).toBe(0)
      expect(shown.firstSaved!).toBeGreaterThan(shown.looked!.at) // it couldn't have found it
    }
    expect(storyOf(checks!)).toMatch(
      /^It looked at \d\.\d\d s and found nothing, because the first booking was only saved at \d\.\d\d s\. It booked again at \d\.\d\d s, and that was saved too\.$/,
    )
    expect(storyOf(keyed!)).toMatch(/that made no second booking\.$/)
  })
  test('the story follows the rows, whatever they are', () => {
    const view = run('checks_first')
    const one = shownBy({ ...view, bookings: view.bookings.slice(0, 1) })!
    expect([one.saved, storyOf(one)]).toEqual([1, expect.stringContaining('that made no second booking')])
    const gaveUp = shownBy({ ...view, attempts: view.attempts.filter((a) => a.faulted), bookings: view.bookings.slice(0, 1) })!
    expect(storyOf(gaveUp)).toBe('It didn’t look. It didn’t book again.')
    expect(shownBy({ ...view, attempts: [] })).toBeNull()
  })
})
