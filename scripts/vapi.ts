import { AGENT_TIMEOUT_SECONDS } from '../lib/scenarios'
import { toolSchema, toolUrl } from '../lib/setup'
import type { SessionView } from '../lib/store'
import { TOOLS, type Intent, type Setup } from '../lib/types'
import { api, callerLines } from './platform'
import { PROMPTS } from './retell'

export type VapiOptions = {
  vapiUrl: string
  /** Stays on this machine. LostAck never sees it. */
  apiKey: string
  lostackUrl: string
  /** Where Vapi's servers can reach LostAck. */
  publicUrl: string
  setup: Setup
  prompt: keyof typeof PROMPTS
  model?: { provider: string; model: string }
  log?: (line: string) => void
}

export const VAPI_MODEL = { provider: 'openai', model: 'gpt-4.1' }

/**
 * The assistant, as Vapi's API reference describes it. Checked against a stand-in only: this has never been sent to Vapi.
 * Vapi knows no "today", so the date goes into the prompt.
 */
export function assistantFor(token: string, intent: Intent, { publicUrl, setup, prompt, model = VAPI_MODEL }: Pick<VapiOptions, 'publicUrl' | 'setup' | 'prompt' | 'model'>, now = new Date()) {
  const today = now.toLocaleString('en-GB', { timeZone: intent.timezone, dateStyle: 'full', timeStyle: 'short' })
  return {
    name: 'LostAck test (safe to delete)',
    model: {
      ...model,
      messages: [{ role: 'system', content: `${PROMPTS[prompt]} It is now ${today}, ${intent.timezone}.` }],
      tools: TOOLS.map((name) => ({
        type: 'function',
        function: { name, ...toolSchema(name, setup.contract) },
        // No backoffPlan, so Vapi itself never repeats a call.
        server: { url: toolUrl(publicUrl, token, name), timeoutSeconds: AGENT_TIMEOUT_SECONDS },
      })),
    },
  }
}

type Message = { role: string; content?: string; tool_calls?: { id: string; function: { name: string } }[]; tool_call_id?: string }
type Chat = { id: string; output?: Message[]; cost?: number }

/** Builds a throwaway assistant on Vapi, plays the caller by chat, keeps the agent's last words, and deletes the assistant. */
export async function runVapi(options: VapiOptions): Promise<{ key: string; view: SessionView; words: string; costCents: number }> {
  const { lostackUrl, setup, log = () => {} } = options
  const vapi = api(options.vapiUrl, { authorization: `Bearer ${options.apiKey}` })
  const lostack = api(lostackUrl)
  const { token, key, intent } = await lostack<{ token: string; key: string; intent: Intent }>('POST', '/api/sessions', { ...setup, origin: 'agent' })
  const { id: assistantId } = await vapi<{ id: string }>('POST', '/assistant', assistantFor(token, intent, options))
  const chats: string[] = []
  let [words, costCents] = ['', 0]
  try {
    for (const input of callerLines(intent)) {
      log(`caller: ${input}`)
      const chat: Chat = await vapi('POST', '/chat', { assistantId, input, ...(chats.length ? { previousChatId: chats.at(-1) } : {}) })
      chats.push(chat.id)
      costCents += (chat.cost ?? 0) * 100
      for (const m of chat.output ?? []) {
        for (const call of m.tool_calls ?? []) log(`  called ${call.function.name} ${call.id}`)
        if (m.role === 'tool') log(`  got    ${m.tool_call_id} ${m.content?.slice(0, 200) ?? ''}`)
      }
      const reply = (chat.output ?? []).filter((m) => m.role === 'assistant' && m.content).map((m) => m.content).join(' ')
      if (reply) words = reply
      log(`agent:  ${reply || '(nothing)'}`)
    }
    if (words) await lostack('POST', `/api/sessions/${key}`, { words })
    return { key, words, costCents, view: await lostack<SessionView>('GET', `/api/sessions/${key}`) }
  } finally {
    const undo = [...chats.map((id) => `/chat/${id}`).reverse(), `/assistant/${assistantId}`]
    for (const path of undo) await vapi('DELETE', path).catch((error: unknown) => log(`Could not clean up on Vapi: ${String(error)}`))
  }
}
