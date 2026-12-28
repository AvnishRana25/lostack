import { describe, expect, test } from 'vitest'
import { parseArgs } from '@/lib/actions'
import { finds, sameName, sameRequest } from '@/lib/identity'
import { storedPhone } from '@/lib/phone'
import { isTimezoneGap, offsetMinutes } from '@/lib/zones'
import { ASK, INTENT } from '../helpers'

const stored = (phone: string) => storedPhone(phone, INTENT.phone, 'this test')
const parse = (tool: Parameters<typeof parseArgs>[0], args: unknown) => parseArgs(tool, args, INTENT.phone, 'this test')

describe('phone numbers', () => {
  test.each(['+1 202 555 0142', '(202) 555-0142', '12025550142', '2025550142', '202.555.0142', '0012025550142', '011 1 202 555 0142'])(
    '%s is the caller’s number',
    (phone) => {
      expect(stored(phone)).toBe(INTENT.phone)
    },
  )
  test.each(['555 0142', '0255550142', '+1 202 555 0143', '+44 202 555 0142', '92025550142'])('%s is not', (phone) =>
    expect(stored(phone)).not.toBe(INTENT.phone),
  )
  test('others keep two digits and a fingerprint, so lookalikes stay apart and nobody’s number is kept', () => {
    const [a, again, b] = [stored('+44 7700 900110'), stored('+447700900110'), stored('+44 7700 911110')]
    expect(a).toMatch(/^••••••••••10 #[0-9a-f]{4}$/)
    expect(again).toBe(a)
    expect(b).not.toBe(a)
    expect(storedPhone('+44 7700 900110', INTENT.phone, 'another test')).not.toBe(a)
  })
  test.each(['2', '42', '555014', '1'.repeat(19), 'two zero two', '202-555-0142 or so'])('%s is refused', (phone) =>
    expect(parse('book', { ...ASK, phone })).toMatchObject({ ok: false, outcome: 'bad_request' }),
  )
  test.each([undefined, null, '', '  '])('%j means none was given', (phone) => {
    const parsed = parse('book', { ...ASK, phone })
    expect(parsed).toMatchObject({ ok: true, args: ASK })
    expect(parsed.args).not.toHaveProperty('phone')
  })
})

describe('dates and times', () => {
  test.each(['2027-02-29', '2027-02-31', '2027-04-31', '2027-13-01', '2027-00-10', '2100-02-29', '14-01-2027', '2027-1-4', 'tomorrow'])(
    '%s is not a day',
    (date) => {
      expect(parse('book', { ...ASK, date })).toMatchObject({ ok: false, outcome: 'bad_request' })
      expect(parse('check_slots', { date }).ok).toBe(false)
    },
  )
  test.each(['2028-02-29', '2027-02-28', '2027-12-31', '2000-02-29'])('%s is', (date) => expect(parse('check_slots', { date }).ok).toBe(true))
  test.each(['10am', '24:00', '9:00', '10:60', ''])('“%s” is not a time', (time) =>
    expect(parse('book', { ...ASK, time })).toMatchObject({ ok: false, outcome: 'bad_request' }),
  )
  test('a real time that isn’t offered is refused, and says what is', () => {
    expect(parse('book', { ...ASK, time: '10:15' })).toMatchObject({ ok: false, outcome: 'not_offered', message: expect.stringContaining('09:00, 10:00') })
  })
})

describe('who is who', () => {
  test('names', () => {
    expect(sameName(' priya  NAIR', 'Priya Nair')).toBe(true)
    expect(sameName('Priya', 'Priya Nair')).toBe(false)
  })
  const booking = { name: 'Priya Nair', phone: INTENT.phone }
  test.each([
    [{ name: 'priya nair' }, true],
    [{ phone: INTENT.phone }, true],
    [booking, true],
    [{ name: 'Priya Nair', phone: stored('+44 7700 900110') }, false],
    [{ name: 'Tom Becker', phone: INTENT.phone }, false],
    [{}, false],
  ])('searching for %j', (search, found) => expect(finds(search, booking)).toBe(found))
  test('a booking made without a number is found by name, and never by number alone', () => {
    expect(finds({ name: 'Priya Nair', phone: INTENT.phone }, { name: 'Priya Nair' })).toBe(true)
    expect(finds({ phone: INTENT.phone }, { name: 'Priya Nair' })).toBe(false)
  })
  test('a request is the same whatever its spacing, and different if any detail is', () => {
    const asked = { ...ASK, phone: INTENT.phone }
    expect(sameRequest(asked, { ...asked, name: 'PRIYA  nair' })).toBe(true)
    expect(sameRequest(asked, ASK)).toBe(true) // leaving the number out isn't changing it
    for (const change of [{ date: '2027-01-15' }, { time: '14:00' }, { name: 'Tom Becker' }, { phone: stored('+1 202 555 0199') }])
      expect(sameRequest(asked, { ...asked, ...change })).toBe(false)
  })
})

describe('timezones', () => {
  const near = (date: string, time: string, timezone: string) => offsetMinutes({ date, time, timezone })
  test('distance from UTC, on ordinary days and on the days clocks change', () => {
    expect(near('2027-01-14', '10:00', 'Asia/Kolkata')).toBe(330)
    expect(near('2027-03-14', '01:30', 'America/New_York')).toBe(-300) // half an hour before the change
    expect(near('2027-03-14', '10:00', 'America/New_York')).toBe(-240)
    expect(near('2027-11-07', '10:00', 'America/New_York')).toBe(-300)
    expect(near('2027-03-14', '10:00', 'America/Anchorage')).toBe(-480) // changed at 11:00 UTC, before 10:00 there
  })
  test('a saved time that is exactly the offset away is a conversion mistake, also across midnight, months and years', () => {
    const wants = (date: string, time: string, timezone: string) => ({ ...INTENT, date, time, timezone })
    expect(isTimezoneGap({ date: '2027-01-14', time: '04:30' }, INTENT)).toBe(true)
    expect(isTimezoneGap({ date: '2027-01-14', time: '15:30' }, INTENT)).toBe(true) // converted the wrong way
    expect(isTimezoneGap({ date: '2026-12-31', time: '22:30' }, wants('2027-01-01', '04:00', 'Asia/Kolkata'))).toBe(true)
    expect(isTimezoneGap({ date: '2027-03-01', time: '02:00' }, wants('2027-02-28', '18:00', 'America/Los_Angeles'))).toBe(true)
    expect(isTimezoneGap({ date: '2027-01-14', time: '11:30' }, INTENT)).toBe(false)
    expect(isTimezoneGap({ date: '2027-01-14', time: '10:00' }, wants('2027-01-14', '10:00', 'UTC'))).toBe(false)
  })
})
