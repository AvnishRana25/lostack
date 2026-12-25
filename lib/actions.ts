import { z } from 'zod'
import type { Intent, Tool } from './types'

export const OPEN_TIMES = ['09:00', '10:00', '11:30', '14:00', '15:30', '16:30'] as const

const text = z.string().trim().min(1).max(120)
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'date must look like 2027-01-14')
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'time must be 24-hour, like 10:00')

/** Unknown arguments are dropped here, so nothing extra is ever stored. */
const ARGS = {
  check_slots: z.object({ date }),
  book: z.object({ date, time, name: text, phone: text.optional(), request_id: text.optional() }),
  find_booking: z
    .object({ name: text.optional(), phone: text.optional() })
    .refine((a) => a.name || a.phone, 'send a name or a phone number'),
  cancel_booking: z.object({ booking_id: text }),
} satisfies Record<Tool, z.ZodType>

export type Args = Record<string, string>
export type Parsed = { ok: true; args: Args } | { ok: false; message: string }

export function parseArgs(tool: Tool, input: unknown, intent: Pick<Intent, 'phone'>): Parsed {
  const result = ARGS[tool].safeParse(input)
  if (!result.success) return { ok: false, message: result.error.issues.map((i) => i.message).join('; ') }
  const args = result.data as Args
  return { ok: true, args: args.phone ? { ...args, phone: maskPhone(args.phone, intent.phone) } : args }
}

export const digits = (value: string) => value.replace(/\D/g, '')

/** Our made-up number is stored in full. Any other could be a real person's, so only its last two digits are kept. */
export function maskPhone(phone: string, madeUp: string): string {
  const [given, expected] = [digits(phone), digits(madeUp)]
  if (given && (given === expected || expected.endsWith(given))) return madeUp
  return `${'•'.repeat(Math.max(0, given.length - 2))}${given.slice(-2)}`
}
