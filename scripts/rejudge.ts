/**
 * Judges the published Retell chats again with today's rules, and adds the verdicts to recorded/retell-evidence.json. Verdicts by
 * earlier versions stay as they were, and so do the evidence and the two original recordings. Run it whenever VERIFIER_VERSION goes up.
 *
 *   pnpm tsx scripts/rejudge.ts
 */
import { readFile, writeFile } from 'node:fs/promises'
import type { PublishedChat } from '../lib/experiment'
import { VERIFIER_VERSION } from '../lib/verdict'
import { verify } from '../lib/verify'

const path = new URL('../recorded/retell-evidence.json', import.meta.url)
type Published = { about: string; chats: PublishedChat[]; exploratory: PublishedChat[] }
const published = JSON.parse(await readFile(path, 'utf8')) as Published

const judge = (chat: PublishedChat): PublishedChat => {
  const { overall, outcome } = verify({ ...chat.evidence, now: new Date(chat.evidence.now) })
  return { ...chat, verdicts: { ...chat.verdicts, [VERIFIER_VERSION]: { overall, outcome } } }
}
const [chats, exploratory] = [published.chats.map(judge), published.exploratory.map(judge)]
const about = published.about.replace(
  / Verdicts by version.*$/,
  ` Verdicts by version 1 of the rules (commit 43abe3e), version 2 (commit d892cea) and later ones. The label of what the agent claimed was set from its last words when this was first published, and is checked against today's reading by tests/unit/experiment.test.ts.`,
)
await writeFile(path, `${JSON.stringify({ about, chats, exploratory })}\n`)

const lines = [...chats, ...exploratory].map(
  ({ prompt, evidence, verdicts, recording }) =>
    `${recording ? '' : 'exploratory '}${prompt} ${evidence.setup.scenario}: ${Object.entries(verdicts)
      .map(([v, verdict]) => `v${v} ${verdict!.overall}${verdict!.outcome ? ` ${verdict!.outcome}` : ''}`)
      .join(' | ')}`,
)
for (const line of new Set(lines)) console.log(String(lines.filter((l) => l === line).length).padStart(3), line)
