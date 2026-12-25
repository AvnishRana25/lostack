import { z } from 'zod'
import { newIntent } from '@/lib/intent'
import { allow, callerOf } from '@/lib/limit'
import { createSession } from '@/lib/store'
import { CONTRACTS, DELIVERIES, ORIGINS, SCENARIOS } from '@/lib/types'

const Body = z.object({
  scenario: z.enum(SCENARIOS),
  delivery: z.enum(DELIVERIES).default('timeout'),
  contract: z.enum(CONTRACTS),
  origin: z.enum(ORIGINS),
})

/** Starts a session for a script or a sample agent. People start theirs from the page. */
export async function POST(request: Request) {
  if (!allow(`sessions:${callerOf(request.headers)}`, 40, 60_000)) return Response.json({ error: 'Too many runs. Wait a minute and try again.' }, { status: 429 })
  const parsed = Body.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return Response.json({ error: 'Unknown test settings.' }, { status: 400 })
  const { origin, ...setup } = parsed.data
  const intent = newIntent(new Date(), 'America/New_York')
  return Response.json({ ...(await createSession(setup, intent, origin)), intent }, { status: 201 })
}
