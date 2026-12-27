import { execFileSync } from 'node:child_process'
import { expect, test } from 'vitest'

test('every fault that pnpm evidence:break puts into the code still fits it, so a long run can’t stop half-way', () => {
  expect(execFileSync('node_modules/.bin/tsx', ['scripts/evidence/break.ts', '--check'], { encoding: 'utf8' })).toMatch(/^All \d+ faults fit the code/)
})
