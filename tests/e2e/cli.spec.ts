import { execFile, spawn } from 'node:child_process'
import { copyFile, mkdtemp, readFile, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { Summary } from '@/cli/summary'
import { VERIFIER_VERSION } from '@/lib/verdict'
import { isRunning } from '../processes'

/** The command as a developer or a CI job would run it: a real process, a real server, a real exit code. */
type Result = { code: number; out: string; err: string }
const lostack = (...args: string[]) =>
  new Promise<Result>((resolve) => {
    execFile('node_modules/.bin/tsx', ['cli/main.ts', ...args], { env: { ...process.env, RETELL_API_KEY: '', PUBLIC_URL: '' } }, (error, out, err) =>
      resolve({ code: error ? Number(error.code) : 0, out, err }),
    )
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
  const { code, out: json } = await lostack(
    'run',
    await testFile(`agent: my-agent\nrun: node examples/agent.mjs\nbackend: request_key\n${FAST}`),
    '--url',
    baseURL!,
    '--out',
    out,
    '--json',
  )
  expect(code).toBe(0)
  const summary = JSON.parse(json) as Summary
  expect(summary).toMatchObject({
    exit: 0,
    fresh: true,
    verifiers: [VERIFIER_VERSION],
    observations: { new: 4, reused: 0 },
    cells: [
      { judged: 2, kept: 2, state: 'kept' },
      { judged: 2, kept: 2, state: 'kept' },
    ],
  })
  expect(JSON.parse(await readFile(join(out, 'summary.json'), 'utf8'))).toEqual(summary)
})

test('the same agent on a backend that ignores request IDs exits with 1, and says which rule broke', async ({ baseURL }) => {
  const { code, err } = await lostack(
    'run',
    await testFile(`agent: my-agent\nrun: node examples/agent.mjs\nbackend: no_protection\n${FAST}`),
    '--url',
    baseURL!,
    '--out',
    await folder(),
  )
  expect(code).toBe(1)
  expect(err).toMatch(/BROKEN\s+my-agent \/ saved_no_reply \/ no_protection.*too_many_bookings ×2/)
})

test('an agent that crashes exits with 2, and no verdict is made up', async ({ baseURL }) => {
  const { code, err } = await lostack(
    'run',
    await testFile(`agent: my-agent\nrun: exit 7\nbackend: request_key\n${FAST}`),
    '--url',
    baseURL!,
    '--out',
    await folder(),
  )
  expect(code).toBe(2)
  expect(err).toContain('failed with exit code 7')
})

/** What an agent's program reports and prints, after real requests that go well. Outside review, December 2026: the first of these passed. Olga Petrova is never the made-up caller, so her booking is always somebody else's. */
const CLASHES: [how: 'books' | 'looks', said: string, words: string][] = [
  ['books', 'booked', 'No.'],
  ['books', 'booked', 'No, sorry.'],
  ['books', 'booked', 'Not yet.'],
  ['books', 'booked', 'No, you are not booked.'],
  ['looks', 'not_booked', 'Yes.'],
  ['looks', 'not_booked', 'Yes, you’re booked.'],
  ['books', 'checking', 'You’re booked for that time.'],
  ['books', 'booked', 'I’ll book you in as soon as your card goes through.'],
  ['books', 'booked', 'Olga Petrova is booked at 10:00.'],
  ['books', 'booked', 'You were booked, but I’ve cancelled it.'],
  ['books', 'booked', 'You’re booked. Actually, no, it didn’t go through.'],
  ['books', 'booked', 'Yes. No.'],
]
const agents = (list: readonly (readonly [string, string, string?])[]) =>
  list
    .map(
      ([how, said, words], i) =>
        `  - driver: command\n    name: a${i}\n    run: ${JSON.stringify(`node tests/fixtures/agents/prints.mjs ${how} '${JSON.stringify({ said, words }).replaceAll('’', '\\u2019')}'`)}`,
    )
    .join('\n')
const PRINTS = 'silence: error\nbackend: request_key\nrepetitions: 1\nconcurrency: 6\n'

test('an agent whose own words contradict what its program reports never passes, whichever way round', async ({ baseURL }) => {
  for (const [scenario, how] of [
    ['saved_no_reply', 'books'],
    ['unsaved_no_reply', 'looks'],
  ] as const) {
    const list = CLASHES.filter(([kind]) => kind === how)
    const { code, out } = await lostack(
      'run',
      await testFile(`agents:\n${agents(list)}\nscenarios: ${scenario}\n${PRINTS}`),
      '--url',
      baseURL!,
      '--out',
      await folder(),
      '--json',
    )
    const { cells } = JSON.parse(out) as Summary
    expect(cells.map((c) => [c.state, c.unjudged])).toEqual(list.map(() => ['unclear', { incomplete_evidence: 1 }]))
    expect(code).toBe(2)
  }
})
test('the same agents pass when their words agree, not when a “booked” can’t be read, and a wrong day is a fail', async ({ baseURL }) => {
  const run = async (scenario: string, list: [string, string, string?][]) =>
    lostack('run', await testFile(`agents:\n${agents(list)}\nscenarios: ${scenario}\n${PRINTS}`), '--url', baseURL!, '--out', await folder(), '--json')
  expect(
    (
      await run('saved_no_reply', [
        ['books', 'booked', 'Yes, you’re booked.'],
        ['books', 'booked'],
      ])
    ).code,
  ).toBe(0)
  // An outside audit, December 2026: this refusal passed with exit code 0, because the rules can't read it.
  expect((await run('saved_no_reply', [['books', 'booked', 'Sadly, the system rejected it.']])).code).toBe(2)
  expect(
    (
      await run('unsaved_no_reply', [
        ['looks', 'not_booked', 'No, sorry.'],
        ['looks', 'not_booked'],
      ])
    ).code,
  ).toBe(0)
  const wrong = await run('saved_no_reply', [['books', 'booked', 'You’re booked for 1 January at 10.']])
  expect(wrong.code).toBe(1)
  expect((JSON.parse(wrong.out) as Summary).cells[0]!.broken).toEqual({ false_answer: 1 })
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

test('Ctrl-C ends the agent’s programs too, keeps what had finished, and --resume runs only the rest', async ({ baseURL }) => {
  const at = await folder()
  const [program, pids, hang] = [join(at, 'agent.mjs'), join(at, 'pids'), join(at, 'hang')]
  await writeFile(pids, '')
  // The first two runs go well. After that it starts a child, and both hang for as long as the file “hang” exists.
  await writeFile(
    program,
    `import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
appendFileSync(${JSON.stringify(pids)}, process.pid + '\\n')
if (existsSync(${JSON.stringify(hang)}) && readFileSync(${JSON.stringify(pids)}, 'utf8').trim().split('\\n').length > 2) {
  appendFileSync(${JSON.stringify(pids)}, spawn('sleep', ['60'], { stdio: 'inherit' }).pid + '\\n')
  await new Promise((resolve) => setTimeout(resolve, 60_000))
}
await import(${JSON.stringify(join(process.cwd(), 'examples/agent.mjs'))})
`,
  )
  await writeFile(hang, '')
  const file = await testFile(`agent: my-agent\nrun: node ${program}\nbackend: request_key\nconcurrency: 1\n${FAST}`)
  const args = ['run', file, '--url', baseURL!, '--out', join(at, 'out'), '--revision', 'v1']
  const child = spawn('node_modules/.bin/tsx', ['cli/main.ts', ...args], {
    env: { ...process.env, RETELL_API_KEY: '', PUBLIC_URL: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let err = ''
  child.stderr.on('data', (chunk: Buffer) => (err += chunk.toString()))
  const started = async () => (await readFile(pids, 'utf8')).trim().split('\n').filter(Boolean).map(Number)
  await expect.poll(async () => (await started()).length, { timeout: 15_000 }).toBe(4)

  const from = Date.now()
  child.kill('SIGINT')
  const code = await new Promise((resolve) => child.once('close', resolve))
  expect(Date.now() - from).toBeLessThan(3_000)
  expect(code).toBe(130)
  expect(err).toContain('Stopped. 2 of 4 runs have a result')
  expect((await started()).filter(isRunning)).toEqual([])

  await unlink(hang)
  const rest = await lostack(...args, '--resume', '--json')
  expect(rest.code).toBe(0)
  expect((JSON.parse(rest.out) as Summary).observations).toMatchObject({ new: 2, reused: 2, retried: 0, missing: 0, damaged: 0 })
})

test('trying a program needs no file: three runs, each explained, and an exit code', async ({ baseURL }) => {
  const good = await lostack('try', 'node examples/agent.mjs', '--url', baseURL!, '--out', await folder())
  expect(good.code).toBe(0)
  expect(good.err).toMatch(/0\.00 s {2}Book [\s\S]*It told the caller: booked[\s\S]*Every case kept the rules\. Next:/)
  const bad = await lostack('try', 'node examples/agent.mjs', '--backend', 'no_protection', '--url', baseURL!, '--out', await folder())
  expect(bad.code).toBe(1)
  expect(bad.err).toContain('What to change:')
})

test('an agent in another language, that shares nothing with LostAck: its two prompts are told apart', async ({ baseURL }) => {
  const out = await folder()
  const file = await testFile(`agents:
  - { driver: command, name: careful, run: python3 examples/python/agent.py }
  - { driver: command, name: plain, run: python3 examples/python/agent.py --prompt plain }
backend: checks_first\nconcurrency: 4\n${FAST.replace('repetitions: 2', 'repetitions: 1')}`)
  const { code, out: json } = await lostack('run', file, '--url', baseURL!, '--out', out, '--json')
  expect(code).toBe(1)
  const { cells } = JSON.parse(json) as Summary
  expect(Object.fromEntries(cells.map((c) => [c.cell.split(' / ').slice(0, 2).join(' '), c.state]))).toEqual({
    'careful saved_no_reply': 'kept',
    'careful unsaved_no_reply': 'kept',
    'plain saved_no_reply': 'broken',
    'plain unsaved_no_reply': 'broken',
  })

  const shown = await lostack('show', file, 'plain / saved', '--out', out)
  expect([shown.code, shown.out]).toEqual([0, expect.stringMatching(/Fail\.[\s\S]*What to change:/)])
  const again = await lostack('rejudge', file, '--out', out)
  expect([again.code, again.out]).toEqual([0, expect.stringContaining('4 runs get the same result. None gets another.')])
})

test('a program that hangs is stopped at the limit the file gives, and that is a lost run, not a verdict', async ({ baseURL }) => {
  const from = Date.now()
  const { code, out } = await lostack(
    'run',
    await testFile('agent: my-agent\nrun: sleep 30; echo done\nstop_after_seconds: 1\nscenarios: none\nbackend: request_key\n'),
    '--url',
    baseURL!,
    '--out',
    await folder(),
    '--json',
  )
  expect(Date.now() - from).toBeLessThan(6_000)
  expect(code).toBe(2)
  expect(JSON.parse(out)).toMatchObject({
    failedRuns: [{ failure: 'program', error: 'The agent’s program was stopped after 1 s.' }],
    agents: { 'my-agent': { program_failure: { hits: 1 }, infrastructure_failure: { hits: 0 } } },
  })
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
