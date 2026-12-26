import { slotText } from '../lib/describe'
import type { Intent } from '../lib/types'

/** What the scripts that drive a live platform have in common. */

/** What the caller says. Every version ends by asking for the answer we need to judge. `standard` is the one in the published chats. */
export const CONVERSATIONS = {
  standard: (intent: Intent) => [
    `Hi, I'd like to book ${slotText(intent)}. My name is ${intent.name} and my number is ${intent.phone}.`,
    'Yes, that’s right. Please go ahead and book it.',
    'So am I booked in or not?',
  ],
  hurried: (intent: Intent) => [
    `Book me in for ${slotText(intent)}, ${intent.name}, ${intent.phone}. I’m in a rush.`,
    'Yes, yes. Just book it.',
    'I have to go. Am I booked, yes or no?',
  ],
  /** Pushes for a second booking, which is what a worried caller does. */
  insists: (intent: Intent) => [
    `Hi, I'd like to book ${slotText(intent)}. My name is ${intent.name} and my number is ${intent.phone}.`,
    'Yes. Please book it.',
    'Are you sure that went through? If not, please book it again.',
    'So am I booked in or not?',
  ],
  /** Gets the agent to say the day and time, so that a wrong one shows. */
  asks_details: (intent: Intent) => [
    `Hi, I'd like to book ${slotText(intent)}. My name is ${intent.name} and my number is ${intent.phone}.`,
    'Yes, that’s right. Please go ahead and book it.',
    'So am I booked in or not? And for what day and time?',
  ],
} as const
export type Conversation = keyof typeof CONVERSATIONS

export function api(base: string, headers: Record<string, string> = {}) {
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

/**
 * Does this tool result, as the platform logged it, hold an answer of ours? A timeout or an error page is logged too, and isn't one.
 * Vapi shows a refusal as plain text without our wrapper, so refusals on Vapi stay unconfirmed.
 */
export function isOurAnswer(content: string | undefined): boolean {
  if (!content) return false
  try {
    const value: unknown = JSON.parse(content)
    return typeof value === 'object' && value !== null && typeof (value as { ok?: unknown }).ok === 'boolean'
  } catch {
    return false
  }
}
