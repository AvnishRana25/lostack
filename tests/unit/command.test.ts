import { spawn } from 'node:child_process'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'
import { ProgramError, runCommand, stopCommands, tail } from '@/cli/command'
import { isRunning } from '../processes'

/**
 * Somebody else's program, stopped for real. An error that says “it was stopped” proves nothing: an earlier version said so after five
 * seconds of waiting. So these measure how long it took, and look whether the processes are still there.
 */
const DEADLINE_MS = 200
/** Enough for the deadline, the time a program gets to end by itself, and a busy computer. */
const PROMPT_MS = 1_000

const timed = async <T>(work: Promise<T>) => {
  const from = performance.now()
  const result = await work.then(
    (value) => ({ value, error: null }),
    (error: unknown) => ({ value: null, error: error as ProgramError }),
  )
  return { ...result, ms: performance.now() - from }
}
const run = (command: string, deadlineMs = DEADLINE_MS, input: object = {}) => timed(runCommand(command, input, deadlineMs))
/** A program that starts another, which starts a third. Each writes its process ID down and waits for half a minute. Shell scripts, because they start at once. */
async function family({ ignoreTerm = false, outlived = false } = {}) {
  const folder = await mkdtemp(join(tmpdir(), 'lostack-command-'))
  const [pids, program] = [join(folder, 'pids'), join(folder, 'agent.sh')]
  await writeFile(
    program,
    `${ignoreTerm ? "trap '' TERM" : ''}
    echo $$ >> ${pids}
    if [ $1 -lt 3 ]; then sh ${program} $(($1 + 1)) & fi
    if [ $1 = 1 ] && ${outlived}; then sleep 0.5; echo '{"words":"done"}'; exit 0; fi
    sleep 30; echo late`,
  )
  return { command: `sh ${program} 1`, pids: async () => (await readFile(pids, 'utf8')).trim().split('\n').map(Number) }
}

describe('a program that doesn’t end in time', () => {
  test.each([
    ['one process', 'sleep 5'],
    ['a shell that waits for a child', 'sleep 5; echo done'],
    ['a pipeline', 'sleep 5 | cat'],
    ['a child in the background that keeps the output open', 'sleep 5 & sleep 5; echo done'],
    ['a shell that ignores the polite request', 'trap "" TERM; sleep 5; sleep 5'],
    ['a flood of output', 'yes'],
    ['a program that never reads its input', 'exec 0<&-; sleep 5; true'],
  ])('%s is stopped at the deadline, not when it feels like it', async (_, command) => {
    const { error, ms } = await run(command)
    expect(error).toMatchObject({ reason: 'timeout', message: 'The agent’s program was stopped after 0.2 s.' })
    expect(ms).toBeGreaterThanOrEqual(DEADLINE_MS - 5)
    expect(ms).toBeLessThan(PROMPT_MS)
  })
  test.each([
    ['that end when asked', {}],
    ['that ignore being asked', { ignoreTerm: true }],
  ])('its children and grandchildren are gone too: ones %s', async (_, options) => {
    const { command, pids } = await family(options)
    const { error, ms } = await run(command, 600)
    expect(error).toMatchObject({ reason: 'timeout' })
    // Three shells to start, and the time they get to end by themselves. The children sleep for 30 s, so this still catches waiting for them.
    expect(ms).toBeLessThan(600 + 2 * PROMPT_MS)
    expect(await pids()).toHaveLength(3)
    expect((await pids()).filter(isRunning)).toEqual([])
  })
  test('nothing else is touched, even another program doing the same', async () => {
    const mine = spawn('sleep', ['5'], { stdio: 'ignore' })
    const other = runCommand(`sleep 0.6; echo '{"words":"still here"}'`, {}, 5_000)
    await run('sleep 5')
    expect(isRunning(mine.pid!)).toBe(true)
    expect(await other).toEqual({ words: 'still here' })
    mine.kill()
  })
})

describe('a program that ends', () => {
  test('and leaves a child behind that keeps the output open: its answer is used at once, and the child is stopped', async () => {
    const { command, pids } = await family({ outlived: true })
    const tooLong = new Promise<{ value: string; ms: number }>((resolve) => setTimeout(() => resolve({ value: 'still waiting', ms: 6_000 }), 6_000))
    const { value, ms } = await Promise.race([run(command, 20_000), tooLong])
    expect(value).toEqual({ words: 'done' })
    expect(ms).toBeLessThan(5_000) // the child would have kept it open for 30 s
    expect((await pids()).filter(isRunning)).toEqual([])
  })
  test('and whose child says goodbye when it is stopped: the answer is still the answer', async () => {
    expect(await run(`sh -c 'trap "echo shutting down; exit" TERM; sleep 5 & wait' & sleep 0.3; echo '{"words":"ok"}'`, 5_000)).toMatchObject({
      value: { words: 'ok' },
    })
  })
  test('just in time: waiting for its last output doesn’t make it late', async () => {
    expect(await run(`sleep 5 & sleep 0.5; echo '{"words":"ok"}'`, 650)).toMatchObject({ value: { words: 'ok' } })
  })
  test('without ever reading its input, however long that is', async () => {
    expect(await run(`echo '{"words":"x"}'`, 5_000, { caller: 'x'.repeat(3_000_000) })).toMatchObject({ value: { words: 'x' } })
  })
  test('unexpectedly, by a signal: said as it is, and not called a timeout', async () => {
    expect((await run('kill -9 $$', 5_000)).error).toMatchObject({ reason: 'signal', message: 'The agent’s program was ended by SIGKILL, and not by LostAck.' })
  })
  test('with an error code, or with a command that doesn’t exist', async () => {
    expect((await run('exit 3', 5_000)).error).toMatchObject({ reason: 'exit', message: expect.stringContaining('exit code 3') })
    expect((await run('no-such-program-anywhere 2>/dev/null', 5_000)).error).toMatchObject({ reason: 'exit', message: expect.stringContaining('wasn’t found') })
  })
  test('several at once don’t get in each other’s way', async () => {
    const all = await Promise.all(Array.from({ length: 6 }, (_, i) => (i % 2 ? run('sleep 5; true') : run(`echo '{"words":"${i}"}'`, 5_000))))
    expect(all.map(({ value, error }) => value?.words ?? error?.reason)).toEqual(['0', 'timeout', '2', 'timeout', '4', 'timeout'])
  })
})

test('stopping by hand ends every program that is still running, and starts no more', async () => {
  const controller = new AbortController()
  const [a, b] = [await family(), await family({ ignoreTerm: true })]
  const both = [a, b].map(({ command }) => timed(runCommand(command, {}, 20_000, controller.signal)))
  await new Promise((resolve) => setTimeout(resolve, 600))
  const from = performance.now()
  controller.abort()
  for (const { error } of await Promise.all(both)) expect(error).toMatchObject({ reason: 'interrupted' })
  expect(performance.now() - from).toBeLessThan(PROMPT_MS)
  expect([...(await a.pids()), ...(await b.pids())].filter(isRunning)).toEqual([])
  expect((await timed(runCommand('echo never', {}, 5_000, controller.signal))).error).toMatchObject({ reason: 'interrupted' })
})
test('when LostAck’s own process is about to end, it doesn’t wait or ask', { concurrent: false }, async () => {
  const { command, pids } = await family({ ignoreTerm: true })
  const running = timed(runCommand(command, {}, 20_000))
  await new Promise((resolve) => setTimeout(resolve, 600))
  stopCommands()
  expect((await running).error).toMatchObject({ reason: 'signal' })
  expect((await pids()).filter(isRunning)).toEqual([])
})

describe('only the end of the output is kept', () => {
  test('whatever is written, the memory it takes has a limit', () => {
    const kept = tail(64 * 1024)
    for (let i = 0; i < 2_000; i++) kept.add(Buffer.alloc(50_000, 'a'))
    expect(kept.bytes()).toBeLessThanOrEqual(64 * 1024 * 2)
    kept.add(Buffer.from('\n{"words":"the end"}\n'))
    expect(kept.lastLine()).toBe('{"words":"the end"}')
  })
  test('a letter that arrives in two halves is still one letter', () => {
    const kept = tail(1024)
    for (const byte of Buffer.from('{"words":"You’re booked."}')) kept.add(Buffer.from([byte]))
    expect(kept.lastLine()).toBe('{"words":"You’re booked."}')
  })
  test('a long log before the answer doesn’t matter', async () => {
    const { value } = await run(`node -e "for (let i = 0; i < 200000; i++) console.log('log line ' + i)"; echo '{"words":"after all that"}'`, 10_000)
    expect(value).toEqual({ words: 'after all that' })
  })
})
