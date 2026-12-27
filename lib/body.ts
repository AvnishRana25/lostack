import { shared } from './shared'

/** Nobody needs this long to send a few hundred bytes. It also keeps the promise that nothing is saved after a report is final. */
export const BODY_LIMIT_MS = 10_000
export type Body = { text: string } | { problem: 'too_large' | 'too_slow' | 'busy' }
/** Senders that stall hold on to memory. Far more than are ever read at once in ordinary use, and at 256 KB each still only 50 MB. */
const MOST_AT_ONCE = 200
const open = shared('bodies being read', () => ({ count: 0 }))

/** Reads a request body, and stops as soon as it's too big or too slow, instead of collecting all of it first. */
export async function readText(request: Request, maxBytes: number, limitMs = BODY_LIMIT_MS): Promise<Body> {
  if (Number(request.headers.get('content-length') ?? 0) > maxBytes) return { problem: 'too_large' }
  if (!request.body) return { text: '' }
  if (open.count >= MOST_AT_ONCE) return { problem: 'busy' }
  open.count++
  const reader = request.body.getReader()
  const stop = (problem: 'too_large' | 'too_slow'): Body => {
    void reader.cancel().catch(() => undefined) // not waited for: a sender that stalls may never confirm
    return { problem }
  }
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<'late'>((resolve) => (timer = setTimeout(() => resolve('late'), limitMs)))
  try {
    const chunks: Uint8Array[] = []
    let size = 0
    for (;;) {
      const next = await Promise.race([reader.read(), late])
      if (next === 'late') return stop('too_slow')
      if (next.done) return { text: Buffer.concat(chunks).toString('utf8') }
      size += next.value.byteLength
      if (size > maxBytes) return stop('too_large')
      chunks.push(next.value)
    }
  } finally {
    open.count--
    clearTimeout(timer)
  }
}

/** For our own small API. Undefined covers too big, too slow and unreadable. */
export async function readJson(request: Request, maxBytes = 16 * 1024): Promise<unknown> {
  const body = await readText(request, maxBytes)
  try {
    return 'text' in body ? JSON.parse(body.text) : undefined
  } catch {
    return undefined
  }
}
