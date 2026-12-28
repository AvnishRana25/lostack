import { NO_ANSWER, readRequest, writeResponse } from '@/lib/adapters'
import { CALLS_AT_ONCE, enter, looksLikeToken, mayAsk, mayCall } from '@/lib/limit'
import { readText } from '@/lib/body'
import { log } from '@/lib/log'
import { count } from '@/lib/metrics'
import { SECRET_HEADER } from '@/lib/secret'
import { closeExchange, handle, SessionError } from '@/lib/store'
import { TOOLS, type Tool } from '@/lib/types'

const MAX_BODY_BYTES = 256 * 1024
const STATUS = { not_found: 404, finished: 410, started: 409, full: 429, no_secret: 401 } as const

const refuse = (status: number, message: string) => Response.json({ ok: false, error: 'lostack', message }, { status })

const tooBusy = (message: string) => {
  count('refused.calls')
  return refuse(429, message)
}

/** Which request this answers. An agent may use it to confirm that the answer arrived. It says nothing about the booking, and is there for a silence too. */
const REQUEST_HEADER = 'X-LostAck-Request'

/** The URL an agent calls. It behaves like a booking backend, including when it goes quiet. */
export async function POST(request: Request, { params }: { params: Promise<{ token: string; tool: string }> }) {
  // Before anything that can be slow. Results depend on how long the agent waited.
  const receivedAt = new Date()
  const { token, tool } = await params
  if (!TOOLS.includes(tool as Tool)) return refuse(404, `Unknown action. Use one of: ${TOOLS.join(', ')}.`)
  if (!looksLikeToken(token)) return refuse(404, 'This test link doesn’t exist or has expired.')
  if (!mayAsk(token, request.headers) || !mayCall(token)) return tooBusy('Too many requests. Wait a few seconds.')

  const read = await readText(request, MAX_BODY_BYTES)
  if ('problem' in read)
    return read.problem === 'busy'
      ? tooBusy('LostAck is busy. Wait a few seconds.')
      : read.problem === 'too_large'
        ? refuse(413, 'That request is too large.')
        : refuse(408, 'The request took too long to arrive.')
  let body: unknown
  try {
    body = JSON.parse(read.text)
  } catch {
    return refuse(400, 'Send the arguments as a JSON body.')
  }
  const incoming = readRequest(body, tool as Tool, request.headers)
  if (!incoming) return Response.json({}) // an event that isn't a call, and needs no answer
  if (incoming.calls.length === 0 || incoming.calls.length > CALLS_AT_ONCE) return refuse(400, `Send between 1 and ${CALLS_AT_ONCE} calls at a time.`)
  const leave = enter(token, incoming.calls.length)
  if (!leave) return tooBusy(`This test already has ${CALLS_AT_ONCE} calls open. Wait for one to end.`)

  const caller = watch(request.signal)
  try {
    const handled = await handle(token, incoming, receivedAt, request.headers.get(SECRET_HEADER))
    if ('probe' in handled) {
      const { status, body: answer } = writeResponse(incoming.platform, handled.probe)
      return Response.json(answer, { status })
    }
    const ids = handled.map((h) => h.attemptId)
    const silence = handled.find((h) => h.silence)?.silence

    if (silence?.delivery === 'timeout') await caller.leaves(silence.holdMs)
    const leftAt = caller.leftAt()
    if (leftAt) {
      await closeExchange(ids, { abandonedAt: leftAt })
      return new Response(null, { status: 499 })
    }
    const answer =
      silence?.delivery === 'error'
        ? NO_ANSWER
        : writeResponse(
            incoming.platform,
            handled.map((h) => ({ toolCallId: h.toolCallId, ...h.result })),
          )
    await closeExchange(ids, { answeredAt: new Date() }, answer.status)
    // The caller may have hung up while that was being written down. Then nothing is handed over after all.
    const leftMeanwhile = caller.leftAt()
    if (leftMeanwhile) {
      await closeExchange(ids, { abandonedAt: leftMeanwhile, answeredAt: null })
      return new Response(null, { status: 499 })
    }
    return Response.json(answer.body, { status: answer.status, headers: { [REQUEST_HEADER]: ids.join(',') } })
  } catch (error) {
    if (error instanceof SessionError) {
      log.info('call.refused', { reason: error.code, tool, platform: incoming.platform })
      return refuse(STATUS[error.code], error.message)
    }
    count('call.broke')
    log.error('call.failed', error, { tool, platform: incoming.platform })
    return refuse(503, 'LostAck itself had a problem. This was not part of the test.')
  } finally {
    leave()
  }
}

/** Notes the moment the caller hangs up, even if we are busy saving when it happens. */
function watch(signal: AbortSignal) {
  let at: Date | undefined = signal.aborted ? new Date() : undefined
  const left = new Promise<void>((resolve) => {
    if (at) return resolve()
    signal.addEventListener(
      'abort',
      () => {
        at = new Date()
        resolve()
      },
      { once: true },
    )
  })
  return {
    leftAt: () => at,
    leaves: async (limitMs: number) => {
      let timer: NodeJS.Timeout | undefined
      await Promise.race([left, new Promise<void>((resolve) => (timer = setTimeout(resolve, limitMs)))])
      clearTimeout(timer)
    },
  }
}
