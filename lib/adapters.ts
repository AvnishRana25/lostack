import { isStorable } from './text'
import { TOOLS, type Platform, type Reply, type Tool } from './types'

export type IncomingCall = {
  tool: Tool
  args: unknown
  toolCallId?: string
  /** Why this call can't be handled at all, in words for whoever set it up. */
  problem?: string
}
export type Incoming = { platform: Platform; conversationId?: string; calls: IncomingCall[] }

type Json = Record<string, unknown>
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)
const asText = (value: unknown) => (typeof value === 'string' && value.length <= 200 && isStorable(value) ? value : undefined)
const isTool = (value: unknown): value is Tool => TOOLS.includes(value as Tool)

/**
 * Keeps the arguments and two IDs. Transcripts and tokens in the body go no further than this.
 * `tool` is the action in the address that was called. Null means the message isn't a call at all.
 */
export function readRequest(body: unknown, tool: Tool, headers?: Headers): Incoming | null {
  if (!isObject(body)) return { platform: 'http', calls: [{ tool, args: {} }] }
  if (isObject(body.message) && (body.message.type !== undefined || body.message.toolCallList !== undefined)) return readVapi(body.message, tool)

  const conversation = isObject(body.call) ? body.call : isObject(body.chat) ? body.chat : undefined
  if (isObject(body.args) && (conversation || typeof body.name === 'string')) {
    // Each Retell function has its own address. If the name says otherwise, somebody pasted the wrong one.
    const problem =
      isTool(body.name) && body.name !== tool ? `This address is for ${tool}, but the function calling it is named ${body.name}. Check its URL.` : undefined
    return {
      platform: 'retell',
      conversationId: asText(conversation?.call_id) ?? asText(conversation?.chat_id),
      calls: [{ tool, args: body.args, toolCallId: latestToolCall(conversation, asText(body.name) ?? tool), problem }],
    }
  }
  // With "args only" on, Retell's body has no wrapper and no IDs, but it still signs the request.
  return { platform: headers?.has('x-retell-signature') ? 'retell' : 'http', calls: [{ tool, args: body }] }
}

/**
 * One Vapi message can carry several calls, each with its own function name, so each is handled by its name and not by the address.
 * A function with a name of the customer's own is taken to be the address's action, unless different names arrive together: then we can't tell.
 */
function readVapi(message: Json, tool: Tool): Incoming | null {
  // Vapi sends other events, such as status updates, to a server address too.
  if (message.type !== undefined && message.type !== 'tool-calls') return null
  const list = Array.isArray(message.toolCallList) ? message.toolCallList.filter(isObject) : []
  const nameOf = (c: Json) => (isObject(c.function) ? asText(c.function.name) : undefined)
  const names = new Set(list.map(nameOf))
  return {
    platform: 'vapi',
    conversationId: isObject(message.call) ? asText(message.call.id) : isObject(message.chat) ? asText(message.chat.id) : undefined,
    calls: list.map((c) => {
      const name = nameOf(c)
      const args = fromJson(isObject(c.function) ? c.function.arguments : undefined)
      const unclear = name !== undefined && !isTool(name) && names.size > 1
      return {
        tool: isTool(name) ? name : tool,
        toolCallId: asText(c.id),
        args: args ?? {},
        problem: unclear
          ? `LostAck doesn’t know an action named “${name}”. Name it ${TOOLS.join(', ')}.`
          : args === undefined
            ? 'The arguments aren’t valid JSON.'
            : undefined,
      }
    }),
  }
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

/** Arguments arrive as an object, or as text holding one. Undefined means they can't be read. */
function fromJson(value: unknown): unknown {
  if (value === undefined || value === null) return {}
  if (typeof value !== 'string') return value
  try {
    return JSON.parse(value)
  } catch {
    return undefined
  }
}
