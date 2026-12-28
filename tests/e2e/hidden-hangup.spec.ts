import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, test } from '@playwright/test'
import { runSample, SAMPLES } from '@/lib/agents'
import { SAMPLE_TIMEOUT_MS } from '@/lib/scenarios'
import type { SessionView } from '@/lib/store'
import type { Contract, Scenario } from '@/lib/types'

/** Live platforms reach us through proxies, and some never pass on that the caller hung up. This one never does. */
test('both agents get the same results through a proxy that hides hang-ups', async ({ baseURL }, { project }) => {
  test.skip(project.name !== 'desktop', 'No screen involved')
  const proxy = createServer((req, res) => {
    const chunks: Buffer[] = []
    req
      .on('data', (chunk: Buffer) => chunks.push(chunk))
      .on('end', () => {
        fetch(baseURL! + req.url, { method: req.method, body: Buffer.concat(chunks) })
          .then(async (r) => res.writeHead(r.status, { 'content-type': 'application/json' }).end(await r.text()))
          .catch(() => res.destroy())
      })
  })
  await new Promise<void>((resolve) => proxy.listen(0, resolve))
  const through = `http://localhost:${(proxy.address() as AddressInfo).port}`
  const api = async <T>(path: string, body?: object) => {
    const response = await fetch(baseURL! + path, body && { method: 'POST', body: JSON.stringify(body) })
    if (!response.ok) throw new Error(`${path} answered ${response.status}`)
    return (await response.json()) as T
  }

  const run = async (scenario: Scenario, contract: Contract) =>
    Promise.all(
      SAMPLES.map(async (sample) => {
        const { token, key, intent } = await api<{ token: string; key: string; intent: SessionView['intent'] }>('/api/sessions', {
          scenario,
          contract,
          origin: `sample_${sample}`,
        })
        const { said, words } = await runSample(sample, { base: through, token, intent, timeoutMs: SAMPLE_TIMEOUT_MS })
        await api(`/api/sessions/${key}`, { finish: said, words })
        let view = await api<SessionView>(`/api/sessions/${key}`)
        while (view.verdict.overall === 'settling') view = await api<SessionView>(`/api/sessions/${key}`)
        expect(view.attempts.find((a) => a.faulted)).toMatchObject({ abandonedAt: null, movedOnAt: expect.any(String) })
        return view.verdict.overall
      }),
    )
  // This runs first, on a server that hasn't opened its database connections. Slow first requests would change the timings below.
  await Promise.all(Array.from({ length: 10 }, () => api('/api/sessions', { scenario: 'none', contract: 'no_protection', origin: 'sample_hasty' })))
  try {
    expect(
      await Promise.all([
        run('saved_no_reply', 'no_protection'),
        run('unsaved_no_reply', 'request_key'),
        run('slow_save', 'checks_first'),
        run('slow_save', 'unique_slot'),
      ]),
    ).toEqual([
      ['fail', 'pass'],
      ['fail', 'pass'],
      ['fail', 'fail'],
      ['fail', 'pass'],
    ])
  } finally {
    proxy.closeAllConnections()
    proxy.close()
  }
})
