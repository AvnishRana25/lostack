import { z } from 'zod'
import { isPhone, storedPhone } from './phone'
import { isStorable } from './text'
import type { Outcome, Tool } from './types'

export const OPEN_TIMES = ['09:00', '10:00', '11:30', '14:00', '15:30', '16:30'] as const
const text = z.string().trim().min(1).max(120).refine(isStorable, 'text can’t contain control characters')
/** A model often fills an optional field with "" or null. That means "not given". */
const optional = (type: z.ZodType<string>) =>
  z.preprocess((value) => (value === null || (typeof value === 'string' && !value.trim()) ? undefined : value), type.optional())

/** Real calendar days only, leap years included. */
const date = z.iso.date('date must be a real day, like 2027-01-14')
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'time must be 24-hour, like 10:00')
const phone = optional(text.refine(isPhone, 'phone must be a whole number with 7 to 15 digits, like +1 202 555 0142'))

/** Unknown arguments are dropped here, so nothing extra is ever stored. */
const ARGS = {
  check_slots: z.object({ date }),
  book: z.object({ date, time, name: text, phone, request_id: optional(text) }),
  find_booking: z.object({ name: optional(text), phone }).refine((a) => a.name || a.phone, 'send a name or a phone number'),
  cancel_booking: z.object({ booking_id: text }),
} satisfies Record<Tool, z.ZodType>

export type Args = Record<string, string>
export type Parsed = { ok: true; args: Args } | { ok: false; args: Args; outcome: Extract<Outcome, 'bad_request' | 'not_offered'>; message: string }

/** `madeUp` is the caller's number in this test, and `salt` belongs to this test alone. See `storedPhone`. */
export function parseArgs(tool: Tool, input: unknown, madeUp: string, salt: string): Parsed {
  const result = ARGS[tool].safeParse(input)
  if (!result.success) return { ok: false, args: {}, outcome: 'bad_request', message: result.error.issues.map((i) => i.message).join('; ') }
  const given = Object.fromEntries(Object.entries(result.data).filter(([, value]) => value !== undefined)) as Args
  const args = given.phone ? { ...given, phone: storedPhone(given.phone, madeUp, salt) } : given
  if (tool === 'book' && !OPEN_TIMES.some((open) => open === args.time)) {
    return {
      ok: false,
      args,
      outcome: 'not_offered',
      message: `There is no ${args.time} appointment. Nothing was booked. The times are ${OPEN_TIMES.join(', ')}.`,
    }
  }
  return { ok: true, args }
}
