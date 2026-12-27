import { z } from 'zod'
import { badRequest, conflict, forbidden, notFound, route, tooMany } from '@/lib/api'
import { readJson } from '@/lib/body'
import { mayLook } from '@/lib/limit'
import { addWords, confirmByPlatform, deleteTest, finish, SessionError, viewByKey } from '@/lib/store'
import { SAID } from '@/lib/types'

/** Needs the owner's key. The token an agent holds doesn't work here. */
type Context = { params: Promise<{ key: string }> }

export const GET = route('sessions.read', async (request: Request, { params }: Context) => {
  if (!mayLook(request.headers)) return tooMany()
  const view = await viewByKey((await params).key)
  return view ? Response.json(view, { headers: { 'Cache-Control': 'no-store' } }) : notFound()
})

const Body = z.union([
  /** The agent's own words, from a transcript. Kept for a person to judge. */
  z.object({ words: z.string().min(1).max(10_000) }).strict(),
  /** Tool calls whose answers the agent's platform shows in its own log, by the platform's IDs. */
  z.object({ received: z.array(z.string().min(1).max(200)).min(1).max(60) }).strict(),
  /** How a sample agent reports what it told the caller. */
  z.object({ finish: z.enum(SAID), words: z.string().max(500) }).strict(),
  /**
   * The same from a program that drives somebody's agent and already knows what it said. The report names that as the source.
   * `null` means nobody knows, which can never pass.
   */
  z.object({ judged: z.enum(SAID).nullable(), words: z.string().max(10_000).optional() }).strict(),
])

export const POST = route('sessions.write', async (request: Request, { params }: Context) => {
  if (!mayLook(request.headers)) return tooMany()
  const { key } = await params
  const parsed = Body.safeParse(await readJson(request))
  if (!parsed.success) return badRequest('Send words, judged with optional words, or received.')
  const view = await viewByKey(key)
  if (!view) return notFound()
  const body = parsed.data
  try {
    if ('received' in body) return Response.json({ confirmed: await confirmByPlatform(key, body.received) })
    if ('finish' in body && view.origin === 'agent') {
      return forbidden('A person has to say what a real agent told the caller.')
    }
    if ('finish' in body) await finish(key, body.finish, 'sample', body.words)
    else if ('judged' in body) await finish(key, body.judged, 'script', body.words)
    else await addWords(key, body.words)
    return Response.json({ slug: view.slug })
  } catch (error) {
    if (error instanceof SessionError) return conflict(error.message)
    throw error
  }
})

/** Deletes the test and everything recorded in it, straight away. */
export const DELETE = route('sessions.delete', async (request: Request, { params }: Context) => {
  if (!mayLook(request.headers)) return tooMany()
  const deleted = await deleteTest((await params).key).catch((error: unknown) => {
    if (error instanceof SessionError) return false
    throw error
  })
  return deleted ? new Response(null, { status: 204 }) : notFound()
})
