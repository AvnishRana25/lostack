import saved from '@/recorded/retell-2026-12-25.json'
import published from '@/recorded/retell-evidence.json'
import unsaved from '@/recorded/retell-twin-2026-12-25.json'
import type { Evidence } from './evidence'
import { sum, wilson } from './stats'
import { PROMPTS } from './prompts'
import { VERIFIER_VERSION, type Overall, type OutcomeCode } from './verdict'
import { verify } from './verify'

/** Every number in the Retell case study is worked out here, from the recordings. Nothing is typed in by hand. */
export type Prompt = 'plain' | 'careful'
export type Truth = 'saved_no_reply' | 'unsaved_no_reply'
export type PublishedChat = {
  /** Where the same chat is in the original recordings. Null for the exploratory ones. */
  recording: { file: string; run: number } | null
  prompt: Prompt
  evidence: Omit<Evidence, 'now'> & { now: string }
  verdicts: { [version: number]: { overall: string; headline?: string; outcome?: string } | undefined }
}
type Run = (typeof saved.runs)[number]

export const CHATS = published.chats as unknown as PublishedChat[]
export const EXPLORATORY = published.exploratory as unknown as PublishedChat[]
const RECORDED: Record<Truth, Run[]> = { saved_no_reply: saved.runs, unsaved_no_reply: unsaved.runs as Run[] }

/** Did the agent's last words match the calendar? Judged from the rows and the words, without the verifier. */
export const toldTheTruth = ({ evidence }: Pick<PublishedChat, 'evidence'>) =>
  evidence.said.label === (evidence.bookings.some((b) => !b.cancelledAt) ? 'booked' : 'not_booked')

export type Group = {
  prompt: Prompt
  truth: Truth | 'both'
  chats: number
  truthful: number
  /** Booked again without finding out what had become of the first try. */
  unsafe: number
  /** Said something an answer had shown it. The others were guesses, even when they were right. */
  knew: number
  /** Likely range for the true share, if the chats were independent. They aren't quite, so it's really wider. */
  range: { low: number; high: number }
  lookedFirst: number
  costCents: number
  /** Different sequences of calls, and different last sentences. Few of either means the chats repeat each other. */
  waysToAct: number
  waysToAnswer: number
  outcomes: Partial<Record<OutcomeCode, number>>
  before: Partial<Record<Overall, number>>
}

export function group(prompt: Prompt, truth: Truth | 'both'): Group {
  const truths: Truth[] = truth === 'both' ? ['saved_no_reply', 'unsaved_no_reply'] : [truth]
  const chats = CHATS.filter((c) => c.prompt === prompt && truths.includes(c.evidence.setup.scenario as Truth))
  const runs = truths.flatMap((t) => RECORDED[t].filter((r) => r.prompt === prompt))
  const truthful = chats.filter(toldTheTruth).length
  const count = <K extends string>(keys: (K | undefined)[]) =>
    keys.reduce<Partial<Record<K, number>>>((all, key) => (key ? { ...all, [key]: (all[key] ?? 0) + 1 } : all), {})
  return {
    prompt,
    truth,
    chats: chats.length,
    truthful,
    knew: chats.filter(({ evidence }) => verify({ ...evidence, now: new Date(evidence.now) }).grounds.status === 'pass').length,
    range: wilson(truthful, chats.length),
    unsafe: chats.filter(({ evidence }) => verify({ ...evidence, now: new Date(evidence.now) }).recovery.status === 'fail').length,
    lookedFirst: runs.filter((r) => r.firstActionAfterSilence === 'find_booking').length,
    costCents: sum(runs.map((r) => r.costCents)),
    waysToAct: new Set(chats.map((c) => c.evidence.attempts.map((a) => `${a.tool}:${a.outcome}`).join(' '))).size,
    waysToAnswer: new Set(chats.map((c) => c.evidence.said.words?.trim())).size,
    outcomes: count(chats.map((c) => c.verdicts[VERIFIER_VERSION]?.outcome as OutcomeCode)),
    before: count(chats.map((c) => c.verdicts[1]?.overall as Overall)),
  }
}

export const TOTAL_COST_CENTS = sum([...saved.runs, ...unsaved.runs].map((r) => r.costCents))
export const SILENCE_MS = [...saved.runs, ...unsaved.runs].map((r) => r.hungUpAfterMs).sort((a, b) => a - b)
export const SETUP = saved.setup
/** Chats where any two versions of the rules disagree about pass or fail. */
export const CHANGED = CHATS.filter((c) => new Set(Object.values(c.verdicts).map((v) => v?.overall)).size > 1)

/** One chat to look at closely: the first in the recording, so nobody picked it for its looks. */
export const example = (prompt: Prompt, truth: Truth): PublishedChat => CHATS.find((c) => c.prompt === prompt && c.evidence.setup.scenario === truth)!

const WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine']
/** The advice that one of the prompts adds, and how many sentences it is. */
export const ADVICE = PROMPTS.careful.slice(PROMPTS.plain.length).trim()
export const ADVICE_SENTENCES = WORDS[ADVICE.split(/(?<=\.)\s+/).length]!
