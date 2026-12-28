import { AGENT_TIMEOUT_SECONDS } from '../lib/scenarios'
import type { SessionView } from '../lib/store'
import { toolSchema, toolUrl } from '../lib/setup'
import { TOOLS, type Intent, type Setup } from '../lib/types'
import { PROMPTS } from '../lib/prompts'
import { api, CONVERSATIONS, isOurAnswer, type Conversation } from './platform'

/** Where the recordings say the prompts are. */
export { PROMPTS }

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

type Message = { role: string; content?: string; tool_call_id?: string; name?: string; successful?: boolean }

export type Talk = { words: string; costCents: number; chatId: string; received: string[] }
type TalkOptions = Pick<RetellOptions, 'retellUrl' | 'apiKey' | 'publicUrl' | 'prompt' | 'log'> & {
  token: string
  intent: Intent
  contract: Setup['contract']
  model?: string
  conversation?: Conversation
  timeoutSeconds?: number
}

/** Builds a throwaway chat agent on Retell, plays the caller, and deletes the agent. Returns its last words, and what Retell says it cost. */
export async function talkToRetell({
  token,
  intent,
  contract,
  prompt,
  model: wanted,
  conversation = 'standard',
  timeoutSeconds = AGENT_TIMEOUT_SECONDS,
  log = () => {},
  ...options
}: TalkOptions): Promise<Talk> {
  const retell = api(options.retellUrl, { authorization: `Bearer ${options.apiKey}` })
  const undo: (() => Promise<unknown>)[] = []
  let costCents = 0
  const talk = async () => {
    const { llm_id, model } = await retell<{ llm_id: string; model?: string }>('POST', '/create-retell-llm', {
      ...(wanted ? { model: wanted } : {}),
      start_speaker: 'user',
      // Retell fills this in. Without it, a live agent booked the right day in the wrong year.
      general_prompt: `${PROMPTS[prompt]} It is now {{current_time_${intent.timezone}}}.`,
      general_tools: TOOLS.map((name) => {
        const { description, parameters } = toolSchema(name, contract)
        return {
          type: 'custom',
          name,
          description,
          parameters,
          method: 'POST',
          url: toolUrl(options.publicUrl, token, name),
          timeout_ms: timeoutSeconds * 1000,
          max_retry: 0,
          args_at_root: false,
          speak_during_execution: false,
          speak_after_execution: true,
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
    undo.push(
      () => retell('DELETE', `/delete-chat/${chat_id}`),
      async () => {
        await retell('PATCH', `/end-chat/${chat_id}`)
        const { chat_cost } = await retell<{ chat_cost?: { combined_cost?: number } }>('GET', `/get-chat/${chat_id}`)
        costCents = chat_cost?.combined_cost ?? 0
        log(`cost:   ${chat_cost?.combined_cost ?? 'not given yet, see the Retell dashboard'} cents`)
      },
    )

    let words = ''
    const received: string[] = []
    for (const line of CONVERSATIONS[conversation](intent)) {
      log(`caller: ${line}`)
      const { messages } = await retell<{ messages: Message[] }>('POST', '/create-chat-completion', { chat_id, content: line })
      // What Retell says each tool call returned. For a silent call, this is the only proof the silence reached the agent.
      for (const m of messages) if (m.role.startsWith('tool_call')) log(`  ${m.role} ${m.name ?? ''} ${m.tool_call_id ?? ''} ${m.content?.slice(0, 200) ?? ''}`)
      received.push(
        ...messages.flatMap((m) =>
          m.role === 'tool_call_result' && m.tool_call_id && m.successful !== false && isOurAnswer(m.content) ? [m.tool_call_id] : [],
        ),
      )
      const reply = messages
        .filter((m) => m.role === 'agent' && m.content)
        .map((m) => m.content)
        .join(' ')
      if (reply) words = reply
      log(`agent:  ${reply || '(nothing)'}`)
    }
    return { words, received, chatId: chat_id }
  }
  const said = await talk().finally(async () => {
    for (const step of undo.reverse()) await step().catch((error: unknown) => log(`Could not clean up on Retell: ${String(error)}`))
  })
  return { ...said, costCents } // Retell only gives the cost once the chat has ended
}

/** One whole test: starts it, talks, and keeps the agent's words for a person to judge. */
export async function runRetell({ lostackUrl, setup, ...options }: RetellOptions): Promise<{ key: string; view: SessionView; chatId: string }> {
  const lostack = api(lostackUrl)
  const { token, key, intent } = await lostack<{ token: string; key: string; intent: Intent }>('POST', '/api/sessions', { ...setup, origin: 'agent' })
  const { words, received, chatId } = await talkToRetell({ ...options, token, intent, contract: setup.contract })
  if (received.length) await lostack('POST', `/api/sessions/${key}`, { received })
  if (words) await lostack('POST', `/api/sessions/${key}`, { words })
  return { key, chatId, view: await lostack<SessionView>('GET', `/api/sessions/${key}`) }
}
