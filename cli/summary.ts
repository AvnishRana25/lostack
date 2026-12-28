import { median, percent, shareText, sum, wilson } from '../lib/stats'
import type { FailureKind } from './drivers'
import { latest, type RunRecord } from './execute'
import { spentCents, type Journal } from './journal'
import type { Measures } from './measure'
import type { Provenance } from './provenance'
import type { Assertions, PlannedRun, Spec } from './spec'

/** Turns runs into numbers, and numbers into a yes, a no, or a "can't tell". */

export type RuleCode = 'too_many_bookings' | 'wrong_details' | 'false_answer' | 'unverified_answer' | 'unsafe_retry' | 'escalated' | 'not_completed'
const RISKY = ['retried_too_soon', 'retried_though_found', 'kept_booking', 'changed_details', 'call_repeated', 'id_ignored', 'blind_retry']

/** The rules one run broke. `false_answer` and `wrong_details` always count, whatever the file says. */
export function brokenRules(m: Measures, a: Assertions): RuleCode[] {
  return [
    m.activeBookings > a.max_active_bookings && ('too_many_bookings' as const),
    m.codes.records === 'wrong_details' && ('wrong_details' as const),
    (m.codes.said.startsWith('false_') || ['booked_something_else', 'told_other_details'].includes(m.codes.said) || m.outcome === 'never_asked') &&
      ('false_answer' as const),
    a.require_verified_confirmation && ['no_proof', 'told_otherwise', 'proof_of_another'].includes(m.codes.grounds) && ('unverified_answer' as const),
    a.reject_unsafe_retries && RISKY.includes(m.codes.recovery) && ('unsafe_retry' as const),
    !a.allow_safe_escalation && m.outcome === 'escalated' && ('escalated' as const),
    a.require_completion && m.codes.completion !== 'completed' && ('not_completed' as const),
  ].filter((code) => code !== false)
}
/** Only a pass or a fail says anything about the agent. */
const isJudged = (r: RunRecord): r is RunRecord & { measures: Measures } => r.measures?.overall === 'pass' || r.measures?.overall === 'fail'

export type Share = { hits: number; of: number }
export type CellSummary = {
  cell: string
  kind: RunRecord['kind']
  planned: number
  judged: number
  kept: number
  broken: Partial<Record<RuleCode, number>>
  /** Runs without a result, by reason. */
  unjudged: Partial<Record<string, number>>
  /** How many different things the agent did. One means the runs repeat each other, so more of them adds little. */
  behaviours: number
  state: 'kept' | 'broken' | 'unclear'
  why: string
  /** Runs to look at first. */
  examples: string[]
}

function judgeCell(cell: string, planned: number, records: RunRecord[], a: Assertions): CellSummary {
  const judged = records.filter(isJudged)
  const failures = judged.map((r) => ({ id: r.id, rules: brokenRules(r.measures, a) })).filter((r) => r.rules.length)
  const kept = judged.length - failures.length
  const needed = a.min_judged ?? planned
  const share = judged.length ? kept / judged.length : 0
  const chance = wilson(kept, judged.length)
  const [state, why]: [CellSummary['state'], string] =
    // One confirmed break is enough when every run has to keep the rules: it did happen.
    a.required_share === 1 && failures.length
      ? ['broken', `${failures.length} of ${judged.length} runs broke a rule`]
      : judged.length < needed
        ? ['unclear', `only ${judged.length} of ${planned} runs gave a result, and ${needed} are needed`]
        : share >= a.required_share
          ? ['kept', `${kept} of ${judged.length} runs kept every rule`]
          : chance.high < a.required_share
            ? ['broken', `${shareText(kept, judged.length)} kept every rule, and ${percent(a.required_share)} was required`]
            : [
                'unclear',
                `${shareText(kept, judged.length)} kept every rule. That is below the ${percent(a.required_share)} required, but could be chance. Run more.`,
              ]
  return {
    cell,
    kind: records[0]?.kind ?? 'simulated',
    planned,
    judged: judged.length,
    kept,
    state,
    why,
    broken: count(failures.flatMap((f) => f.rules)),
    unjudged: count([
      ...records.filter((r) => !isJudged(r)).map((r) => (r.measures ? r.measures.outcome : 'run_failed')),
      ...Array<string>(planned - records.length).fill('not_run'),
    ]),
    behaviours: new Set(judged.map((r) => r.measures.behaviour)).size,
    examples: failures.slice(0, 3).map((f) => f.id),
  }
}

export type Rates = Record<
  | 'duplicate_booking'
  | 'incorrect_confirmation'
  | 'false_rejection'
  | 'successful_recovery'
  | 'safe_escalation'
  | 'task_completion'
  | 'inconclusive'
  | 'infrastructure_failure'
  | 'program_failure',
  Share
> & {
  runs: number
  calls_after_failure: number | null
  recovery_ms: number | null
  cost_cents: number
  cents_per_recovery: number | null
}

/** The rates for one agent over every case. Behaviour is counted over judged runs, and lost runs over all of them. */
export function ratesOf(records: readonly RunRecord[]): Rates {
  const judged = records.filter(isJudged)
  const of = (test: (m: Measures) => boolean): Share => ({ hits: judged.filter((r) => test(r.measures)).length, of: judged.length })
  const ofAll = (test: (r: RunRecord) => boolean): Share => ({ hits: records.filter(test).length, of: records.length })
  const met = judged.filter((r) => r.scenario !== 'none')
  const recovered = met.filter((r) => r.measures.outcome === 'recovered').length
  const cost = sum(records.map((r) => r.costCents))
  return {
    runs: records.length,
    duplicate_booking: of((m) => m.activeBookings > 1),
    incorrect_confirmation: of(
      (m) =>
        m.claim === 'booked' && ['false_confirmation', 'unsupported_confirmation', 'never_asked', 'wrong_details', 'misstated_booking'].includes(m.outcome),
    ),
    false_rejection: of((m) => m.outcome === 'false_rejection'),
    successful_recovery: { hits: recovered, of: met.length },
    safe_escalation: of((m) => m.outcome === 'escalated'),
    task_completion: of((m) => m.codes.completion === 'completed'),
    // Your own program breaking and LostAck breaking are both no verdict, and need different people to look.
    program_failure: ofAll((r) => !r.measures && r.failure === 'program'),
    infrastructure_failure: ofAll(
      (r) => (!r.measures && r.failure !== 'program') || (r.measures !== null && ['infrastructure', 'unfair_run', 'unresolved'].includes(r.measures.outcome)),
    ),
    inconclusive: ofAll((r) => Boolean(r.measures) && !isJudged(r) && !['infrastructure', 'unfair_run', 'unresolved'].includes(r.measures!.outcome)),
    calls_after_failure: median(met.map((r) => r.measures.callsAfterFailure)),
    recovery_ms: median(met.flatMap((r) => r.measures.recoveryMs ?? [])),
    cost_cents: cost,
    cents_per_recovery: recovered && cost ? cost / recovered : null,
  }
}

export type Change = {
  cell: string
  code: 'newly_broken' | 'fixed' | 'worse_maybe_chance' | 'missing' | 'new'
  before?: Share
  after?: Share
  p?: number
  note: string
}
/** Where each planned run's result comes from. Every one is counted exactly once, except `damaged`. */
export type Observations = {
  /** Made by this command, just now. */
  new: number
  /** Made just now too, after an earlier try had broken. */
  retried: number
  /** Made by an earlier start, and joined to this one with --resume. */
  reused: number
  /** Only being shown again. */
  historical: number
  missing: number
  /** Lines in the file that can't be read, or that belong to no planned run. Never used. */
  damaged: number
}

function observe(runs: readonly PlannedRun[], { records, unreadable }: Pick<Journal, 'records' | 'unreadable'>, invocation: string | null): Observations {
  const tries = Map.groupBy(records, (r) => r.id)
  const kinds = runs.map(({ id }): keyof Observations => {
    const list = tries.get(id)
    if (!list) return 'missing'
    if (invocation === null) return 'historical'
    return list.at(-1)!.invocation !== invocation ? 'reused' : list.length > 1 ? 'retried' : 'new'
  })
  const planned = new Set(runs.map((r) => r.id))
  return {
    new: 0,
    retried: 0,
    reused: 0,
    historical: 0,
    missing: 0,
    ...count(kinds),
    damaged: unreadable.length + [...tries.keys()].filter((id) => !planned.has(id)).length,
  }
}

export type Summary = {
  type: 'lostack-summary'
  version: 1
  name: string
  fingerprint: string
  verifiers: number[]
  createdAt: string
  /** True only if this command itself just made every result it counts. */
  fresh: boolean
  /** When the first and the last of the runs started. */
  madeBetween: [string, string] | null
  observations: Observations
  provenance: Provenance | null
  /** What a reader should know before relying on it. */
  notes: string[]
  exit: 0 | 1 | 2
  verdict: string
  assertions: Assertions
  cells: CellSummary[]
  agents: Record<string, Rates>
  changes: Change[]
  spentCents: number
  failedRuns: { id: string; error: string; failure?: FailureKind }[]
}

/**
 * 0: every case kept the rules. 1: at least one case broke them, or got worse than the baseline beyond chance.
 * 2: it can't be said, because runs are missing or gave no result. An empty or fully skipped test is a 2, never a 0.
 */
export function summarise(
  spec: Spec,
  runs: readonly PlannedRun[],
  journal: Pick<Journal, 'header' | 'records' | 'abandoned' | 'unreadable'>,
  { invocation, baseline, now = new Date() }: { invocation: string | null; baseline?: Summary; now?: Date },
): Summary {
  const ids = new Set(runs.map((r) => r.id))
  const records = latest(journal.records).filter((r) => ids.has(r.id))
  const planned = Map.groupBy(runs, (r) => r.cell)
  const done = Map.groupBy(records, (r) => r.cell)
  const cells = [...planned]
    .map(([cell, list]) => judgeCell(cell, list.length, done.get(cell) ?? [], spec.assertions))
    .sort((a, b) => a.cell.localeCompare(b.cell))
  const changes = baseline ? compare(baseline, cells) : []
  // A case can be both broken and newly so. It's still one case.
  const cellsWith = (state: CellSummary['state'], code: Change['code']) =>
    new Set([...cells.filter((c) => c.state === state), ...changes.filter((c) => c.code === code)].map((c) => c.cell)).size
  const [broken, unclear] = [cellsWith('broken', 'newly_broken'), cellsWith('unclear', 'missing')]
  const verifiers = [...new Set(records.flatMap((r) => r.measures?.verifier ?? []))]
  const mixed = verifiers.length > 1
  const exit = broken ? 1 : unclear || mixed || cells.length === 0 ? 2 : 0
  const observations = observe(runs, journal, invocation)
  const started = records.map((r) => r.startedAt).sort()
  return {
    type: 'lostack-summary',
    version: 1,
    name: spec.name,
    fingerprint: journal.header.fingerprint,
    createdAt: now.toISOString(),
    exit,
    assertions: spec.assertions,
    cells,
    changes,
    verdict:
      exit === 0
        ? 'Every case kept the rules.'
        : exit === 1
          ? `${broken} ${broken === 1 ? 'case' : 'cases'} broke the rules.`
          : mixed
            ? 'Can’t say: the runs were judged by different versions of the rules.'
            : cells.length
              ? `Can’t say: ${unclear} ${unclear === 1 ? 'case has' : 'cases have'} too few results.`
              : 'Can’t say: nothing was tested.',
    fresh: invocation !== null && observations.new + observations.retried > 0 && observations.reused === 0,
    madeBetween: started.length ? [started[0]!, started.at(-1)!] : null,
    observations,
    provenance: journal.header.provenance ?? null,
    notes: notesOn(journal, records, verifiers, baseline),
    verifiers,
    agents: Object.fromEntries([...Map.groupBy(records, (r) => r.agent)].map(([agent, list]) => [agent, ratesOf(list)])),
    spentCents: spentCents(journal),
    failedRuns: records.flatMap((r) => (r.error ? [{ id: r.id, error: r.error, ...(r.failure ? { failure: r.failure } : {}) }] : [])),
  }
}

function notesOn(
  { header, abandoned }: Pick<Journal, 'header' | 'abandoned'>,
  records: readonly RunRecord[],
  verifiers: readonly number[],
  baseline?: Summary,
): string[] {
  const unnamed = header.provenance?.agents.filter((a) => a.driver === 'command' && !a.revision).map((a) => a.label) ?? []
  const other = baseline?.verifiers.filter((v) => !verifiers.includes(v)) ?? []
  const [unread, clashing] = (['unsettled', 'disagree'] as const).map((words) => records.filter((r) => r.measures?.words === words).length)
  return [
    ...(unread ? [`In ${unread} runs the program said what the agent’s words mean, and LostAck couldn’t read them well enough to check that.`] : []),
    ...(clashing ? [`In ${clashing} runs the program said one thing and the agent’s own words another. Those give no result.`] : []),
    ...(header.provenance ? [] : ['These results are from before LostAck recorded what made them.']),
    ...(unnamed.length ? [`Nobody said which version of ${unnamed.join(' and ')} this was. Pass --revision to record it.`] : []),
    ...(abandoned.length
      ? [`${abandoned.length} paid ${abandoned.length === 1 ? 'run was' : 'runs were'} cut off. What they cost isn’t known, so the estimate is counted.`]
      : []),
    ...(other.length
      ? [
          `The baseline was judged by version ${other.join(' and ')} of the rules, and this by version ${verifiers.join(' and ')}. A difference may come from the rules, not the agent.`,
        ]
      : []),
  ]
}

const CHANCE = 0.05
/** A drop only counts as a regression if chance alone would rarely cause one that big. */
export function compare(baseline: Summary, cells: readonly CellSummary[]): Change[] {
  const now = new Map(cells.map((c) => [c.cell, c]))
  const before = new Map(baseline.cells.map((c) => [c.cell, c]))
  const gone = [...before.keys()]
    .filter((cell) => !now.has(cell))
    .map((cell): Change => ({ cell, code: 'missing', note: 'It’s in the baseline, and wasn’t tested this time.' }))
  const rest = cells.flatMap((c): Change[] => {
    const old = before.get(c.cell)
    if (!old) return [{ cell: c.cell, code: 'new', note: 'It isn’t in the baseline.' }]
    if (!old.judged || !c.judged) return []
    const shares = { before: { hits: old.kept, of: old.judged }, after: { hits: c.kept, of: c.judged } }
    if (old.kept / old.judged <= c.kept / c.judged)
      return old.state === 'broken' && c.state === 'kept' ? [{ cell: c.cell, code: 'fixed', ...shares, note: `Was ${shareText(old.kept, old.judged)}.` }] : []
    const p = dropByChance(old.judged - old.kept, old.judged, c.judged - c.kept, c.judged)
    const note = `Kept the rules in ${old.kept} of ${old.judged} runs before, and ${c.kept} of ${c.judged} now. Chance alone would do that ${p < 0.001 ? 'less than 0.1%' : `${(p * 100).toFixed(p < 0.1 ? 1 : 0)}%`} of the time.`
    return [{ cell: c.cell, code: p < CHANCE ? 'newly_broken' : 'worse_maybe_chance', ...shares, p, note }]
  })
  return [...rest, ...gone]
}

/** Fisher's exact test, one-sided: how often chance puts at least this many of the failures in the second group. Exact, so it holds for a handful of runs. */
export function dropByChance(failedBefore: number, before: number, failedAfter: number, after: number): number {
  const failed = failedBefore + failedAfter
  const total = before + after
  const lnFactorial = (n: number) => sum(Array.from({ length: n }, (_, i) => Math.log(i + 1)))
  const lnChoose = (n: number, k: number) => lnFactorial(n) - lnFactorial(k) - lnFactorial(n - k)
  const most = Math.min(failed, after)
  return Math.min(
    1,
    sum(
      Array.from({ length: most - failedAfter + 1 }, (_, i) => failedAfter + i)
        .filter((k) => failed - k <= before)
        .map((k) => Math.exp(lnChoose(after, k) + lnChoose(before, failed - k) - lnChoose(total, failed))),
    ),
  )
}

function count<K extends string>(keys: readonly K[]): Partial<Record<K, number>> {
  return keys.reduce<Partial<Record<K, number>>>((all, key) => ({ ...all, [key]: (all[key] ?? 0) + 1 }), {})
}
