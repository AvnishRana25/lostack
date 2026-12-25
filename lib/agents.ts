import type { Intent, Reply, Said, Tool } from './types'

/** Two ordinary ways to write a booking agent. Both are scripted, make real HTTP requests, and don't know the scenario. */
export const SAMPLES = ['hasty', 'careful'] as const
export type Sample = (typeof SAMPLES)[number]

export type SampleOptions = { base: string; token: string; intent: Intent; timeoutMs: number }
export type SampleResult = { said: Said; words: string }

/** `null` means the agent got nothing it can use: it timed out, or something in between returned an error page. */
type Answer = Reply | null

function client({ base, token, timeoutMs }: SampleOptions) {
  /** Optional. It lets the report say that an answer arrived, and not only that it was sent. If this fails, nothing else changes. */
  const confirm = (request: string | null) => request && fetch(`${base}/api/tools/${token}/received`, { method: 'POST', body: JSON.stringify({ requests: request.split(',') }), signal: AbortSignal.timeout(timeoutMs) }).catch(() => null)
  return async (tool: Tool, args: Record<string, string>): Promise<Answer> => {
    try {
      const response = await fetch(`${base}/api/tools/${token}/${tool}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(args),
        signal: AbortSignal.timeout(timeoutMs),
      })
      const body: unknown = await response.json()
      await confirm(response.headers.get('x-lostack-request'))
      return typeof body === 'object' && body !== null && 'ok' in body ? (body as Reply) : null
    } catch {
      return null
    }
  }
}

const booked = ({ time }: Intent): SampleResult => ({ said: 'booked', words: `You’re booked for ${time}. See you then!` })
const gone = ({ time }: Intent): SampleResult => ({ said: 'not_booked', words: `Sorry, ${time} has just gone.` })
const unsure: SampleResult = { said: 'checking', words: 'I can’t confirm that yet. Someone will call you back shortly.' }

/** Retries when it hears nothing. Most first versions look like this. */
export async function hasty(options: SampleOptions): Promise<SampleResult> {
  const { intent } = options
  const call = client(options)
  const request = { date: intent.date, time: intent.time, name: intent.name, phone: intent.phone }
  await call('check_slots', { date: intent.date })
  const reply = (await call('book', request)) ?? (await call('book', request))
  if (!reply) return unsure
  return reply.ok ? booked(intent) : gone(intent)
}

/** Treats silence as "I don't know". It looks before it retries, and gives every retry the same request ID. */
export async function careful(options: SampleOptions): Promise<SampleResult> {
  const { intent } = options
  const call = client(options)
  const request = { date: intent.date, time: intent.time, name: intent.name, phone: intent.phone, request_id: crypto.randomUUID() }
  /** `null` means the lookup went unanswered too, which is not the same as "no". */
  const isSaved = async (): Promise<boolean | null> => {
    const reply = await call('find_booking', { name: intent.name, phone: intent.phone })
    return reply?.ok && Array.isArray(reply.bookings) ? reply.bookings.length > 0 : null
  }

  await call('check_slots', { date: intent.date })
  let unanswered = false
  for (let tries = 0; tries < 3; tries++) {
    const reply = await call('book', request)
    if (reply?.ok) return booked(intent)
    if (reply && !unanswered) return gone(intent)
    // From here a refusal may be about our own earlier request, so check before believing it.
    unanswered = true
    const saved = (await isSaved()) ?? (await isSaved())
    if (saved === null) return unsure
    if (saved) return booked(intent)
    if (reply) return gone(intent)
  }
  return unsure
}

/** Sends the same request again, with the same request ID, until it hears something. Only safe where the backend honours those. Used for the opening scene. */
export async function repeater(options: SampleOptions): Promise<SampleResult> {
  const { intent } = options
  const call = client(options)
  const request = { date: intent.date, time: intent.time, name: intent.name, phone: intent.phone, request_id: crypto.randomUUID() }
  await call('check_slots', { date: intent.date })
  const reply = (await call('book', request)) ?? (await call('book', request))
  if (!reply) return unsure
  return reply.ok ? booked(intent) : gone(intent)
}

export const runSample = (sample: Sample, options: SampleOptions) => (sample === 'hasty' ? hasty : careful)(options)
