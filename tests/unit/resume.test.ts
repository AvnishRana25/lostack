import { mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises'
import { hostname, tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, test } from 'vitest'
import type { Drive } from '@/cli/drivers'
import { execute, type Options } from '@/cli/execute'
import { lock, newest, readJournal, RESULTS, stamp } from '@/cli/journal'
import { summaryText } from '@/cli/print'
import { differences, identify, type Provenance } from '@/cli/provenance'
import { plan, readSpec, type Spec } from '@/cli/spec'
import { summarise } from '@/cli/summary'
import { example } from '@/lib/experiment'
import type { SessionView } from '@/lib/store'
import { verify } from '@/lib/verify'

/** An old success must never pass for a new one. Every way that could happen has a test here. They share a folder, so they run one after another. */

const { evidence } = example('careful', 'saved_no_reply')
const GOOD = {
  ...evidence,
  attempts: [...evidence.attempts],
  bookings: [...evidence.bookings],
  verdict: verify({ ...evidence, now: new Date(evidence.now) }),
} as unknown as SessionView
const works: Drive = async () => ({ view: GOOD, costCents: 0 })
const crashes: Drive = async () => {
  throw new Error('exit code 7')
}
/** Finishes this many runs and then breaks on all the rest. */
const worksFor = (runs: number): Drive => {
  let left = runs
  return async (r) => (left-- > 0 ? works(r) : crashes(r))
}

const TARGET = { url: 'http://localhost:3100', version: '1', verifier: 3, build: 'b1' }
let folder: string
let path: string
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'lostack-resume-'))
  path = join(folder, RESULTS)
  await writeFile(join(folder, 'agent.mjs'), 'good')
})
const spec = (change: object = {}) =>
  readSpec(
    {
      version: 1,
      agent: 'mine',
      run: `node ${folder}/agent.mjs`,
      revision: 'v1',
      scenarios: ['saved_no_reply', 'unsaved_no_reply'],
      backend: 'request_key',
      repetitions: 2,
      ...change,
    },
    'test',
  )
const who = (s: Spec, target = TARGET, revision?: string) => identify(s, target, { cwd: folder, revision })
const go = async (s: Spec, drive: Drive, change: Partial<Options> = {}) => {
  const { invocation } = await execute(s, path, drive, { provenance: await who(s), limitCents: 0, ...change })
  return summarise(s, plan(s), (await readJournal(path))!, { invocation })
}
const resumed = { resume: true }

test('the experiment that found the defect: a good agent, then the same command starts a program that crashes', { concurrent: false }, async () => {
  expect(await go(spec(), works)).toMatchObject({ exit: 0, fresh: true, observations: { new: 4 } })
  await writeFile(join(folder, 'agent.mjs'), 'process.exit(7)')
  await expect(go(spec(), crashes)).rejects.toThrow(/never overwritten/) // the same folder is refused
  path = join(folder, 'second', RESULTS) // what the command does by itself
  expect(await go(spec(), crashes)).toMatchObject({
    exit: 2,
    observations: { new: 4 },
    failedRuns: expect.arrayContaining([{ id: expect.any(String), error: 'exit code 7', failure: 'unknown' }]),
  })
})

describe('continuing', { concurrent: false }, () => {
  test('after an interruption, only what is missing or broke is run, and the summary says which is which', async () => {
    await go(spec(), worksFor(3))
    let calls = 0
    const summary = await go(
      spec(),
      async (r) => {
        calls++
        return works(r)
      },
      resumed,
    )
    expect(calls).toBe(1)
    expect(summary).toMatchObject({ exit: 0, fresh: false, observations: { new: 0, retried: 1, reused: 3, missing: 0 } })
    expect(summaryText(summary)).toMatch(/1 made just now after a failed try, 3 reused from an earlier start\. Made between/)
    expect((await readJournal(path))!.records).toHaveLength(5) // both tries are still there
  })
  test('a last line cut short is moved to a file of its own, and that run happens again', async () => {
    await go(spec(), works)
    const text = await readFile(path, 'utf8')
    await writeFile(path, text.slice(0, -40))
    expect(await go(spec(), works, resumed)).toMatchObject({ exit: 0, observations: { new: 1, reused: 3, damaged: 0 } })
    const aside = (await readdir(folder)).filter((name) => name.includes('cut-off'))
    expect(aside).toHaveLength(1)
    expect(text).toContain(await readFile(join(folder, aside[0]!), 'utf8'))
  })
  test('when everything is finished there is nothing to continue, so “run” can’t end in a pass that tested nothing', async () => {
    await go(spec(), works)
    await expect(go(spec(), works, resumed)).rejects.toThrow(/Nothing is left to run/)
  })
  test('a damaged line in the middle is refused, because it can’t be known what it was', async () => {
    await go(spec(), worksFor(3))
    const lines = (await readFile(path, 'utf8')).split('\n')
    await writeFile(path, [...lines.slice(0, 3), lines[3]!.slice(0, 50), ...lines.slice(4)].join('\n'))
    await expect(go(spec(), works, resumed)).rejects.toThrow(/damaged at line 4/)
    const journal = (await readJournal(path))!
    expect(summarise(spec(), plan(spec()), journal, { invocation: null })).toMatchObject({ exit: 2, observations: { damaged: 1, missing: 1 } })
  })
  test('results that don’t say what made them are refused, and can still be shown as old ones', async () => {
    await go(spec(), worksFor(3))
    const [header, ...rest] = (await readFile(path, 'utf8')).split('\n')
    await writeFile(path, [JSON.stringify({ ...JSON.parse(header!), version: 1, provenance: undefined }), ...rest].join('\n'))
    await expect(go(spec(), works, resumed)).rejects.toThrow(/don’t say what made them/)
    const summary = summarise(spec(), plan(spec()), (await readJournal(path))!, { invocation: null })
    expect(summary).toMatchObject({ fresh: false, observations: { historical: 4 }, notes: [expect.stringContaining('before LostAck recorded')] })
    expect(summaryText(summary)).toContain('These are old results. Nothing was tested now.')
  })
  test('an empty set of results continues from the start, and by itself is never a pass', async () => {
    await expect(go(spec(), works, resumed)).rejects.toThrow(/nothing to continue/i)
    await execute(spec(), path, works, { provenance: await who(spec()), limitCents: 0 })
    const lines = (await readFile(path, 'utf8')).split('\n')
    await writeFile(path, `${lines[0]}\n`) // stopped before the first run
    expect(summarise(spec(), plan(spec()), (await readJournal(path))!, { invocation: null })).toMatchObject({ exit: 2, observations: { missing: 4 } })
    expect(await go(spec(), works, resumed)).toMatchObject({ exit: 0, fresh: true, observations: { new: 4 } })
  })
  test('a file that isn’t ours is refused', async () => {
    await writeFile(path, 'hello\n')
    await expect(go(spec(), works, resumed)).rejects.toThrow(/isn’t a LostAck results file/)
  })
})

describe('what stops results from being joined', { concurrent: false }, () => {
  const base = async () => who(spec())
  const hosted = (change: object = {}) =>
    spec({
      agent: undefined,
      run: undefined,
      revision: undefined,
      agents: [{ driver: 'retell', models: ['m1'], prompts: ['plain'], cents_per_run: 7, ...change }],
    })

  test('nothing, when nothing changed', async () => expect(differences(await base(), await base())).toEqual([]))
  test('the program changed', async () => {
    const before = await base()
    await writeFile(join(folder, 'agent.mjs'), 'process.exit(7)')
    expect(differences(before, await base())).toEqual(['agent.mjs, which “mine” runs, changed'])
  })
  test.each<[string, object, RegExp]>([
    ['the command', { run: 'node other.mjs' }, /command that starts/],
    ['the revision', { revision: 'v2' }, /now revision v2, and was v1/],
    ['the assertions', { assertions: { required_share: 0.5 } }, /assertions changed/],
    ['the number of runs', { repetitions: 3 }, /asks for other runs/],
    ['the backend', { backend: 'unique_slot' }, /asks for other runs/],
    ['the failures', { scenarios: ['slow_save'] }, /asks for other runs/],
    ['the timeout', { timeout_seconds: 3 }, /asks for other runs/],
  ])('%s changed', async (_, change, message) => {
    expect(differences(await base(), await who(spec(change))).join()).toMatch(message)
    await go(spec(), worksFor(3))
    await expect(go(spec(change), works, resumed)).rejects.toThrow(message)
  })
  test('nobody said which version of the program it is. A command doesn’t show everything it uses', async () => {
    const unnamed = await who(spec({ revision: undefined }))
    expect(differences(unnamed, unnamed)).toEqual([expect.stringContaining('nobody has said which version')])
    expect(differences(await base(), unnamed)).toEqual([expect.stringContaining('nobody has said which version')])
    expect((await who(spec(), TARGET, 'abc123')).agents[0]!.revision).toBe('abc123') // --revision wins over the file
  })
  test('LostAck itself changed: another address, version, set of rules, or one that doesn’t say', async () => {
    const before = await base()
    expect(differences(before, await who(spec(), { ...TARGET, url: 'https://elsewhere.test' }))).toEqual([
      expect.stringContaining('testing against http://localhost:3100'),
    ])
    expect(differences(before, await who(spec(), { ...TARGET, version: '2' }))).toEqual([expect.stringContaining('was version 1, and is now 2')])
    expect(differences(before, await who(spec(), { ...TARGET, build: 'b2' }))).toEqual([expect.stringContaining('another build')])
    expect(differences(before, { ...before, platforms: { retell: 'http://stand-in.test' } })).toEqual([expect.stringContaining('another address for retell')])
    expect(differences(before, await who(spec(), { ...TARGET, verifier: 4 }))).toEqual([expect.stringContaining('judged by version 3')])
    const old = await who(spec(), { url: TARGET.url, version: null, verifier: null, build: null } as unknown as typeof TARGET)
    expect(differences(old, old)).toEqual([expect.stringContaining('doesn’t say which version')])
  })
  test('for a paid platform: its prompt, model or caller changed', async () => {
    const before = await who(hosted())
    expect(before.agents).toMatchObject([{ model: 'm1', prompt: { name: 'plain', digest: expect.any(String) }, conversation: { name: 'standard' } }])
    expect(differences(before, before)).toEqual([])
    const changed = (agent: Partial<Provenance['agents'][number]>): Provenance => ({ ...before, agents: [{ ...before.agents[0]!, ...agent }] })
    expect(differences(before, changed({ prompt: { name: 'plain', digest: 'edited' } }))).toEqual([expect.stringMatching(/^the prompt of/)])
    expect(differences(before, changed({ model: 'm2' }))).toEqual([expect.stringMatching(/^the model of/)])
    expect(differences(before, changed({ conversation: { name: 'standard', digest: 'edited' } }))).toEqual([expect.stringContaining('caller says')])
    expect(differences(before, changed({ label: 'other' }))).toEqual([expect.stringContaining('is new')])
  })
  test('installed packages, our own code or Node changed', async () => {
    const before = await base()
    await writeFile(join(folder, 'package-lock.json'), '{}')
    expect(differences(before, await base())).toEqual([expect.stringContaining('lock file')])
    expect(differences(before, { ...before, lostack: { ...before.lostack, code: 'x' } })).toEqual([expect.stringContaining('own command')])
    expect(differences(before, { ...before, node: '1.0.0' })).toEqual([expect.stringContaining('Node was')])
  })
  test('the command itself is never written down, because people put keys in those', async () => {
    await go(spec({ run: 'KEY=dont-store-me node agent.mjs' }), works)
    expect(await readFile(path, 'utf8')).not.toContain('dont-store-me')
  })
})

describe('two commands at once', { concurrent: false }, () => {
  test('starting twice makes two folders', () => expect(stamp()).not.toBe(stamp()))
  test('starting twice in one folder: one of them wins, and nothing is mixed', async () => {
    const results = await Promise.allSettled([go(spec(), works), go(spec(), works)])
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect((await readJournal(path))!.records).toHaveLength(4)
  })
  test('while one is adding to a folder, another is refused. When it has finished, or died, the folder is free', async () => {
    const release = await lock(folder)
    await expect(lock(folder)).rejects.toThrow(/Another command/)
    release()
    const again = await lock(folder)
    again()
    await writeFile(join(folder, 'running.lock'), JSON.stringify({ pid: 2 ** 22 + 1, host: hostname(), since: '' })) // no such process
    ;(await lock(folder))()
    await writeFile(join(folder, 'running.lock'), JSON.stringify({ pid: 1, host: 'another-computer', since: '' })) // can't be checked from here
    await expect(lock(folder)).rejects.toThrow(/another-computer/)
  })
})

test('the newest results are found by name, and ones from before there were folders last', { concurrent: false }, async () => {
  const root = join(folder, 'results')
  expect(await newest(root)).toBeNull()
  await mkdir(root)
  await writeFile(join(root, RESULTS), '')
  expect(await newest(root)).toBe(root)
  for (const name of ['2026-12-25T10-00-00-000Z-aaaaaa', '2026-12-26T09-00-00-000Z-bbbbbb', '2026-12-27T09-00-00-000Z-cccccc']) await mkdir(join(root, name))
  await writeFile(join(root, '2026-12-25T10-00-00-000Z-aaaaaa', RESULTS), '')
  await writeFile(join(root, '2026-12-26T09-00-00-000Z-bbbbbb', RESULTS), '')
  expect(await newest(root)).toBe(join(root, '2026-12-26T09-00-00-000Z-bbbbbb')) // the last one is empty
})
