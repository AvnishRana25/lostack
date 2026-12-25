/**
 * Breaks copies of the code on purpose, and checks the database tests notice. Your files aren't touched.
 * The first copy isn't broken and has to pass. Otherwise a crowded database could make every break look caught.
 *
 *   pnpm evidence:break
 */
import { execFile } from 'node:child_process'
import { cp, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

const BREAKS: [name: string, file: string, from: string, to: string][] = [
  ['one-per-slot rule not enforced', 'lib/backend.ts', "slotLock: contract === 'unique_slot' ? `${date} ${time}` : null", 'slotLock: null'],
  ['request ID not stored', 'lib/backend.ts', "requestKey: contract === 'request_key' ? (requestKey ?? null) : null", 'requestKey: null'],
  ['"not saved" is really saved', 'lib/backend.ts', 'if (rollback) throw new RolledBack()', ''],
  ['requests queue up, so nothing can race', 'lib/backend.ts', '      async (tx) => {', '      async (tx) => {\n        await tx.$queryRaw`SELECT id FROM "Session" WHERE id = ${sessionId} FOR UPDATE`'],
  ['the failure hits every booking', 'lib/store.ts', '  return count === 1\n', '  return count >= 0\n'],
  ['a result before every save has finished', 'lib/verify.ts', 'unsettled.some((a) => now.getTime() - Date.parse(a.receivedAt) < GIVE_UP_MS)', 'false'],
  ['records judged from the trace', 'lib/store.ts', 'const bookings = row.bookings.map(toBooking)', 'const bookings = row.bookings.map(toBooking).filter((b) => attempts.some((a) => a.id === b.attemptId))'],
  ['sessions can cancel each other’s bookings', 'lib/backend.ts', 'where: { id, sessionId, cancelledAt: null }', 'where: { id, cancelledAt: null }'],
]
const COPY = ['lib', 'tests', 'app', 'components', 'scripts', 'recorded', 'vitest.config.ts', 'tsconfig.json', 'package.json', '.env']
/** Each copy opens up to 40 database connections, and Postgres allows 100 by default. */
const AT_ONCE = 2
const CONTROL: (typeof BREAKS)[number] = ['nothing broken', 'lib/backend.ts', '', '']
const run = promisify(execFile)

async function tryBreak([name, file, from, to]: (typeof BREAKS)[number]): Promise<boolean> {
  const dir = await mkdtemp(join(tmpdir(), 'lostack-break-'))
  try {
    await Promise.all(COPY.map((path) => cp(path, join(dir, path), { recursive: true })))
    await symlink(join(process.cwd(), 'node_modules'), join(dir, 'node_modules'))
    const code = await readFile(join(dir, file), 'utf8')
    if (from && code.split(from).length !== 2) throw new Error(`"${name}" no longer matches the code in ${file}. Update it.`)
    await writeFile(join(dir, file), code.replace(from, to))
    const output = await run('node_modules/.bin/vitest', ['run', 'tests/db'], { cwd: dir }).then((r) => r.stdout, (e: { stdout: string; stderr: string }) => e.stdout + e.stderr)
    if (/too many clients/i.test(output)) throw new Error('The database ran out of connections, so this run proves nothing.')
    const failed = Number(/Tests\s+(\d+) failed/.exec(output)?.[1] ?? 0)
    if (!/Tests\s+.*\d+ passed/.test(output)) throw new Error(`"${name}" stopped the tests from running at all.`)
    console.log(`${from ? (failed ? 'caught' : 'MISSED') : failed ? 'BROKEN' : 'passed'}  ${name}${failed ? `, ${failed} failed` : ''}`)
    return failed > 0
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

async function main() {
  if (await tryBreak(CONTROL)) throw new Error('The unbroken copy failed, so nothing else can be trusted.')
  const queue = [...BREAKS]
  const results: boolean[] = []
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let next = queue.shift(); next; next = queue.shift()) results.push(await tryBreak(next))
  }))
  console.log(`${results.filter(Boolean).length} of ${BREAKS.length} caught`)
  process.exitCode = results.every(Boolean) ? 0 : 1
}
void main()
