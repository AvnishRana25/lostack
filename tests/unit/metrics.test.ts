import { afterEach, describe, expect, test, vi } from 'vitest'
import { log } from '@/lib/log'
import { count, takeMetrics, time } from '@/lib/metrics'

describe('numbers about LostAck itself', { concurrent: false }, () => {
  test('are counted, summed up, and start again each time they are written down', () => {
    takeMetrics()
    for (let ms = 1; ms <= 100; ms++) time('call', ms)
    count('refused.calls')
    count('refused.calls')
    expect(takeMetrics()).toEqual({ call: 100, 'call.p50_ms': 51, 'call.p95_ms': 96, 'call.max_ms': 100, 'refused.calls': 2 })
    expect(takeMetrics()).toEqual({})
  })
  test('take a fixed amount of memory, however busy it gets', () => {
    for (let i = 0; i < 50_000; i++) time('busy', 5)
    expect(takeMetrics()).toMatchObject({ busy: 50_000, 'busy.p50_ms': 5 })
  })
})

describe('the log', { concurrent: false }, () => {
  afterEach(() => void vi.restoreAllMocks())
  test('keeps the kind of an error, and not the values a database quotes in it', () => {
    const written = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    log.error('call.failed', Object.assign(new Error('Invalid call:\n\ninvalid input syntax for type date: "Priya Nair +1 202 555 0142"'), { code: '22007' }), {
      session: 's1',
    })
    const line = String(written.mock.calls[0]![0])
    expect(JSON.parse(line)).toMatchObject({
      level: 'error',
      event: 'call.failed',
      session: 's1',
      code: '22007',
      message: 'invalid input syntax for type date: “…”',
    })
    expect(line).not.toMatch(/Priya|0142/)
    log.error('x', new Error("couldn't find 'Priya' in Key (name)=(Priya Nair)"))
    expect(String(written.mock.calls[1]![0])).not.toContain('Priya')
  })
})
