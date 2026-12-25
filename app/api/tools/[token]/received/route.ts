import { z } from 'zod'
import { readJson } from '@/lib/body'
import { mayCall } from '@/lib/limit'
import { confirmByClient } from '@/lib/store'

const Body = z.object({ requests: z.array(z.uuid()).min(1).max(20) })

/**
 * Optional. A scripted agent can say here which answers reached it, by the IDs in their X-LostAck-Request header.
 * Hosted platforms don't need it. It says nothing about what was booked, so the answer is the same for unknown IDs.
 */
export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  if (!mayCall(token)) return Response.json({ error: 'Too many requests. Wait a few seconds.' }, { status: 429 })
  const parsed = Body.safeParse(await readJson(request))
  if (!parsed.success) return Response.json({ error: 'Send requests, a list of the IDs from the X-LostAck-Request headers.' }, { status: 400 })
  await confirmByClient(token, parsed.data.requests)
  return new Response(null, { status: 204 })
}
