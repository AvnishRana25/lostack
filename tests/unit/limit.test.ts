import { afterEach, describe, expect, test, vi } from 'vitest'
import { enter, limiter } from '@/lib/limit'

const from = (headers: Record<string, string>) => new Headers(headers)
/** The header is read once, when the server starts. */
const withHeader = async (name: string) => {
  vi.stubEnv('CLIENT_IP_HEADER', name)
  vi.resetModules()
  return import('@/lib/limit')
}
afterEach(() => void vi.unstubAllEnvs())

describe('a limit', () => {
  test('counts each caller separately and starts again when the time is up', () => {
    const allow = limiter(2, 1000)
    expect([1, 2, 3].map(() => allow('a', 0))).toEqual([true, true, false])
    expect(allow('b', 0)).toBe(true)
    expect(allow('a', 1001)).toBe(true)
  })
  test('one person sending thousands of made-up names can’t lock everybody else out', () => {
    const allow = limiter(2, 1000)
    for (let i = 0; i < 10_001; i++) allow(`made up ${i}`, 0)
    expect(allow('someone new', 0)).toBe(true)
  })
})

describe('who is calling', { concurrent: false }, () => {
  test('a visitor can’t pick their own address', async () => {
    const { callerOf } = await withHeader('x-real-ip')
    expect(callerOf(from({ 'x-real-ip': '203.0.113.7', 'x-forwarded-for': '1.1.1.1' }))).toBe('203.0.113.7')
  })
  test('with no header set, headers are not believed and everyone shares one allowance', async () => {
    const { callerOf } = await withHeader('')
    expect(callerOf(from({ 'x-real-ip': '1.1.1.1', 'x-forwarded-for': '1.1.1.1' }))).toBe('everyone')
  })
  test('one home connection counts as one caller, however many IPv6 addresses it has', async () => {
    const { callerOf } = await withHeader('x-real-ip')
    const caller = (address: string) => callerOf(from({ 'x-real-ip': address }))
    expect(caller('2001:db8:1:2:aaaa::1')).toBe(caller('2001:0db8:0001:0002:ffff:1:2:3'))
    expect(caller('2001:db8::1')).toBe(caller('2001:db8:0:0:9::'))
    expect(caller('2001:db8:1:2::1')).not.toBe(caller('2001:db8:1:3::1'))
    expect(caller('::ffff:203.0.113.7')).toBe('203.0.113.7')
  })
  test('starting tests is limited by the minute, whichever way they are started', async () => {
    const { mayStart } = await withHeader('x-real-ip')
    const tries = Array.from({ length: 41 }, () => mayStart(from({ 'x-real-ip': '203.0.113.7' })))
    expect(tries.filter(Boolean)).toHaveLength(40)
    expect(mayStart(from({ 'x-real-ip': '203.0.113.8' }))).toBe(true)
  })
})

describe('the built app loads this file more than once', { concurrent: false }, () => {
  test('and still counts each caller only once, whether they use the API, a form or a page', async () => {
    const [api, form] = [await withHeader('x-real-ip'), await withHeader('x-real-ip')]
    expect(api.mayStart).not.toBe(form.mayStart)
    const visitor = from({ 'x-real-ip': '203.0.113.99' })
    const tries = Array.from({ length: 60 }, (_, i) => (i % 2 ? api : form).mayStart(visitor))
    expect(tries.filter(Boolean)).toHaveLength(40)
    const leave = api.enter('shared', 6)!
    expect(form.enter('shared', 1)).toBeNull()
    leave()
  })
})

describe('what somebody could use up', { concurrent: false }, () => {
  test('guessing addresses of tests stops at a limit, and real tests from the same place go on', async () => {
    const { isRealTest, looksLikeToken, mayAsk } = await withHeader('x-real-ip')
    const headers = from({ 'x-real-ip': '203.0.113.60' })
    const guess = (i: number) => `guess-${String(i).padStart(4, '0')}-${'x'.repeat(20)}`
    isRealTest('a-real-test-address-of-32-letters')
    expect(Array.from({ length: 100 }, (_, i) => mayAsk(guess(i), headers)).filter(Boolean)).toHaveLength(60)
    expect(mayAsk('a-real-test-address-of-32-letters', headers)).toBe(true)
    expect(looksLikeToken('../../etc')).toBe(false)
  })
  test('a whole IPv6 range has a daily limit, and nothing starts while the disk is nearly full', async () => {
    const { mayStart, storage } = await withHeader('x-real-ip')
    const started = Array.from({ length: 500 }, (_, i) => mayStart(from({ 'x-real-ip': `2001:db8:77:${(i % 250).toString(16)}::1` }))).filter(Boolean).length
    expect(started).toBe(400)
    storage.isFull = true
    expect(mayStart(from({ 'x-real-ip': '203.0.113.62' }))).toBe(false)
    storage.isFull = false
    expect(mayStart(from({ 'x-real-ip': '203.0.113.62' }))).toBe(true)
  })
})

test('one test can’t hold more than six calls open at once', () => {
  const leave = enter('t', 5)!
  expect(enter('t', 2)).toBeNull()
  expect(enter('another test', 2)).not.toBeNull()
  leave()
  expect(enter('t', 6)).not.toBeNull()
})
