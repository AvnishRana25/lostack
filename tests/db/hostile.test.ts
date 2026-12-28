import { readText } from '@/lib/body'
import { afterAll, describe, expect, test, vi } from 'vitest'
import { chooseSetup, setChecking, setSecret, shareReport } from '@/app/actions'
import { GET } from '@/app/api/sessions/[key]/route'
import { GET as download } from '@/app/r/[slug]/download/route'
import { SLOW_CONNECTIONS, slowDb } from '@/lib/db'
import { addWords, checkConnection, deleteTest, finish, requireSecret, setSharing, viewByKey, viewReport } from '@/lib/store'
import type { Sharing } from '@/lib/types'
import { ASK, cleanUp, finish as finishByToken, rowsSaved, send, session, view } from '../helpers'

/** Next.js only knows a visitor's headers while it answers one. */
vi.mock('next/headers', () => ({ headers: async () => new Headers() }))

vi.mock('next/cache', () => ({ refresh: () => undefined }))
afterAll(cleanUp)

/** What a stranger can send, whatever the types say. A server action accepts any JSON, and React turns "$undefined" into undefined. */
const asKey = (value: unknown) => value as string

describe('an owner’s key is a piece of text, and nothing else', () => {
  const filters = (key: string) => [undefined, null, {}, '', 0, { startsWith: key.slice(0, 12) }, { in: [key] }, { not: '' }, { equals: key }, [key]].map(asKey)

  test('a database filter in its place matches nothing', async () => {
    const { key, token } = await session()
    for (const filter of filters(key)) {
      await expect(deleteTest(filter)).rejects.toThrow(/doesn’t exist/)
      await expect(setSharing(filter, 'full')).rejects.toThrow(/doesn’t exist/)
      await expect(checkConnection(filter, true)).rejects.toThrow(/doesn’t exist/)
      await expect(requireSecret(filter, true)).rejects.toThrow(/doesn’t exist/)
      await expect(addWords(filter, 'x')).rejects.toThrow(/doesn’t exist/)
      await expect(finish(filter, 'booked', 'person')).rejects.toThrow(/doesn’t exist/)
      expect(await viewByKey(filter)).toBeNull()
    }
    expect(await view(token)).toMatchObject({ sharing: 'redacted', probing: false, secretHeader: false, finishedAt: null, said: { label: null, words: null } })
  })
  test('nor through the server actions, which answer the same for a right guess and a wrong one', async () => {
    const { key, token } = await session()
    const right = asKey({ startsWith: key.slice(0, 3) })
    const wrong = asKey({ startsWith: 'zzzzzz' })
    const setup = { scenario: 'slow_save', delivery: 'timeout', contract: 'no_protection' } as const
    for (const act of [(k: string) => chooseSetup(k, setup), (k: string) => setChecking(k, true), (k: string) => setSecret(k, true)]) {
      expect(await act(right)).toEqual(await act(wrong))
      expect((await act(right)).error).toMatch(/doesn’t exist/)
    }
    await shareReport(right, 'full' as Sharing).catch(() => undefined)
    expect(await view(token)).toMatchObject({ sharing: 'redacted', setup: { scenario: 'none' } })
  })
})

describe('text nobody can store', () => {
  test.each([
    ['a NUL', 'Priya\u0000Nair'],
    ['half a character', 'Priya\ud800'],
    ['a control character', 'Priya\u0007'],
  ])('%s is refused and recorded, not lost', async (_, name) => {
    const { token } = await session()
    expect((await send(token, 'book', { ...ASK, name })).status).toBe(422)
    expect((await view(token)).attempts).toMatchObject([{ outcome: 'bad_request' }])
  })
  test('in an ID it’s dropped, and in the agent’s words it’s removed', async () => {
    const { token } = await session()
    await send(token, 'book', {
      message: { type: 'tool-calls', call: { id: 'c\u0000' }, toolCallList: [{ id: 'bad\ud800id', function: { name: 'book', arguments: ASK } }] },
    })
    await finishByToken(token, 'booked', 'person', 'You’re\u0000 booked.')
    expect(await view(token)).toMatchObject({ attempts: [{ toolCallId: null, conversationId: null, outcome: 'saved' }], said: { words: 'You’re booked.' } })
  })
})

describe('what an agent sends can’t do anything in a report', () => {
  const NASTY = 'Eve ![x](https://evil.example/x.png) <img src=x> [click](https://evil.example) | `rm`'
  test('Markdown in a name is shown, not followed, in a file that is shared in full', async () => {
    const { token, key } = await session()
    await send(token, 'book', { ...ASK, name: NASTY })
    await finishByToken(token, 'booked', 'person')
    await setSharing(key, 'full')
    const { slug } = (await viewByKey(key))!
    const text = await (await download(new Request(`http://test.local/r/${slug}/download`), { params: Promise.resolve({ slug }) })).text()
    expect(text).toContain('evil.example')
    expect(text).not.toMatch(/(?<!\\)!(?<!\\)\[|(?<!\\)\[click|(?<!\\)<img/)
    for (const line of text.split('\n').filter((l) => l.startsWith('| 1 |'))) expect(line.split(/(?<!\\)\|/)).toHaveLength(8) // the table still has six columns
  })
  test('a customer’s own function names don’t get into a shared report', async () => {
    const { token, slug } = await session()
    const fn = (id: string, name: string) => ({ id, function: { name, arguments: ASK } })
    await send(token, 'book', { message: { type: 'tool-calls', toolCallList: [fn('a', 'lookup_for_Priya_Raman'), fn('b', 'book')] } })
    await finishByToken(token, 'booked', 'person')
    expect(JSON.stringify(await view(token))).toContain('Priya_Raman') // its owner needs to see what was wrong
    expect(JSON.stringify(await viewReport(slug))).not.toContain('Priya_Raman')
  })
})

test('stalled uploads are cut off, and only so many are read at once', { concurrent: false }, async () => {
  const stalled = () =>
    readText(new Request('http://test.local', { method: 'POST', body: new ReadableStream({ start() {} }), duplex: 'half' } as RequestInit), 1_000, 300)
  const results = await Promise.all(Array.from({ length: 210 }, stalled))
  expect(results.filter((r) => 'problem' in r && r.problem === 'busy')).toHaveLength(10)
  expect(results.filter((r) => 'problem' in r && r.problem === 'too_slow')).toHaveLength(200)
  expect(await readText(new Request('http://test.local', { method: 'POST', body: 'x' }), 1_000)).toEqual({ text: 'x' })
})

describe('one person can’t use up what everybody needs', { concurrent: false }, () => {
  test('with every slow save taken, other tests still book', async () => {
    let busy = 0
    const hogs = Array.from({ length: SLOW_CONNECTIONS }, () =>
      slowDb().$transaction(
        async (tx) => {
          busy++
          await tx.$queryRaw`SELECT 1 FROM pg_sleep(1.5)`
        },
        { timeout: 10_000, maxWait: 10_000 },
      ),
    )
    await vi.waitFor(() => expect(busy).toBe(SLOW_CONNECTIONS), { timeout: 5_000 })
    const { token } = await session({ contract: 'unique_slot' })
    const from = Date.now()
    expect((await send(token, 'book', ASK)).status).toBe(200)
    expect(Date.now() - from).toBeLessThan(500)
    expect(await rowsSaved(token)).toBe(1)
    await Promise.all(hogs)
  })
  test('a made-up key is turned away without asking the database', async () => {
    for (const key of ['nope', 'x'.repeat(500), 'has spaces in it and is long enough', '../../etc/passwd-and-some-more-text']) {
      expect((await GET(new Request('http://test.local'), { params: Promise.resolve({ key }) })).status).toBe(404)
    }
  })
})
