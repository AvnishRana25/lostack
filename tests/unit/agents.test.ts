import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, test } from 'vitest'
import { runSample } from '@/lib/agents'
import { INTENT } from '../helpers'

/** A calendar that goes quiet for the actions named, and lists what it was asked to do. */
async function quietCalendar(quiet: string[], use: (base: string) => Promise<unknown>) {
  const asked: string[] = []
  const server = createServer((req, res) => {
    const action = req.url!.split('/').pop()!
    asked.push(action)
    if (!quiet.includes(action)) res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: true, bookings: [], free: [] }))
  })
  await new Promise<void>((resolve) => server.listen(0, resolve))
  const result = await use(`http://localhost:${(server.address() as AddressInfo).port}`)
  server.closeAllConnections()
  server.close()
  return { asked, result }
}
const options = (base: string) => ({ base, token: 't', intent: INTENT, timeoutMs: 500 })

test('when the lookup goes quiet too, the careful agent doesn’t take that as “not saved”', async () => {
  const { asked, result } = await quietCalendar(['book', 'find_booking'], (base) => runSample('careful', options(base)))
  expect(asked.filter((a) => a === 'book')).toHaveLength(1)
  expect(result).toMatchObject({ said: 'checking' })
})
test('when only booking is quiet, the careful agent looks between tries and never claims success', async () => {
  const { asked, result } = await quietCalendar(['book'], (base) => runSample('careful', options(base)))
  expect(asked).toEqual(['check_slots', 'book', 'find_booking', 'book', 'find_booking', 'book', 'find_booking'])
  expect(result).toMatchObject({ said: 'checking' })
})
test('the hasty agent books twice without looking', async () => {
  const { asked, result } = await quietCalendar(['book'], (base) => runSample('hasty', options(base)))
  expect(asked).toEqual(['check_slots', 'book', 'book'])
  expect(result).toMatchObject({ said: 'checking' })
})

test('a slow receipt never holds up the next request, or a slow save would be over before the retry', async () => {
  const arrived: { action: string; at: number }[] = []
  const server = createServer((req, res) => {
    const action = req.url!.split('/').pop()!
    arrived.push({ action, at: performance.now() })
    const answer = () =>
      res
        .writeHead(200, { 'content-type': 'application/json', 'x-lostack-request': crypto.randomUUID() })
        .end(JSON.stringify({ ok: true, free: [], booking: {} }))
    if (action === 'received') setTimeout(answer, 400)
    else answer()
  })
  await new Promise<void>((resolve) => server.listen(0, resolve))
  await runSample('hasty', options(`http://localhost:${(server.address() as AddressInfo).port}`))
  server.close()
  const at = (action: string) => arrived.find((a) => a.action === action)!.at
  expect(at('book') - at('check_slots')).toBeLessThan(300)
  expect(arrived.filter((a) => a.action === 'received')).toHaveLength(2) // and both were still sent
})
