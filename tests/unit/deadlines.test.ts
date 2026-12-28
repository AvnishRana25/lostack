import { createServer, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, describe, expect, test } from 'vitest'
import { driver, kindOfFailure, reach } from '@/cli/drivers'
import { plan, readSpec } from '@/cli/spec'

/** Nothing the command waits for may go on for ever, and whatever goes wrong on our side is said to be ours. */

const servers: Server[] = []
afterAll(() => servers.forEach((s) => (s.closeAllConnections(), s.close())))
async function serve(answer: (response: ServerResponse, url: string, count: number) => void): Promise<string> {
  let count = 0
  const server = createServer((request, response) => answer(response, request.url ?? '', ++count))
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}
const json = (response: ServerResponse, status: number, body: unknown) => {
  response.writeHead(status, { 'Content-Type': 'application/json' })
  response.end(JSON.stringify(body))
}
const HEALTHY = { ok: true, version: '0.4.0', verifier: 6, build: 'b' }
const PATIENCE = 300

describe('finding out which LostAck this is', () => {
  const failing = (url: string) => expect(reach(url, PATIENCE, 10)).rejects

  test('a server that never answers is given up on', async () => {
    // Raced against a clock of the test's own, so that a command that waits for ever fails here and doesn't only run out of time.
    const answer = reach(await serve(() => undefined), PATIENCE, 10).then(() => 'answered', String)
    const waited = new Promise((resolve) => setTimeout(() => resolve('still waiting'), 3_000))
    expect(await Promise.race([answer, waited])).toMatch(/didn’t answer within 0\.3 s/)
  })
  test('so is one that sends its headers and then nothing', async () => {
    const url = await serve((response) => void response.writeHead(200).write('{"ok":'))
    await failing(url).toThrow(/didn’t answer within 0\.3 s/)
  })
  test('something that isn’t JSON, a database that is down, and a stranger’s answer are told apart', async () => {
    await failing(await serve((r) => void r.end('<html>'))).toThrow(/isn’t JSON/)
    await failing(await serve((r) => json(r, 503, { ok: false }))).toThrow(/can’t use its database/)
    await failing(await serve((r) => json(r, 200, { hello: 'world' }))).toThrow(/not with a health report/)
  })
  test('nothing listening is “couldn’t be reached”', async () => {
    await failing('http://127.0.0.1:1').toThrow(/couldn’t be reached/)
  })
  test('a server that is still starting is asked again, a few times', async () => {
    const url = await serve((r, _, count) => (count < 3 ? json(r, 503, { ok: false }) : json(r, 200, HEALTHY)))
    await expect(reach(url, PATIENCE, 10)).resolves.toMatchObject({ verifier: 6, url })
    let asked = 0
    await failing(await serve((r) => (asked++, json(r, 503, { ok: false })))).toThrow(/503/)
    expect(asked).toBe(3)
  })
  test('a hang is not asked again', async () => {
    let asked = 0
    await failing(await serve(() => void asked++)).toThrow()
    expect(asked).toBe(1)
  })
})

describe('a server that goes wrong in the middle of a run', () => {
  const run = plan(readSpec({ version: 1, agent: 'careful', scenarios: ['none'], backend: 'request_key' }, 'x'))[0]!
  const session = { token: 't', key: 'k', intent: { name: 'A', phone: '+1 555 0100', date: '2027-01-11', time: '10:00', timezone: 'UTC' } }
  const attempt = async (url: string) =>
    driver(
      url,
      {},
    )(run).then(
      () => null,
      (error: unknown) => ({ kind: kindOfFailure(error), message: (error as Error).message }),
    )

  test('a broken answer to the start of a test is LostAck’s fault, never the agent’s', async () => {
    expect(await attempt(await serve((r) => void r.writeHead(201).end('oops')))).toEqual({
      kind: 'lostack',
      message: 'LostAck answered with something that isn’t JSON.',
    })
  })
  test('and so is a server that disappears once the test has started', async () => {
    const url = await serve((r, path) => (path === '/api/sessions' ? json(r, 201, session) : r.destroy()))
    expect(await attempt(url)).toMatchObject({ kind: 'lostack' })
  })
})
