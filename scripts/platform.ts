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
