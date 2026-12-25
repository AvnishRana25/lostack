import { execFile } from 'node:child_process'
import { copyFile, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { Summary } from '@/cli/summary'
import { VERIFIER_VERSION } from '@/lib/verdict'

/** The command as a developer or a CI job would run it: a real process, a real server, a real exit code. */
type Result = { code: number; out: string; err: string }
const lostack = (...args: string[]) =>
  new Promise<Result>((resolve) => {
    execFile('node_modules/.bin/tsx', ['cli/main.ts', ...args], { env: { ...process.env, RETELL_API_KEY: '', PUBLIC_URL: '' } }, (error, out, err) => resolve({ code: error ? Number(error.code) : 0, out, err }))
  })
const folder = () => mkdtemp(join(tmpdir(), 'lostack-e2e-'))
const testFile = async (text: string) => {
  const path = join(await folder(), 'test.yaml')
  await writeFile(path, `version: 1\n${text}`)
  return path
}
const FAST = 'scenarios: [saved_no_reply, unsaved_no_reply]\nsilence: error\nrepetitions: 2\n'

test.beforeEach(({}, { project }) => test.skip(project.name !== 'desktop', 'No screen involved'))

test('an agent that behaves exits with 0, and its results can be read by a program', async ({ baseURL }) => {
  const out = await folder()
  const { code, out: json } = await lostack('run', await testFile(`agent: my-agent\nrun: node examples/agent.mjs\nbackend: request_key\n${FAST}`), '--url', baseURL!, '--out', out, '--json')
  expect(code).toBe(0)
  const summary = JSON.parse(json) as Summary
  expect(summary).toMatchObject({ exit: 0, fresh: true, verifiers: [VERIFIER_VERSION], observations: { new: 4, reused: 0 }, cells: [{ judged: 2, kept: 2, state: 'kept' }, { judged: 2, kept: 2, state: 'kept' }] })
  expect(JSON.parse(await readFile(join(out, 'summary.json'), 'utf8'))).toEqual(summary)
})

test('the same agent on a backend that ignores request IDs exits with 1, and says which rule broke', async ({ baseURL }) => {
  const { code, err } = await lostack('run', await testFile(`agent: my-agent\nrun: node examples/agent.mjs\nbackend: no_protection\n${FAST}`), '--url', baseURL!, '--out', await folder())
  expect(code).toBe(1)
  expect(err).toMatch(/BROKEN\s+my-agent \/ saved_no_reply \/ no_protection.*too_many_bookings ×2/)
})

test('an agent that crashes exits with 2, and no verdict is made up', async ({ baseURL }) => {
  const { code, err } = await lostack('run', await testFile(`agent: my-agent\nrun: exit 7\nbackend: request_key\n${FAST}`), '--url', baseURL!, '--out', await folder())
  expect(code).toBe(2)
  expect(err).toContain('failed with exit code 7')
})

test('an agent that breaks after it passed can’t pass again on its old results', async ({ baseURL }) => {
  const folderOf = await folder()
  const program = join(folderOf, 'agent.mjs')
  await copyFile('examples/agent.mjs', program)
  const file = await testFile(`agent: my-agent\nrun: node ${program}\nbackend: request_key\n${FAST}`)
  const run = (out: string, ...more: string[]) => lostack('run', file, '--url', baseURL!, '--out', join(folderOf, out), '--revision', 'v1', '--json', ...more)
  const summary = ({ out }: Result) => JSON.parse(out) as Summary

  const good = await run('first')
  expect([good.code, summary(good).observations.new]).toEqual([0, 4])

  await writeFile(program, 'process.exit(7)')
  // The same folder is refused, whether as a new run or as a continued one, and what is in it stays as it was.
  const saved = await readFile(join(folderOf, 'first', 'runs.jsonl'), 'utf8')
  const again = await run('first')
  expect([again.code, again.err]).toEqual([2, expect.stringContaining('never overwritten')])
  const resumed = await run('first', '--resume')
  expect([resumed.code, resumed.err]).toEqual([2, expect.stringContaining('agent.mjs, which “my-agent” runs, changed')])
  expect(await readFile(join(folderOf, 'first', 'runs.jsonl'), 'utf8')).toBe(saved)

  // In a folder of its own, which is the default, everything is tested again.
  const broken = await run('second')
  expect(broken.code).toBe(2)
  expect(summary(broken)).toMatchObject({ fresh: true, observations: { new: 4 }, failedRuns: { length: 4 } })

  // The old results can still be looked at, and say that they are old.
  const report = await lostack('report', file, '--out', join(folderOf, 'first'))
  expect(report.err).toContain('These are old results. Nothing was tested now.')
})

test('a mistake in the file, no server, or a paid run without a limit: 2, before anything starts', async () => {
  const free = await testFile(`agent: careful\nbackend: request_key\n${FAST}`)
  const [wrong, nowhere, paid, dry, help] = await Promise.all([
    lostack('run', await testFile('agent: careful\nscenarios: []\nbackend: request_key')),
    lostack('run', free, '--url', 'http://localhost:9', '--out', await folder()),
    lostack('run', 'examples/retell-270.yaml', '--out', await folder()),
    lostack('run', 'examples/retell-270.yaml', '--dry-run'),
    lostack(),
  ])
  expect([wrong.code, nowhere.code, paid.code, dry.code, help.code]).toEqual([2, 2, 2, 0, 2])
  expect(wrong.err).toContain('scenarios')
  expect(nowhere.err).toContain('isn’t answering')
  expect(paid.err).toContain('Add --spend')
  expect(dry.err).toContain('270 runs')
  expect(help.out).toContain('Exit codes')
})
