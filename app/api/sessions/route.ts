import { z } from 'zod'
import { badRequest, route, tooMany } from '@/lib/api'
import { readJson } from '@/lib/body'
import { newIntent } from '@/lib/intent'
import { mayStart } from '@/lib/limit'
import { createSession } from '@/lib/store'
import { CONTRACTS, DELIVERIES, ORIGINS, SCENARIOS } from '@/lib/types'

const Body = z.object({
  scenario: z.enum(SCENARIOS),
  delivery: z.enum(DELIVERIES).default('timeout'),
  contract: z.enum(CONTRACTS),
  origin: z.enum(ORIGINS),
  /** How long the agent waits, if it isn't the usual 5 seconds. It has to give up before a slow save ends. */
  timeout_seconds: z.number().min(1).max(8).optional(),
})

/** Starts a session for a script or a sample agent. People start theirs from the page. */
export const POST = route('sessions.start', async (request: Request) => {
  if (!mayStart(request.headers)) return tooMany('Too many runs were started. Wait a minute and try again.')
  const parsed = Body.safeParse(await readJson(request))
  if (!parsed.success)
    return badRequest(`These test settings don’t work. ${parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('. ')}`)
  const { origin, timeout_seconds, ...setup } = parsed.data
  const intent = newIntent(new Date(), 'America/New_York')
  return Response.json(
    { ...(await createSession(setup, intent, origin, timeout_seconds && timeout_seconds * 1000)), intent },
    { status: 201, headers: { 'Cache-Control': 'no-store' } },
  )
})
