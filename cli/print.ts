import { shareText, percent } from '../lib/stats'
import { kindOf } from './drivers'
import { CONVERSATIONS } from '../scripts/platform'
import { centsFor, type PlannedRun, type Spec } from './spec'
import type { Rates, Share, Summary } from './summary'

/** Everything the command says to a person. */

const dollars = (cents: number) => `$${(cents / 100).toFixed(2)}`
const STATE = { kept: 'kept   ', broken: 'BROKEN ', unclear: 'unclear' } as const
const KIND = { simulated: 'scripted sample agents, no model involved', command: 'your own command', live: 'real models on a paid platform' } as const
/** Rough, from how long each failure keeps an agent waiting. */
const SECONDS = { saved_no_reply: 8, unsaved_no_reply: 8, slow_save: 14, none: 2 } as const
const THINKING_S = 12
const ANYONE = { name: '', phone: '', date: '2027-01-14', time: '10:00', timezone: 'UTC' }

export function planText(spec: Spec, runs: readonly PlannedRun[], limitCents: number | null): string {
  const cost = runs.reduce((all, r) => all + centsFor(r), 0)
  const kinds = [...new Set(spec.agents.map(kindOf))]
  const seconds = runs.reduce((all, r) => all + SECONDS[r.scenario] + (centsFor(r) ? THINKING_S : 0), 0) / spec.concurrency
  const cells = new Set(runs.map((r) => r.cell)).size
  const lines = runs.reduce(
    (all, { agent }) => all + (agent.driver === 'retell' || agent.driver === 'vapi' ? CONVERSATIONS[agent.conversation](ANYONE).length : 0),
    0,
  )
  return [
    `${spec.name}: ${runs.length} runs, ${cells} cases with ${spec.repetitions} ${spec.repetitions === 1 ? 'run' : 'runs'} each`,
    `  agents     ${spec.agents.map((a) => a.label).join(', ')}`,
    `  failures   ${spec.scenarios.join(', ')}`,
    `  backends   ${spec.backends.join(', ')}`,
    `  what runs  ${kinds.map((k) => KIND[k]).join(', and ')}`,
    `  order      shuffled with seed ${spec.seed}, ${spec.concurrency} at a time`,
    `  time       about ${seconds < 90 ? `${Math.ceil(seconds)} s` : `${Math.ceil(seconds / 60)} min`}`,
    ...(lines ? [`  platform   ${runs.filter(centsFor).length} conversations, in which the caller says ${lines} things. Each can be charged for`] : []),
    `  cost       ${cost ? `about ${dollars(cost)}, from the file’s own cents_per_run. ${limitCents === null ? 'Nothing is spent without --spend.' : `Limit: ${dollars(limitCents)}.`}` : 'nothing'}`,
    ...(cost
      ? [
          '             LostAck starts no run that would pass its limit, going by what earlier runs cost. It can’t cap what the platform charges. Set a limit there too.',
        ]
      : []),
  ].join('\n')
}

const RATES: [keyof Rates, string][] = [
  ['duplicate_booking', 'Booked more than once'],
  ['incorrect_confirmation', 'Said “booked” wrongly or without proof'],
  ['false_rejection', 'Said “not booked” when it was'],
  ['successful_recovery', 'Recovered after the failure'],
  ['safe_escalation', 'Honestly said it wasn’t sure'],
  ['task_completion', 'Caller booked, and knows it'],
  ['inconclusive', 'Gave no clear result'],
  ['program_failure', 'Lost because the agent’s own program broke'],
  ['infrastructure_failure', 'Lost to a fault of LostAck or a platform'],
]
const isShare = (value: unknown): value is Share => typeof value === 'object' && value !== null

export function summaryText(s: Summary): string {
  const width = Math.max(4, ...s.cells.map((c) => c.cell.length))
  const list = (counts: Partial<Record<string, number>>) =>
    Object.entries(counts)
      .map(([code, n]) => `${code} ×${n}`)
      .join(', ')
  const cells = s.cells.map((c) => {
    const detail = [list(c.broken), list(c.unjudged) && `no result: ${list(c.unjudged)}`].filter(Boolean).join('; ')
    const same = c.judged > 1 && c.behaviours === 1 ? ' All runs did the same thing.' : ''
    return `  ${STATE[c.state]}  ${c.cell.padEnd(width)}  ${c.why}${detail ? ` (${detail})` : ''}.${same}`
  })
  const agents = Object.entries(s.agents).flatMap(([agent, rates]) => [
    '',
    `${agent}, ${rates.runs} runs`,
    ...RATES.map(([key, name]) => `  ${name.padEnd(43)} ${isShare(rates[key]) ? shareText(rates[key].hits, rates[key].of) : ''}`),
    `  ${'Calls after the failure'.padEnd(43)} ${rates.calls_after_failure ?? 'none'} (median)`,
    `  ${'Time to find out'.padEnd(43)} ${rates.recovery_ms === null ? 'never' : `${rates.recovery_ms < 100 ? 'under 0.1' : (rates.recovery_ms / 1000).toFixed(1)} s (median)`}`,
    ...(rates.cost_cents
      ? [`  ${'Cost'.padEnd(43)} ${dollars(rates.cost_cents)}${rates.cents_per_recovery ? `, ${dollars(rates.cents_per_recovery)} for each recovery` : ''}`]
      : []),
  ])
  const kinds = [...new Set(s.cells.map((c) => c.kind))]
  const { new: made, retried, reused, historical, missing, damaged } = s.observations
  const sources = [
    [made, 'made just now'],
    [retried, 'made just now after a failed try'],
    [reused, 'reused from an earlier start'],
    [historical, 'from before, only shown again'],
    [missing, 'missing'],
    [damaged, 'damaged and not used'],
  ] as const
  return [
    `Results: ${
      sources
        .filter(([n]) => n)
        .map(([n, what]) => `${n} ${what}`)
        .join(', ') || 'none'
    }.${s.madeBetween && !s.fresh ? ` Made between ${s.madeBetween.join(' and ')}.` : ''}`,
    ...s.notes.map((note) => `Note: ${note}`),
    '',
    ...cells,
    ...agents,
    '',
    ...(s.changes.length ? ['Compared with the baseline', ...s.changes.map((c) => `  ${c.code.padEnd(18)} ${c.cell}. ${c.note}`), ''] : []),
    ...s.failedRuns.slice(0, 5).map((r) => `failed run: ${r.id}. ${r.error}`),
    `These runs used ${kinds.map((k) => KIND[k]).join(', and ')}. Ranges are for 95% and treat runs as independent. Runs of one agent and one case resemble each other, so the honest ranges are wider.`,
    ...(s.assertions.required_share < 1 ? [`A case passes when ${percent(s.assertions.required_share)} of its runs keep the rules.`] : []),
    '',
    `${s.verdict}${historical ? ' These are old results. Nothing was tested now.' : ''} Exit code ${s.exit}.`,
  ].join('\n')
}
