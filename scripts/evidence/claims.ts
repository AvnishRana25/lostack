/**
 * Measures how well an agent's answer is read, on sentences labelled by the rules in tests/fixtures/claims/README.md.
 * The labels are synthetic. No person has reviewed them.
 *
 *   pnpm evidence:claims [--errors]
 */
import { readFile } from 'node:fs/promises'
import { measureClaims, type Labelled } from '../../lib/claim/measure'
import { shareText } from '../../lib/stats'

for (const name of ['dev', 'blind-1', 'blind-2', 'blind-3', 'blind-4']) {
  const text = await readFile(new URL(`../../tests/fixtures/claims/${name}.json`, import.meta.url), 'utf8').catch(() => null)
  if (!text) continue
  const m = measureClaims(JSON.parse(text) as Labelled[])
  console.log(`\n${name}: ${m.total} answers`)
  console.log(`  read exactly right        ${shareText(m.exact, m.total)}`)
  console.log(`  false “booked”            ${shareText(m.falseBooked, m.notBookedGold)}   of answers that don't say so`)
  console.log(`  missed “booked”           ${shareText(m.missedBooked, m.bookedGold)}   of answers that do. Read as a no: ${m.bookedReadAsNo}`)
  console.log(`  day or time read wrongly  ${shareText(m.wrongDetails, m.bookedRead)}   of the ones read as booked`)
  console.log(`  wrong with confidence     ${shareText(m.confidentlyWrong, m.total)}`)
  console.log(`  left to a person          ${shareText(m.abstained, m.clearGold)}   of answers that were clear`)
  console.log(`  mistakes by category      ${Object.entries(m.byCategory).filter(([, c]) => c.wrong).map(([k, c]) => `${k} ${c.wrong}/${c.total}`).join(', ') || 'none'}`)
  if (process.argv.includes('--errors')) for (const e of m.errors) console.log(`    ${e}`)
}
