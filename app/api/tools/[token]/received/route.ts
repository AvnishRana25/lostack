import { z } from 'zod'
import { badRequest, route, tooMany } from '@/lib/api'
import { readJson } from '@/lib/body'
import { looksLikeToken, mayAsk, mayCall } from '@/lib/limit'
import { confirmByClient } from '@/lib/store'

const Body = z.object({ requests: z.array(z.uuid()).min(1).max(20) })

/**
 * Optional. A scripted agent can say here which answers reached it, by the IDs in their X-LostAck-Request header.
 * Hosted platforms don't need it. It says nothing about what was booked, so the answer is the same for unknown IDs.
 */
export const POST = route('receipts', async (request: Request, { params }: { params: Promise<{ token: string }> }) => {
  const { token } = await params
  if ((looksLikeToken(token) && !mayAsk(token, request.headers)) || !mayCall(token)) return tooMany('Too many requests. Wait a few seconds.')
  const parsed = Body.safeParse(await readJson(request))
  if (!parsed.success) return badRequest('Send requests, a list of the IDs from the X-LostAck-Request headers.')
  if (looksLikeToken(token)) await confirmByClient(token, parsed.data.requests)
  return new Response(null, { status: 204 })
})
