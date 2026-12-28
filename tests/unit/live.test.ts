import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { describe, expect, test } from 'vitest'
import { runLive, type LiveError } from '@/lib/live'
import type { SessionView } from '@/lib/store'
import { ASK, INTENT } from '../helpers'

/** The demo's side of a run, against a small server that misbehaves on request. The times are short, so that every limit can be reached. */
type Seen = { starts: number; looks: number; finishes: number; deleted: number; bodies: string[] }
type Answer = [status: number, body?: unknown] | 'hang' | 'cut'
type Script = { start?: (n: number) => Answer; look?: (n: number, seen: Seen) => Answer; finish?: (n: number) => Answer; tool?: () => Answer }

const view = (final: boolean) =>
  ({
    finalisedAt: final ? '2026-12-27T00:00:00Z' : null,
    finishedAt: final ? '2026-12-27T00:00:00Z' : null,
    verdict: { overall: final ? 'pass' : 'settling' },
    attempts: [],
  }) as unknown as SessionView
async function site(script: Script = {}) {
  const seen: Seen = { starts: 0, looks: 0, finishes: 0, deleted: 0, bodies: [] }
  const send = (response: ServerResponse, answer: Answer) => {
    if (answer === 'hang') return
    if (answer === 'cut') return void response.destroy()
    response.writeHead(answer[0], { 'content-type': 'application/json' }).end(answer[1] === undefined ? '' : JSON.stringify(answer[1]))
  }
  const server = createServer(async (request: IncomingMessage, response) => {
    let body = ''
    for await (const chunk of request) body += String(chunk)
    if (request.url === '/api/sessions') {
      seen.starts++
      return send(response, script.start?.(seen.starts) ?? [201, { token: 't', key: 'k', intent: INTENT }])
    }
    if (request.url?.startsWith('/api/tools/'))
      return send(response, script.tool?.() ?? [200, { ok: true, booking: { id: 'bk_1', status: 'active', ...ASK }, free: [], bookings: [] }])
    if (request.method === 'DELETE') {
      seen.deleted++
      return send(response, [204])
    }
    if (request.method === 'POST') {
      seen.finishes++
      seen.bodies.push(body)
      return send(response, script.finish?.(seen.finishes) ?? [200, { slug: 's' }])
    }
    seen.looks++
    return send(response, script.look?.(seen.looks, seen) ?? [200, view(seen.finishes > 0)])
  })
  await new Promise<void>((resolve) => server.listen(0, resolve))
  return {
    base: `http://localhost:${(server.address() as AddressInfo).port}`,
    seen,
    close: () => {
      server.closeAllConnections()
      server.close()
    },
  }
}
const FAST = { answerMs: 300, outageMs: 250, runMs: 2_500, pollMs: 15, waitMs: 20 }

async function go(script: Script, { signal = new AbortController().signal, limits = FAST }: { signal?: AbortSignal; limits?: typeof FAST } = {}) {
  const { base, seen, close } = await site(script)
  const views: SessionView[] = []
  const from = performance.now()
  try {
    const result = await runLive(
      'careful',
      { scenario: 'none', contract: 'no_protection' },
      { base, signal, onChange: (next) => views.push(next), limits },
    ).then(
      (final) => ({ final, error: null }),
      (error: LiveError) => ({ final: null, error }),
    )
    const ended = performance.now()
    const ms = ended - from
    await new Promise((resolve) => setTimeout(resolve, 60)) // anything left running would show itself now
    const looks = seen.looks
    await new Promise((resolve) => setTimeout(resolve, 60))
    expect(seen.looks).toBe(looks) // whatever happened, nobody is still asking
    return { ...result, views, seen, ms, ended }
  } finally {
    close()
  }
}

test('a run that goes well ends with the final report, and shows each step on the way', async () => {
  // Real limits here, or a slow machine would start twice.
  const { final, views, seen } = await go(
    { look: (n, { finishes }) => [200, view(finishes > 0 && n > 4)] },
    { limits: { ...FAST, answerMs: 5_000, runMs: 10_000 } },
  )
  expect(final?.finalisedAt).toBeTruthy()
  expect(views.length).toBeGreaterThan(1)
  expect(seen).toMatchObject({ starts: 1, finishes: 1, deleted: 0 })
})

describe('starting', () => {
  test.each<[string, Answer, string]>([
    ['too many runs', [429, { error: 'x' }], 'busy'],
    ['a server that refuses', [400, {}], 'unavailable'],
    ['no answer at all', 'hang', 'unavailable'],
    ['a dropped connection', 'cut', 'offline'],
  ])('%s', async (_, answer, kind) => {
    const { error, seen, ms } = await go({ start: () => answer })
    expect(error).toMatchObject({ kind })
    expect(error!.message).toMatch(/try again|again/i)
    expect([seen.looks, seen.finishes]).toEqual([0, 0])
    expect(ms).toBeLessThan(2_400) // less than runMs, so it's the limit for one answer that ended it
  })
  test('a short outage is waited out', async () => {
    const { final, seen } = await go({ start: (n) => (n === 1 ? [503, {}] : [201, { token: 't', key: 'k', intent: INTENT }]) })
    expect(final).not.toBeNull()
    expect(seen.starts).toBe(2)
  })
})

describe('finishing', () => {
  test('an answer that isn’t accepted is a failed run, and never shown as a result', async () => {
    const { error, final } = await go({ finish: () => [409, { error: 'This test is already finished.' }], look: () => [200, view(true)] })
    expect([final, error?.kind]).toEqual([null, 'unavailable'])
  })
  test('a failure in between is tried again, with the same answer', async () => {
    const { final, seen } = await go({ finish: (n) => (n < 3 ? [503, {}] : [200, {}]), look: (_, { finishes }) => [200, view(finishes >= 3)] })
    expect(final).not.toBeNull()
    expect(new Set(seen.bodies).size).toBe(1)
  })
})

describe('watching', () => {
  test('many failed looks in a row don’t matter either, as long as it isn’t for long', async () => {
    const { final } = await go(
      { look: (n, { finishes }) => (n > 2 && n < 9 ? [503, {}] : [200, view(finishes > 0)]) },
      { limits: { ...FAST, outageMs: 1_500 } },
    )
    expect(final).not.toBeNull()
  })
  test('a few failed looks don’t matter', async () => {
    const { final } = await go({ look: (n, { finishes }) => (n % 3 === 0 ? [503, {}] : [200, view(finishes > 0)]) })
    expect(final).not.toBeNull()
  })
  test.each<[string, Answer, string]>([
    ['the server stays down', [503, {}], 'unavailable'],
    ['the connection stays down', 'cut', 'offline'],
    ['the test was deleted or has expired', [404, {}], 'gone'],
  ])('%s: the run ends, and what it made is deleted', async (_, answer, kind) => {
    const { error, seen, ms } = await go({ look: () => answer })
    expect(error).toMatchObject({ kind })
    expect(seen.deleted).toBe(1)
    expect(ms).toBeLessThan(2_400)
  })
  test('a run that never settles is given up at a fixed time', async () => {
    const { error, ms, views } = await go({ look: () => [200, view(false)] }, { limits: { ...FAST, runMs: 500 } })
    expect(error).toMatchObject({ kind: 'stuck' })
    expect(ms).toBeGreaterThan(450)
    expect(ms).toBeLessThan(1_200)
    expect(views.every((v) => !v.finalisedAt)).toBe(true)
  })
  test('a server that stops answering can’t make it hang', async () => {
    const { error, ms } = await go({ look: () => 'hang' })
    expect(error).toMatchObject({ kind: 'unavailable' })
    expect(ms).toBeLessThan(2_600)
  })
})

test('leaving the page ends everything at once: requests, waiting and the agent itself', async () => {
  const controller = new AbortController()
  let left = 0
  // Only once the agent is waiting for an answer. Before the test has started there would be nothing to delete.
  const tool = (): Answer => {
    left ||= performance.now()
    controller.abort()
    return 'hang'
  }
  const { final, error, seen, ended } = await go({ tool }, { signal: controller.signal })
  expect(final).toBeNull()
  expect(error).toMatchObject({ name: 'AbortError' })
  expect(ended - left).toBeLessThan(1_000) // the agent alone would have waited for 1.5 s
  expect([seen.finishes, seen.deleted]).toEqual([0, 1])
})
