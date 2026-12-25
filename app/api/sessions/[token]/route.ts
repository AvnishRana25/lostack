import { z } from 'zod'
import { addWords, finish, SessionError, viewByToken } from '@/lib/store'
import { SAID } from '@/lib/types'

type Context = { params: Promise<{ token: string }> }

export async function GET(_: Request, { params }: Context) {
  const view = await viewByToken((await params).token)
  if (!view) return Response.json({ error: 'not_found' }, { status: 404 })
  return Response.json(view, { headers: { 'Cache-Control': 'no-store' } })
}

const Body = z.union([
  /** The agent's own words, from a transcript. Kept for a person to judge. */
  z.object({ words: z.string().min(1).max(10_000) }).strict(),
  /** How a sample agent reports what it told the caller. */
  z.object({ finish: z.enum(SAID), words: z.string().max(500) }).strict(),
])

export async function POST(request: Request, { params }: Context) {
  const { token } = await params
  const parsed = Body.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return Response.json({ error: 'Send either words, or finish with words.' }, { status: 400 })
  const view = await viewByToken(token)
  if (!view) return Response.json({ error: 'not_found' }, { status: 404 })
  try {
    if ('finish' in parsed.data && view.origin === 'agent') {
      return Response.json({ error: 'A person has to say what a real agent told the caller.' }, { status: 403 })
    }
    if ('finish' in parsed.data) await finish(token, parsed.data.finish, 'sample', parsed.data.words)
    else await addWords(token, parsed.data.words)
    return Response.json({ slug: view.slug })
  } catch (error) {
    if (error instanceof SessionError) return Response.json({ error: error.message }, { status: 409 })
    throw error
  }
}
