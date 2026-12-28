import { createServer, request, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, expect, test } from 'vitest'

/** Why LostAck doesn't offer dropped connections: behind any reverse proxy they arrive as an ordinary HTTP error. */
let origin: Server
let proxy: Server
const port = (server: Server) => (server.address() as AddressInfo).port
const listen = (server: Server) => new Promise<void>((resolve) => server.listen(0, resolve))

beforeAll(async () => {
  origin = createServer((req) => void req.socket.resetAndDestroy())
  await listen(origin)
  proxy = createServer((req, res) => {
    const upstream = request({ port: port(origin), path: req.url, method: req.method }, (r) => r.pipe(res))
    upstream.on('error', () => res.writeHead(502).end())
    req.pipe(upstream)
  })
  await listen(proxy)
})
afterAll(() => [origin, proxy].forEach((server) => server.close()))

const call = (to: Server) =>
  fetch(`http://localhost:${port(to)}`, { method: 'POST' }).then(
    (r) => `HTTP ${r.status}`,
    (e: Error) => String((e.cause as { code?: string }).code),
  )

test('a dropped connection is only visible with nothing in between', async () => {
  expect(await call(origin)).toBe('ECONNRESET')
  expect(await call(proxy)).toBe('HTTP 502')
})
