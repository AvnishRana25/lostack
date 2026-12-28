import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'
import { parse } from 'yaml'
import { runCommand } from '@/cli/command'
import { driver, type Drive } from '@/cli/drivers'
import { execute, type Options, type RunRecord } from '@/cli/execute'
import { createJournal, readJournal } from '@/cli/journal'
import { measure as measureOf, type Measures } from '@/cli/measure'
import { pick, rejudge, rejudgedText, runText } from '@/cli/inspect'
import { planText, summaryText } from '@/cli/print'
import { identify } from '@/cli/provenance'
import { fingerprint, plan, readSpec, SpecError, type Spec } from '@/cli/spec'
import { brokenRules, compare, dropByChance, ratesOf, summarise, type Summary } from '@/cli/summary'
import { example } from '@/lib/experiment'
import { testFile } from '@/lib/repeat'
import type { SessionView } from '@/lib/store'
import { CONTRACTS, DELIVERIES, SCENARIOS } from '@/lib/types'
import { verify } from '@/lib/verify'

const FILE = { version: 1, agent: 'careful', scenarios: ['saved_no_reply', 'unsaved_no_reply'], backend: 'request_key', repetitions: 3 }
const spec = (change: object = {}) => readSpec({ ...FILE, ...change }, 'test')
const PAID = { agent: undefined, agents: [{ driver: 'retell', models: ['m1'], prompts: ['plain'], cents_per_run: 10 }] }

/** Real recorded chats, standing in for whatever the driver would have brought back. */
const viewOf = (prompt: 'plain' | 'careful'): SessionView => {
  const { evidence } = example(prompt, 'saved_no_reply')
  return {
    ...evidence,
    attempts: [...evidence.attempts],
    bookings: [...evidence.bookings],
    verdict: verify({ ...evidence, now: new Date(evidence.now) }),
  } as unknown as SessionView
}
const GOOD = viewOf('careful')
const BAD = viewOf('plain')
const file = async () => join(await mkdtemp(join(tmpdir(), 'lostack-cli-')), 'runs.jsonl')
const TARGET = { url: 'http://localhost:3100', version: '1', verifier: 3, build: 'b1' }
const RECORDS = { abandoned: [], unreadable: [] }
const summaryOf = (s: Spec, records: RunRecord[], baseline?: Summary) =>
  summarise(
    s,
    plan(s),
    { ...RECORDS, records, header: { type: 'lostack-results', version: 2, name: s.name, fingerprint: fingerprint(s), planned: 0, startedAt: '' } },
    { invocation: 'now', baseline },
  )
/** A start of the command, as main.ts makes one. */
const go = async (s: Spec, path: string, drive: Drive, change: Partial<Options> = {}) => {
  const progress = await execute(s, path, drive, { provenance: await identify(s, TARGET), limitCents: 0, ...change })
  const journal = (await readJournal(path))!
  return { ...progress, journal, summary: summarise(s, plan(s), journal, { invocation: progress.invocation }) }
}

describe('the test file', () => {
  test('the published examples are valid', async () => {
    const read = async (name: string) => readSpec(parse(await readFile(`examples/${name}.yaml`, 'utf8')), name)
    expect(plan(await read('reliability'))).toHaveLength(15)
    expect(plan(await read('retell-270'))).toHaveLength(270)
    expect(plan(await read('matrix/5-independent-agent'))).toHaveLength(64)
    expect(
      await Promise.all(['1-scripted', '2-retell-advice', '3-retell-callers', '4-vapi-first'].map(async (name) => plan(await read(`matrix/${name}`)).length)),
    ).toEqual([96, 120, 240, 30]) // as docs/VALIDATION.md says
  })
  test.each<[string, object, RegExp]>([
    ['no failures', { scenarios: [] }, /scenarios/],
    ['no backend', { backend: [] }, /backend/],
    ['a misspelt failure', { scenarios: 'saved' }, /scenarios/],
    ['a misspelt rule', { assertions: { max_bookings: 1 } }, /assertions/],
    ['no agent', { agent: undefined }, /agent/],
    ['an agent with no command', { agent: 'mine' }, /run/],
    ['no repetitions', { repetitions: 0 }, /repetitions/],
    ['another version', { version: 2 }, /version/],
    ['a timeout longer than a slow save', { timeout_seconds: 9 }, /timeout/],
    ['an unreachable minimum', { assertions: { min_judged: 9 } }, /min_judged/],
    [
      'two agents with one name',
      {
        agent: undefined,
        agents: [
          { driver: 'sample', style: 'hasty' },
          { driver: 'sample', style: 'hasty' },
        ],
      },
      /same name/,
    ],
  ])('%s is a mistake, and says where', (_, change, where) => {
    expect(() => spec(change)).toThrow(SpecError)
    expect(() => spec(change)).toThrow(where)
  })
  test('the file a report offers is valid, whatever was tested, and brings its twin', () => {
    for (const scenario of SCENARIOS)
      for (const contract of CONTRACTS)
        for (const delivery of DELIVERIES) {
          const made = readSpec(parse(testFile({ scenario, contract, delivery })), 'x')
          expect(made).toMatchObject({ backends: [contract], repetitions: 5 })
          expect(made.scenarios).toHaveLength(scenario.endsWith('saved_no_reply') ? 2 : 1)
        }
  })
  test('an empty file is a mistake', () => expect(() => readSpec(parse(''), 'x')).toThrow(SpecError))
  test('every combination runs, in an order set by the seed', () => {
    const wide = spec({ backend: ['request_key', 'unique_slot'], silence: ['timeout', 'error'] })
    const ids = plan(wide).map((r) => r.id)
    expect(new Set(ids).size).toBe(2 * 2 * 2 * 3)
    expect(plan(wide).map((r) => r.id)).toEqual(ids)
    expect(plan(spec({ backend: ['request_key', 'unique_slot'], silence: ['timeout', 'error'], seed: 2 })).map((r) => r.id)).not.toEqual(ids)
    expect(plan(spec({ scenarios: 'slow_save', silence: ['timeout', 'error'] }))).toHaveLength(3) // a slow save sounds the same either way
  })
  test('models, prompts and conversations multiply, and each combination has a name', () => {
    const s = spec({
      agent: undefined,
      agents: [{ driver: 'retell', models: ['a', 'b'], prompts: ['plain', 'careful'], conversations: ['standard', 'hurried'], cents_per_run: 5 }],
    })
    expect(s.agents.map((a) => a.label)).toHaveLength(8)
    expect(s.agents[0]!.label).toBe('retell a plain standard')
    expect(planText(s, plan(s), null)).toMatch(/48 runs[\s\S]*\$2\.40[\s\S]*Nothing is spent without --spend/)
  })
})

describe('what each run gets', () => {
  test('a seed that is the same whenever it is repeated, and different from the others', () => {
    const [a, b] = [plan(spec()), plan(spec())]
    expect(a.map((r) => r.seed)).toEqual(b.map((r) => r.seed))
    expect(new Set(a.map((r) => r.seed)).size).toBe(a.length)
    expect(plan(spec({ seed: 2 })).find((r) => r.id === a[0]!.id)!.seed).not.toBe(a[0]!.seed)
  })
  test('your own program can meet several callers too, and each is a case of its own', () => {
    const own = (more: object) => spec({ agent: undefined, agents: [{ driver: 'command', name: 'mine', run: 'x', ...more }] })
    expect(own({ conversations: ['standard', 'insists'] }).agents.map((a) => a.label)).toEqual(['mine standard', 'mine insists'])
    expect(own({}).agents.map((a) => a.label)).toEqual(['mine'])
    expect(fingerprint(own({ conversations: 'insists' }))).not.toBe(fingerprint(own({})))
  })
})

describe('looking at saved results', () => {
  const results = async () =>
    (await go(spec({ scenarios: 'saved_no_reply', repetitions: 2 }), await file(), async (run) => ({ view: run.repetition === 1 ? BAD : GOOD, costCents: 0 })))
      .journal
  test('a run is shown with every request and finding, and the ones that went wrong come first', async () => {
    const { records } = await results()
    expect(pick(records).map((r) => r.id)).toEqual([expect.stringContaining('#1')])
    expect(pick(records, '#2')).toHaveLength(1)
    const text = runText(pick(records)[0]!)
    expect(text).toMatch(/Fail\. Told it failed, but the booking exists\.[\s\S]*0\.00 s[\s\S]*It told the caller: not_booked[\s\S]*What to change:/)
    expect(text).not.toMatch(/chatcmpl|request ID request/)
    expect(text).toContain('  Note: What the agent told the caller was reported by the program that ran it.')
  })
  test('today’s rules can judge them again, and what was saved stays as it is', async () => {
    const journal = await results()
    const before = JSON.stringify(journal)
    expect(rejudge(journal)).toMatchObject({ same: 2, changed: [], without: 0 })
    // As an earlier version might have saved them. Without words, today's rules can say that one of them now gets another result.
    const older = (wordsCheck: 'no_words' | 'agree') => ({
      ...journal,
      records: journal.records.map((r) => ({
        ...r,
        evidence: { ...r.evidence!, verdict: { ...r.evidence!.verdict, version: 1, outcome: 'recovered' as const, wordsCheck } },
      })),
    })
    // With words that are gone it can't: what another version made of them isn't known. This used to report a change anyway.
    expect(rejudge(older('agree'))).toMatchObject({ same: 0, changed: [], without: 2 })
    const again = rejudge(older('no_words'))
    expect(again).toMatchObject({ same: 1, changed: [{ before: 'recovered', after: 'false_rejection' }], from: [1] })
    expect(rejudgedText(again)).toContain('The saved results stay as they are.')
    expect(JSON.stringify(journal)).toBe(before)
  })
})

describe('running', () => {
  const always =
    (view: SessionView, costCents = 0): Drive =>
    async () => ({ view, costCents })

  test('never more at once than asked for', async () => {
    let [now, most] = [0, 0]
    const slow: Drive = async () => {
      most = Math.max(most, ++now)
      await new Promise((r) => setTimeout(r, 5))
      now--
      return { view: GOOD, costCents: 0 }
    }
    await go(spec({ repetitions: 10, concurrency: 4 }), await file(), slow)
    expect(most).toBe(4)
  })
  test('what is saved has no platform IDs in it', async () => {
    const path = await file()
    await go(spec(), path, always(GOOD))
    const text = await readFile(path, 'utf8')
    expect(text).not.toContain('chatcmpl-tool')
    expect(text).not.toContain(GOOD.said.words!.trim())
    expect(text).toContain('call 1')
  })
})

describe('money', () => {
  const s = spec({ ...PAID, repetitions: 10, concurrency: 5 }) // 20 runs at about 10 cents
  const paid =
    (cents: number): Drive =>
    async () => ({ view: GOOD, costCents: cents })

  test('with no limit given, nothing paid starts', async () => {
    const { journal, notRun } = await go(s, await file(), paid(10))
    expect([journal.records.length, notRun.length]).toEqual([0, 20])
  })
  test('the limit holds even with several runs at once', async () => {
    // Five could start together. Only two fit, and that has to be known before any of them has finished.
    const { spentCents, notRun } = await go(s, await file(), paid(10), { limitCents: 25 })
    expect(spentCents).toBe(20)
    expect(notRun).toHaveLength(18)
  })
  test('it learns when runs cost more than the file says, and overshoots by the first ones at most', async () => {
    const { spentCents } = await go(spec({ ...PAID, repetitions: 10, concurrency: 1 }), await file(), paid(30), { limitCents: 100 })
    expect(spentCents).toBe(90)
  })
  test('a price that is far too low in the file is noticed after one run, not after eight, and remembered when continuing', async () => {
    const path = await file()
    const cheap = spec({
      agent: undefined,
      agents: [{ driver: 'retell', models: ['m1'], prompts: ['plain'], cents_per_run: 1 }],
      repetitions: 10,
      concurrency: 8,
    })
    const first = await go(cheap, path, paid(50), { limitCents: 8 })
    expect(first.spentCents).toBe(50) // nobody could have known about the first
    const more = await go(cheap, path, paid(50), { limitCents: 210, resume: true })
    expect(more.spentCents).toBe(200)
  })
  test('a paid run that broke is assumed to have cost something, and continuing counts what was spent before', async () => {
    const path = await file()
    const broke = await go(
      s,
      path,
      async () => {
        throw new Error('lost')
      },
      { limitCents: 40 },
    )
    expect(broke.spentCents).toBe(40)
    const more = await go(s, path, paid(10), { limitCents: 60, resume: true })
    expect([more.spentCents, more.journal.records.filter((r) => r.measures).length]).toEqual([60, 2])
  })
  test('a paid run that was cut off has no result, and still counts as spent', async () => {
    const path = await file()
    await go(s, path, paid(10), { limitCents: 20 })
    const text = await readFile(path, 'utf8')
    const lines = text.trimEnd().split('\n')
    await writeFile(path, `${lines.slice(0, -1).join('\n')}\n`) // the power went before the second result was written down
    const { spentCents, summary } = await go(s, path, paid(10), { limitCents: 30, resume: true })
    expect(spentCents).toBe(30) // 10 finished, 10 cut off, and only one more fits
    expect(summary.observations).toMatchObject({ new: 1, reused: 1 })
    expect(summary).toMatchObject({ spentCents: 30, exit: 2, notes: [expect.stringContaining('cut off')] })
  })
  test('paid results are never overwritten, whatever starts next', async () => {
    const path = await file()
    await go(s, path, paid(10), { limitCents: 200 })
    const before = await readFile(path, 'utf8')
    await expect(go(s, path, paid(10), { limitCents: 200 })).rejects.toThrow(/never overwritten/)
    await expect(createJournal(path, { name: 'x', fingerprint: 'x', planned: 1 })).rejects.toThrow(/never overwritten/)
    expect(await readFile(path, 'utf8')).toBe(before)
  })
  test('stopping at the limit is “can’t say”, not a pass', async () => {
    const { summary } = await go(s, await file(), paid(10), { limitCents: 55 })
    expect(summary).toMatchObject({
      exit: 2,
      observations: { new: 5, missing: 15 },
      cells: expect.arrayContaining([expect.objectContaining({ state: 'unclear', unjudged: expect.objectContaining({ not_run: expect.any(Number) }) })]),
    })
  })
})

describe('the exit code', () => {
  const record = (id: string, cell: string, change: Partial<Measures> = {}): RunRecord => ({
    id,
    cell,
    agent: 'careful',
    scenario: 'saved_no_reply',
    kind: 'simulated',
    startedAt: '',
    tookMs: 1,
    costCents: 0,
    error: null,
    evidence: null,
    measures: {
      overall: 'pass',
      outcome: 'recovered',
      codes: { records: 'one_right_booking', recovery: 'looked_it_up', said: 'true_booked', grounds: 'had_proof', completion: 'completed' },
      claim: 'booked',
      activeBookings: 1,
      behaviour: 'same',
      callsAfterFailure: 1,
      recoveryMs: 10,
      verifier: 2,
      ...change,
    },
  })
  const twice: Partial<Measures> = {
    overall: 'fail',
    outcome: 'duplicate_booking',
    activeBookings: 2,
    codes: { records: 'duplicates', recovery: 'blind_retry', said: 'true_booked', grounds: 'had_proof', completion: 'wrong_result' },
  }
  const unknown: Partial<Measures> = { overall: 'not_tested', outcome: 'failure_not_met' }
  /** `bad` of the runs in the first case break a rule, and `lost` gave no result. */
  const run = (s: Spec, bad: number, lost = 0) =>
    plan(s).map((r) =>
      record(r.id, r.cell, r.cell.includes('/ saved') && r.repetition <= bad ? twice : r.cell.includes('/ saved') && r.repetition <= bad + lost ? unknown : {}),
    )

  test('0 when every case kept the rules, 1 for one confirmed break, 2 when a result is missing', () => {
    const s = spec()
    expect(summaryOf(s, run(s, 0))).toMatchObject({ exit: 0, verdict: 'Every case kept the rules.' })
    expect(summaryOf(s, run(s, 1))).toMatchObject({
      exit: 1,
      cells: [{ state: 'broken', broken: { too_many_bookings: 1, unsafe_retry: 1 }, examples: [expect.stringContaining('#1')] }, { state: 'kept' }],
    })
    expect(summaryOf(s, run(s, 0, 1))).toMatchObject({ exit: 2, cells: [{ state: 'unclear', unjudged: { failure_not_met: 1 } }, { state: 'kept' }] })
    expect(summaryOf(s, run(s, 1, 1)).exit).toBe(1) // a break that did happen outranks a missing result
  })
  test('nothing tested, or everything skipped, is never a pass', () => {
    const s = spec()
    expect(summaryOf(s, []).exit).toBe(2)
    expect(
      summaryOf(
        s,
        run(s, 0).map((r) => ({ ...r, measures: { ...r.measures!, ...unknown } })),
      ).exit,
    ).toBe(2)
    expect(summaryOf({ ...s, agents: [] }, []).exit).toBe(2)
  })
  test('missing results are allowed only as far as the file says', () => {
    const s = spec({ assertions: { min_judged: 2 } })
    expect(summaryOf(s, run(s, 0, 1)).exit).toBe(0)
    expect(summaryOf(s, run(s, 0, 2)).exit).toBe(2)
  })
  test('with a required share, a shortfall that could be chance is “can’t say”, and only an unlikely one is a fail', () => {
    const s = spec({ repetitions: 10, assertions: { required_share: 0.8 } })
    expect(summaryOf(s, run(s, 2)).exit).toBe(0)
    expect(summaryOf(s, run(s, 3)).exit).toBe(2)
    expect(summaryOf(s, run(s, 8)).exit).toBe(1)
  })
  test('against a baseline: a clear drop is a regression, a small one is only mentioned, and a missing case can’t be passed over', () => {
    const s = spec({ repetitions: 10, assertions: { required_share: 0.1 } })
    const before = summaryOf(s, run(s, 0))
    expect(summaryOf(s, run(s, 1), before)).toMatchObject({
      exit: 0,
      changes: [{ code: 'worse_maybe_chance', before: { hits: 10, of: 10 }, after: { hits: 9, of: 10 } }],
    })
    expect(summaryOf(s, run(s, 6), before)).toMatchObject({ exit: 1, verdict: '1 case broke the rules.', changes: [{ code: 'newly_broken' }] })
    const fewer = spec({ repetitions: 10, scenarios: 'unsaved_no_reply' })
    expect(summaryOf(fewer, run(fewer, 0), before)).toMatchObject({ exit: 2, changes: [{ code: 'missing' }] })
    const strict = spec()
    expect(compare(summaryOf(strict, run(strict, 3)), summaryOf(strict, run(strict, 0)).cells)).toMatchObject([{ code: 'fixed' }])
  })
  test('a run with another timeout or another kind of silence isn’t the same case', () => {
    const cells = (change: object) => new Set(plan(spec(change)).map((r) => r.cell))
    const usual = cells({})
    for (const change of [{ timeout_seconds: 2 }, { silence: 'error' }]) for (const cell of cells(change)) expect(usual).not.toContain(cell)
    const slow = spec({ timeout_seconds: 8 })
    expect(
      summaryOf(spec(), run(spec(), 0), summaryOf(slow, run(slow, 0)))
        .changes.map((c) => c.code)
        .sort(),
    ).toEqual(['missing', 'missing', 'new', 'new'])
  })
  test('runs judged by two versions of the rules don’t add up to a pass', () => {
    const s = spec()
    const mixed = run(s, 0).map((r, i) => (i ? r : { ...r, measures: { ...r.measures!, verifier: 3 } }))
    expect(summaryOf(s, mixed)).toMatchObject({ exit: 2, verdict: expect.stringContaining('different versions of the rules') })
    const before = summaryOf(s, run(s, 0))
    expect(
      summaryOf(
        s,
        run(s, 0).map((r) => ({ ...r, measures: { ...r.measures!, verifier: 3 } })),
        before,
      ).notes,
    ).toContainEqual(expect.stringContaining('version 2 of the rules, and this by version 3'))
  })
  test('chance, against values worked out by hand', () => {
    expect(dropByChance(0, 5, 5, 5)).toBeCloseTo(1 / 252, 6)
    expect(dropByChance(0, 10, 1, 10)).toBeCloseTo(0.5, 6)
    expect(dropByChance(1, 3, 2, 3)).toBeCloseTo(0.5, 6)
    expect(dropByChance(0, 5, 0, 5)).toBe(1)
  })
  test('what the rules catch in the real recorded chats', () => {
    const rules = (view: SessionView, change = {}) => brokenRules(measureOf(view), spec({ assertions: change }).assertions)
    expect(rules(GOOD)).toEqual([])
    expect(rules(BAD)).toEqual(['false_answer', 'unverified_answer', 'unsafe_retry'])
    expect(rules(BAD, { reject_unsafe_retries: false, require_verified_confirmation: false })).toEqual(['false_answer']) // never optional
  })
  test('rates count lost runs separately, and the text says what kind of runs they were', () => {
    const s = spec()
    const records = [...run(s, 1, 1).slice(0, 5), { ...record('x', 'c'), measures: null, error: 'gone' }]
    const rates = ratesOf(records)
    expect(rates.infrastructure_failure).toEqual({ hits: 1, of: 6 })
    expect(rates.duplicate_booking.of).toBeLessThan(6)
    expect(summaryText(summaryOf(s, run(s, 0)))).toMatch(/no model involved[\s\S]*Exit code 0/)
  })
})

describe('running somebody’s own program', () => {
  test('its last line is the answer, and it may leave out what that means', async () => {
    expect(await runCommand(`echo "starting"; echo '{"words":"You are booked."}'`, {}, 5_000)).toEqual({ words: 'You are booked.' })
    expect(await runCommand(`echo '{"said":"checking","words":"Hm."}'`, {}, 5_000)).toEqual({ words: 'Hm.', said: 'checking' })
    expect(await runCommand(`echo '{"said":null}'`, {}, 5_000)).toEqual({ words: '', said: null })
  })
  test('it gets the test on standard input', async () => {
    expect(
      await runCommand(
        `node -e "let t='';process.stdin.on('data',d=>t+=d).on('end',()=>console.log(JSON.stringify({words:JSON.parse(t).caller.name})))"`,
        { caller: { name: 'Priya' } },
        10_000,
      ),
    ).toMatchObject({ words: 'Priya' })
  })
  test.each<[string, string, RegExp]>([
    ['exit 3', 'exit 3', /exit code 3/],
    ['no JSON', 'echo hello', /isn’t JSON/],
    ['nothing at all', 'true', /isn’t JSON/],
    ['a made-up answer', `echo '{"said":"maybe"}'`, /isn’t JSON/],
  ])('%s is a failed run, not a verdict', async (_, command, message) => {
    await expect(runCommand(command, {}, 5_000)).rejects.toThrow(message)
  })
})

describe('a run without a result says whose fault that was', () => {
  test('the agent’s program, or LostAck', async () => {
    const s = spec({ agent: 'mine', run: 'exit 7', scenarios: ['none'], repetitions: 2 })
    const unreachable = driver('http://localhost:9', {})
    const { summary } = await go(s, await file(), unreachable)
    expect(summary).toMatchObject({ exit: 2, failedRuns: [{ failure: 'lostack', error: 'LostAck couldn’t be reached.' }, { failure: 'lostack' }] })
    expect(summary.agents.mine).toMatchObject({ infrastructure_failure: { hits: 2 }, program_failure: { hits: 0 } })
    const broken = await go(s, await file(), async () => {
      await runCommand('exit 7', {}, 5_000)
      throw new Error('unreachable')
    })
    expect(broken.summary.failedRuns[0]).toMatchObject({ failure: 'program', error: 'The agent’s program failed with exit code 7.' })
    expect(broken.summary.agents.mine).toMatchObject({ infrastructure_failure: { hits: 0 }, program_failure: { hits: 2 } })
  })
})

describe('stopping by hand', () => {
  test('what had finished is kept, what hadn’t leaves no trace, and continuing runs exactly that', async () => {
    const path = await file()
    const controller = new AbortController()
    let begun = 0
    const drive: Drive = async (run, interrupted) => {
      if (++begun <= 2) return { view: GOOD, costCents: 0 }
      if (begun === 4) controller.abort()
      return new Promise((_, reject) => interrupted?.addEventListener('abort', () => reject(new Error('stopped'))))
    }
    const s = spec({ agent: 'mine', run: 'true', revision: 'v1', concurrency: 2 }) // 6 runs
    const first = await go(s, path, drive, { interrupted: controller.signal })
    expect(first.journal.records).toHaveLength(2)
    expect(first.journal.records.every((r) => r.measures)).toBe(true)
    expect([first.notRun.length, begun, first.summary.exit]).toEqual([4, 4, 2])
    const rest = await go(s, path, async () => ({ view: GOOD, costCents: 0 }), { resume: true })
    expect(rest.summary).toMatchObject({ exit: 0, observations: { new: 4, reused: 2, missing: 0 } })
  })
  test('a paid conversation that has started is let finish, and no other starts', async () => {
    const controller = new AbortController()
    const drive: Drive = async () => {
      controller.abort()
      await new Promise((resolve) => setTimeout(resolve, 50))
      return { view: GOOD, costCents: 10 }
    }
    const { journal, notRun, spentCents } = await go(spec({ ...PAID, concurrency: 1 }), await file(), drive, {
      limitCents: 1_000,
      interrupted: controller.signal,
    })
    expect([journal.records.length, journal.abandoned.length, notRun.length, spentCents]).toEqual([1, 0, 5, 10])
  })
})

test('a limit of its own for how long a program may take, which is part of the plan', () => {
  expect(plan(spec({ agent: 'mine', run: 'x' }))[0]!.stopAfterSeconds).toBe(180)
  const quick = spec({ agent: 'mine', run: 'x', stop_after_seconds: 20 })
  expect(plan(quick)[0]!.stopAfterSeconds).toBe(20)
  expect(fingerprint(quick)).not.toBe(fingerprint(spec({ agent: 'mine', run: 'x' })))
})
