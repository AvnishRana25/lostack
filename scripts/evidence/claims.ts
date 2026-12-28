/**
 * Measures how well an agent's answer is read, on sentences labelled by the rules in tests/fixtures/claims/README.md.
 * The labels are synthetic. No person has reviewed them. Only the last set was unseen when it was first measured, so only that first score
 * says how the parser does on something new. The README has it.
 *
 *   pnpm evidence:claims [--errors] [--json]
 */
import { readFile } from 'node:fs/promises'
import { measureClaims, type Labelled } from '../../lib/claim/measure'
import { shareText } from '../../lib/stats'

const SETS = ['dev', 'blind-1', 'blind-2', 'blind-3', 'blind-4', 'blind-5', 'blind-6', 'blind-7']
type Row = Labelled & { difficulty?: string }
const load = async (name: string): Promise<Row[] | null> => {
  const text = await readFile(new URL(`../../tests/fixtures/claims/${name}.json`, import.meta.url), 'utf8').catch(() => null)
  return text ? (JSON.parse(text) as Row[]) : null
}

function report(name: string, rows: readonly Row[]): void {
  const m = measureClaims(rows)
  const line = (what: string, hits: number, of: number, note = '') => console.log(`  ${what.padEnd(34)} ${shareText(hits, of)}${note}`)
  console.log(`\n${name}: ${m.total} answers`)
  line('read exactly right', m.exact, m.total)
  for (const kind of [...new Set(rows.flatMap((r) => r.difficulty ?? []))]) {
    const part = measureClaims(rows.filter((r) => r.difficulty === kind))
    line(`  of the ${kind} ones`, part.exact, part.total)
  }
  line('false “booked”', m.falseBooked, m.notBookedGold, ' of answers that don’t say so')
  line('false “not booked”', m.falseRejected, m.notRejectedGold, ' of answers that don’t say so')
  line('wrong with confidence, all kinds', m.confidentlyWrong, m.total)
  line('day or time read wrongly', m.wrongDetails, m.bookedRead, ' of the ones read as booked')
  line('clear, and read', m.clearGold - m.abstained, m.clearGold, ' of the clear answers')
  line('clear, but left to a person', m.abstained, m.clearGold, ' of the clear answers')
  line('missed “booked”', m.missedBooked, m.bookedGold, ` of answers that say so. Read as a no: ${m.bookedReadAsNo}`)
  console.log('  by status                          precision (right of those read so) and recall (right of those labelled so)')
  for (const [status, c] of Object.entries(m.perClass))
    console.log(`    ${status.padEnd(12)} precision ${shareText(c.right, c.readAs)}; recall ${shareText(c.right, c.labelled)}`)
  console.log('  confusion (label: read as)')
  for (const [gold, row] of Object.entries(m.confusion))
    console.log(
      `    ${gold.padEnd(12)} ${Object.entries(row)
        .map(([as, n]) => `${as} ${n}`)
        .join(', ')}`,
    )
  console.log(
    `  by category                        ${Object.entries(m.byCategory)
      .map(([k, c]) => `${k} ${c.exact}/${c.total}${c.confidentlyWrong ? ` (${c.confidentlyWrong} wrong)` : ''}`)
      .join(', ')}`,
  )
  if (process.argv.includes('--errors')) for (const e of m.errors) console.log(`    ${e}`)
}

const all: Record<string, ReturnType<typeof measureClaims>> = {}
for (const name of SETS) {
  const rows = await load(name)
  if (!rows) continue
  if (process.argv.includes('--json')) all[name] = measureClaims(rows)
  else report(name, rows)
}
if (process.argv.includes('--json')) console.log(JSON.stringify(all, null, 2))
