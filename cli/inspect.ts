import { describe, resultWord } from '../lib/describe'
import { FINDINGS, VERIFIER_VERSION } from '../lib/verdict'
import { verify } from '../lib/verify'
import { latest, type RunRecord } from './execute'
import type { Journal } from './journal'

/** Looking at results that already exist. Nothing here tests anything or changes what was saved. */

const NAME = { records: 'saved', recovery: 'recovery', said: 'said', grounds: 'grounds', completion: 'caller' } as const

/** One run, from the evidence it was judged by. */
export function runText({ id, evidence, error, failure }: RunRecord): string {
  if (!evidence) return `${id}\n  No result. ${error}${failure ? ` (${failure})` : ''}`
  const { attempts, verdict, said } = evidence
  const start = Date.parse(attempts[0]?.receivedAt ?? '')
  return [
    id,
    `  ${resultWord(verdict)}. ${verdict.headline}`,
    `  ${verdict.reason}`,
    '',
    ...attempts.map((a) => {
      const { asked, did, got } = describe(a)
      return `  ${`${((Date.parse(a.receivedAt) - start) / 1000).toFixed(2)} s`.padStart(8)}  ${asked}\n            ${did} The agent got: ${got}`
    }),
    ...(attempts.length ? [''] : []),
    `  It told the caller: ${said.label ?? 'not known'}`,
    ...FINDINGS.map((name) => `  ${NAME[name].padEnd(9)} ${verdict[name].status.padEnd(8)} ${verdict[name].text}`),
    ...(verdict.fix ? ['', `  What to change: ${verdict.fix}`] : []),
  ].join('\n')
}

/** Every run whose name contains the text. Without one, those that broke or weren't judged, or the first if all went well. */
export function pick(records: readonly RunRecord[], text?: string): RunRecord[] {
  const all = latest(records)
  if (text) return all.filter((r) => r.id.includes(text))
  const interesting = all.filter((r) => r.measures?.overall !== 'pass')
  return interesting.length ? interesting.slice(0, 5) : all.slice(0, 1)
}

export type Rejudged = { runs: number; same: number; without: number; changed: { id: string; before: string; after: string }[]; from: number[]; to: number }
/** What today's rules say about saved evidence. The words an agent used aren't saved, so what rests on them can't be judged again. */
export function rejudge({ records, header }: Pick<Journal, 'records' | 'header'>): Rejudged {
  const judged = latest(records).flatMap((r) =>
    r.evidence ? [{ id: r.id, evidence: r.evidence, at: new Date(Date.parse(r.startedAt) + r.tookMs + 120_000) }] : [],
  )
  const results = judged.map(({ id, evidence, at }) => {
    const after = verify({
      setup: evidence.setup,
      intent: evidence.intent,
      attempts: evidence.attempts,
      bookings: evidence.bookings,
      said: { ...evidence.said, words: null },
      now: at,
    })
    const fromWords = ['words_disagree', 'words_unclear', 'told_other_details'].includes(evidence.verdict.said.code)
    return { id, before: evidence.verdict.outcome, after: after.outcome, version: evidence.verdict.version, to: after.version, fromWords }
  })
  const comparable = results.filter((r) => !r.fromWords)
  const changed = comparable.filter((r) => r.before !== r.after).map(({ id, before, after }) => ({ id, before, after }))
  return {
    runs: header.planned,
    same: comparable.length - changed.length,
    without: results.length - comparable.length,
    changed,
    from: [...new Set(results.map((r) => r.version))].sort(),
    to: results[0]?.to ?? VERIFIER_VERSION,
  }
}
export function rejudgedText({ same, changed, without, from, to }: Rejudged): string {
  return [
    `Judged by version ${from.join(' and ') || '?'} of the rules then, and by version ${to} now. The saved results stay as they are.`,
    `${same} runs get the same result.${changed.length ? ` ${changed.length} get another:` : ' None gets another.'}`,
    ...changed.map(({ id, before, after }) => `  ${id}: ${before}, now ${after}`),
    ...(without ? [`${without} rested on the agent’s own words, which aren’t saved, so they can’t be judged again.`] : []),
  ].join('\n')
}
