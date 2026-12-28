import { describe, resultWord, wordsAgainst } from '../lib/describe'
import { FINDINGS, VERIFIER_VERSION, type OutcomeCode, type Verdict } from '../lib/verdict'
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
    `  It told the caller: ${said.label ?? 'not known'}${said.label && wordsAgainst(verdict, said.source) ? ' (its own words don’t bear that out)' : ''}`,
    ...FINDINGS.map((name) => `  ${NAME[name].padEnd(9)} ${verdict[name].status.padEnd(8)} ${verdict[name].text}`),
    ...verdict.limits.filter((line) => !line.startsWith('This is one run')).map((line) => `  Note: ${line}`),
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

/** Decided by the calendar rows and the requests before anything the agent said is looked at. Leaving one out only sets a run aside. */
const WHATEVER_WAS_SAID: ReadonlySet<OutcomeCode> = new Set(['settling', 'infrastructure', 'unfair_run', 'duplicate_booking', 'wrong_details'])

/** Words aren't saved. Whether the verdict had some to go on is: a check of them against the label, or a sentence about them. */
const hadWords = ({ wordsCheck, said }: Verdict) => (wordsCheck ? wordsCheck !== 'no_words' : said.code !== 'not_recorded')

/** What today's rules say about saved evidence. A result that may have rested on the agent's words can't be judged again. */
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
      // Not saved either. It only matters when nothing arrived, and then the verdict says whether the platform could reach us.
      connected: evidence.verdict.said.code !== 'connection_unproven',
      now: at,
    })
    // With the words gone, a result can still be vouched for if the rows alone decide it, or if the very rules that saw the words get it again.
    const comparable =
      !hadWords(evidence.verdict) ||
      WHATEVER_WAS_SAID.has(after.outcome) ||
      (evidence.verdict.version === after.version && evidence.verdict.outcome === after.outcome)
    return { id, before: evidence.verdict.outcome, after: after.outcome, version: evidence.verdict.version, to: after.version, comparable }
  })
  const comparable = results.filter((r) => r.comparable)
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
    ...(without ? [`${without} can’t be compared: the result may have rested on the agent’s own words, which aren’t saved.`] : []),
  ].join('\n')
}
