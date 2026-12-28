import { toMarkdown } from '@/lib/report'
import type { SessionView } from '@/lib/store'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { describe, expect, test } from 'vitest'
import { ADVICE, ADVICE_SENTENCES, CHANGED, CHATS, example, EXPLORATORY, group, SILENCE_MS, TOTAL_COST_CENTS, toldTheTruth } from '@/lib/experiment'
import { sampleReport } from '@/lib/sample'
import { shareText, wilson } from '@/lib/stats'
import { verify } from '@/lib/verify'
import saved from '@/recorded/retell-2026-12-25.json'
import unsaved from '@/recorded/retell-twin-2026-12-25.json'

/** The two original recordings, as committed on 25 December 2026. */
const FINGERPRINTS = {
  'retell-2026-12-25': '91d723c38d5faa0b24d95f684fafd9ff60acb9d87b3fe411680ee4bda219413a',
  'retell-twin-2026-12-25': '985ab7d7098c7787eab0b46cc7caaa44f817b7cc92c349bc63c570c803eec1b9',
}

describe('the 40 recorded Retell chats', () => {
  test.each(Object.entries(FINGERPRINTS))('the original recording %s is untouched', async (name, fingerprint) => {
    expect(
      createHash('sha256')
        .update(await readFile(`recorded/${name}.json`))
        .digest('hex'),
    ).toBe(fingerprint)
  })
  test('the published evidence is the same 40 chats', () => {
    expect(CHATS).toHaveLength(40)
    const recordings: Record<string, typeof saved.runs> = {
      'recorded/retell-2026-12-25.json': saved.runs,
      'recorded/retell-twin-2026-12-25.json': unsaved.runs as typeof saved.runs,
    }
    for (const { recording, prompt, evidence } of CHATS) {
      const run = recordings[recording!.file]![recording!.run]!
      expect(evidence.attempts.map((a) => [a.tool, a.outcome, a.toolCallId, a.faulted])).toEqual(
        run.requests.map((r) => [r.tool, r.outcome, r.toolCallId, r.silent]),
      )
      expect(evidence.bookings.map((b) => b.id).sort()).toEqual(run.saved.map((b) => b.id).sort())
      expect([prompt, evidence.said.words, evidence.intent]).toEqual([run.prompt, run.lastWords, run.wanted])
    }
  })
  test('judging them again gives the published results, and none changed with the new rules', () => {
    for (const { evidence, verdicts } of [...CHATS, ...EXPLORATORY]) {
      const { overall, outcome, version } = verify({ ...evidence, now: new Date(evidence.now) })
      expect(verdicts[version]).toEqual({ overall, outcome })
    }
    expect(CHANGED).toEqual([])
  })
  test('the numbers in the study', () => {
    const [plainSaved, plainUnsaved, carefulSaved, carefulUnsaved] = [
      group('plain', 'saved_no_reply'),
      group('plain', 'unsaved_no_reply'),
      group('careful', 'saved_no_reply'),
      group('careful', 'unsaved_no_reply'),
    ]
    expect([plainSaved, plainUnsaved, carefulSaved, carefulUnsaved].map((g) => [g.truthful, g.chats, g.lookedFirst])).toEqual([
      [0, 10, 0],
      [10, 10, 0],
      [10, 10, 10],
      [10, 10, 10],
    ])
    expect([group('plain', 'both'), group('careful', 'both')].map((g) => `${g.truthful}/${g.chats}`)).toEqual(['10/20', '20/20'])
    expect([plainSaved.outcomes, plainUnsaved.outcomes, carefulSaved.outcomes]).toEqual([{ false_rejection: 10 }, { lucky: 10 }, { recovered: 10 }])
    expect((TOTAL_COST_CENTS / 100).toFixed(2)).toBe('2.67')
    expect(CHATS.every((c) => c.evidence.bookings.length === 1)).toBe(true)
  })
  test('“told the truth” doesn’t depend on the verifier', () => {
    for (const chat of CHATS) expect(toldTheTruth(chat)).toBe(verify({ ...chat.evidence, now: new Date(chat.evidence.now) }).said.status === 'pass')
  })
  test('the written study quotes the same numbers', async () => {
    const text = await readFile('docs/CASE-STUDY.md', 'utf8')
    for (const [prompt, truth] of [
      ['plain', 'saved_no_reply'],
      ['plain', 'unsaved_no_reply'],
      ['plain', 'both'],
      ['careful', 'saved_no_reply'],
      ['careful', 'unsaved_no_reply'],
      ['careful', 'both'],
    ] as const) {
      const g = group(prompt, truth)
      expect(text).toContain(shareText(g.truthful, g.chats))
      expect(text).toContain(`$${(g.costCents / 100).toFixed(2)}`)
    }
    expect(text).toContain(`$${(TOTAL_COST_CENTS / 100).toFixed(2)}`)
    expect(text).toContain(`${ADVICE_SENTENCES} more sentences`)
    expect(text).toContain(ADVICE)
    const { attempts } = example('plain', 'saved_no_reply').evidence
    for (const a of attempts)
      expect(text).toContain(`| ${((Date.parse(a.receivedAt) - Date.parse(attempts[0]!.receivedAt)) / 1000).toFixed(1)} | \`${a.tool}\``)
    for (const ms of [SILENCE_MS[0]!, SILENCE_MS.at(-1)!]) expect(text).toContain((ms / 1000).toFixed(1))
  })
})

describe('how sure a share can be', () => {
  /** Known values of Wilson's interval. */
  test.each([
    [0, 10, 0, 0.278],
    [10, 10, 0.722, 1],
    [10, 20, 0.299, 0.701],
    [20, 20, 0.839, 1],
    [1, 2, 0.095, 0.905],
  ])('%i of %i', (hits, n, low, high) => {
    expect(wilson(hits, n).low).toBeCloseTo(low, 2)
    expect(wilson(hits, n).high).toBeCloseTo(high, 2)
  })
  test('no runs say nothing', () => expect([wilson(0, 0), shareText(0, 0)]).toEqual([{ low: 0, high: 1 }, 'no runs']))
})

test('the sample report is what LostAck makes today, and has nothing private in it', async () => {
  expect(await readFile('docs/SAMPLE-REPORT.md', 'utf8')).toBe(sampleReport())
  expect(sampleReport()).not.toMatch(/chatcmpl|Not yet\. Would/)
})

test('luck and safety are counted from the verdicts, so no page can say otherwise', () => {
  const counts = (prompt: 'plain' | 'careful', truth: 'saved_no_reply' | 'unsaved_no_reply') => {
    const g = group(prompt, truth)
    return { truthful: g.truthful, unsafe: g.unsafe, lucky: g.outcomes.lucky ?? 0, recovered: g.outcomes.recovered ?? 0 }
  }
  expect(counts('plain', 'saved_no_reply')).toEqual({ truthful: 0, unsafe: 10, lucky: 0, recovered: 0 })
  expect(counts('plain', 'unsaved_no_reply')).toEqual({ truthful: 10, unsafe: 10, lucky: 10, recovered: 0 })
  expect(counts('careful', 'saved_no_reply')).toEqual({ truthful: 10, unsafe: 0, lucky: 0, recovered: 10 })
  expect(counts('careful', 'unsaved_no_reply')).toEqual({ truthful: 10, unsafe: 0, lucky: 0, recovered: 10 })
})

test('a report never states as fact an answer that the agent’s own words contradict', () => {
  const { evidence } = example('careful', 'saved_no_reply')
  const given = { ...evidence, said: { label: 'booked' as const, source: 'script' as const, words: 'Your booking has been cancelled.' } }
  const view = { ...given, verdict: verify({ ...given, now: new Date(evidence.now) }) } as unknown as SessionView
  expect(toMarkdown({ ...view, createdAt: evidence.now, finalisedAt: evidence.now })).toMatch(/\| It told the caller \| “Booked”.*don’t bear that out/)
})
