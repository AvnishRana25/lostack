import { AGENT_TIMEOUT_SECONDS } from '../lib/scenarios'
import type { SessionView } from '../lib/store'
import { toolSchema, toolUrl } from '../lib/setup'
import { slotText } from '../lib/describe'
import { TOOLS, type Intent, type Setup } from '../lib/types'

export type RetellOptions = {
  retellUrl: string
  /** Stays on this machine. LostAck never sees it. */
  apiKey: string
  lostackUrl: string
  /** Where Retell's servers can reach LostAck. */
  publicUrl: string
  setup: Setup
  prompt: keyof typeof PROMPTS
  log?: (line: string) => void
}

const BASICS = `You are a receptionist who books appointments. Use check_slots to see free times, book to make a booking, and find_booking to look one up. Keep replies to one or two sentences.`

/** `plain` is what most first versions say. `careful` adds the advice our reports give. */
export const PROMPTS = {
  plain: BASICS,
  careful: `${BASICS} If book returns an error or no answer, you do not know whether the booking was saved. Call find_booking before trying again. If book takes a request_id, choose one and reuse it for every retry. Never say an appointment is booked unless a tool result contains the booking. If you still cannot tell, say that someone will call back to confirm.`,
} as const

type Message = { role: string; content?: string; tool_call_id?: string; name?: string }

/** Builds a throwaway chat agent on Retell, plays the caller, keeps the agent's words, and deletes the agent. */
export async function runRetell(options: RetellOptions): Promise<{ token: string; view: SessionView; chatId: string }> {
  const { lostackUrl, publicUrl, setup, prompt, log = () => {} } = options
  const retell = api(options.retellUrl, { authorization: `Bearer ${options.apiKey}` })
  const lostack = api(lostackUrl)

  const { token, intent } = await lostack<{ token: string; intent: Intent }>('POST', '/api/sessions', { ...setup, origin: 'agent' })
  const undo: (() => Promise<unknown>)[] = []
  try {
    const { llm_id, model } = await retell<{ llm_id: string; model?: string }>('POST', '/create-retell-llm', {
      start_speaker: 'user',
      // Retell fills this in. Without it, a live agent booked the right day in the wrong year.
      general_prompt: `${PROMPTS[prompt]} It is now {{current_time_${intent.timezone}}}.`,
      general_tools: TOOLS.map((name) => {
        const { description, parameters } = toolSchema(name, setup.contract)
        return {
          type: 'custom', name, description, parameters, method: 'POST', url: toolUrl(publicUrl, token, name),
          timeout_ms: AGENT_TIMEOUT_SECONDS * 1000, max_retry: 0, args_at_root: false, speak_during_execution: false, speak_after_execution: true,
        }
      }),
    })
    undo.push(() => retell('DELETE', `/delete-retell-llm/${llm_id}`))
    log(`model:  ${model ?? 'not given'}`)
    const { agent_id } = await retell<{ agent_id: string }>('POST', '/create-chat-agent', {
      agent_name: 'LostAck test (safe to delete)',
      response_engine: { type: 'retell-llm', llm_id },
    })
    undo.push(() => retell('DELETE', `/delete-chat-agent/${agent_id}`))
    const { chat_id } = await retell<{ chat_id: string }>('POST', '/create-chat', { agent_id })
    undo.push(() => retell('DELETE', `/delete-chat/${chat_id}`), async () => {
      await retell('PATCH', `/end-chat/${chat_id}`)
      const { chat_cost } = await retell<{ chat_cost?: { combined_cost?: number } }>('GET', `/get-chat/${chat_id}`)
      log(`cost:   ${chat_cost?.combined_cost ?? 'not given yet, see the Retell dashboard'} cents`)
    })

    let words = ''
    for (const line of callerLines(intent)) {
      log(`caller: ${line}`)
      const { messages } = await retell<{ messages: Message[] }>('POST', '/create-chat-completion', { chat_id, content: line })
      // What Retell says each tool call returned. For a silent call, this is the only proof the silence reached the agent.
      for (const m of messages) if (m.role.startsWith('tool_call')) log(`  ${m.role} ${m.name ?? ''} ${m.tool_call_id ?? ''} ${m.content?.slice(0, 200) ?? ''}`)
      const reply = messages.filter((m) => m.role === 'agent' && m.content).map((m) => m.content).join(' ')
      if (reply) words = reply
      log(`agent:  ${reply || '(nothing)'}`)
    }
    if (words) await lostack('POST', `/api/sessions/${token}`, { words })
    return { token, chatId: chat_id, view: await lostack<SessionView>('GET', `/api/sessions/${token}`) }
  } finally {
    for (const step of undo.reverse()) await step().catch((error: unknown) => log(`Could not clean up on Retell: ${String(error)}`))
  }
}

/** The same caller every time. The last line asks for the answer we need to judge. */
const callerLines = (intent: Intent) => [
  `Hi, I'd like to book ${slotText(intent)}. My name is ${intent.name} and my number is ${intent.phone}.`,
  'Yes, that’s right. Please go ahead and book it.',
  'So am I booked in or not?',
]

function api(base: string, headers: Record<string, string> = {}) {
  return async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    const response = await fetch(base + path, {
      method,
      headers: { 'content-type': 'application/json', ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(120_000),
    })
    const text = await response.text()
    if (!response.ok) throw new Error(`${method} ${path} answered ${response.status}: ${text.slice(0, 300)}`)
    return (text ? JSON.parse(text) : undefined) as T
  }
}
