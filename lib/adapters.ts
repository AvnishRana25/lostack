import type { Platform, Reply, Tool } from './types'

export type IncomingCall = { args: unknown; toolCallId?: string }
export type Incoming = { platform: Platform; conversationId?: string; calls: IncomingCall[] }

type Json = Record<string, unknown>
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)
const asText = (value: unknown) => (typeof value === 'string' && value.length <= 200 ? value : undefined)

/** Keeps the arguments and two IDs. Transcripts and tokens in the body go no further than this. */
export function readRequest(body: unknown, tool: Tool, headers?: Headers): Incoming {
  if (!isObject(body)) return { platform: 'http', calls: [{ args: {} }] }

  const list = isObject(body.message) ? body.message.toolCallList : undefined
  if (Array.isArray(list)) {
    const call = (body.message as Json).call
    return {
      platform: 'vapi',
      conversationId: isObject(call) ? asText(call.id) : undefined,
      calls: list.filter(isObject).map((c) => ({ toolCallId: asText(c.id), args: isObject(c.function) ? fromJson(c.function.arguments) : {} })),
    }
  }

  const conversation = isObject(body.call) ? body.call : isObject(body.chat) ? body.chat : undefined
  if (isObject(body.args) && (conversation || typeof body.name === 'string')) {
    return {
      platform: 'retell',
      conversationId: asText(conversation?.call_id) ?? asText(conversation?.chat_id),
      calls: [{ args: body.args, toolCallId: latestToolCall(conversation, asText(body.name) ?? tool) }],
    }
  }
  // With "args only" on, Retell's body has no wrapper and no IDs, but it still signs the request.
  return { platform: headers?.has('x-retell-signature') ? 'retell' : 'http', calls: [{ args: body }] }
}

/** Retell puts the call it is making last in the transcript it sends along. */
function latestToolCall(conversation: Json | undefined, name: string): string | undefined {
  const entries = conversation?.transcript_with_tool_calls ?? conversation?.message_with_tool_calls
  if (!Array.isArray(entries)) return undefined
  const call = entries.filter(isObject).findLast((e) => e.role === 'tool_call_invocation' && e.name === name)
  return asText(call?.tool_call_id)
}

export type Answer = { toolCallId?: string; reply: Reply; status: number }

/** Vapi ignores any status but 200, so ordinary refusals are sent as a 200 with an error string. */
export function writeResponse(platform: Platform, answers: readonly Answer[]): { status: number; body: unknown } {
  if (platform !== 'vapi') return { status: answers[0]?.status ?? 400, body: answers[0]?.reply ?? null }
  return {
    status: 200,
    body: {
      results: answers.map(({ toolCallId, reply }) =>
        reply.ok ? { toolCallId, result: JSON.stringify(reply) } : { toolCallId, error: reply.message.replace(/\s+/g, ' ') },
      ),
    },
  }
}

/** Sent whether or not the booking was saved. It must never give away which. */
export const NO_ANSWER = { status: 504, body: { error: 'Gateway timeout' } } as const

function fromJson(value: unknown): unknown {
  if (typeof value !== 'string') return value
  try {
    return JSON.parse(value)
  } catch {
    return {}
  }
}
