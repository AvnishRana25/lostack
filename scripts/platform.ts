import { slotText } from '../lib/describe'
import type { Intent } from '../lib/types'

/** What the scripts that drive a live platform have in common. */

/** The same caller every time. The last line asks for the answer we need to judge. */
export const callerLines = (intent: Intent) => [
  `Hi, I'd like to book ${slotText(intent)}. My name is ${intent.name} and my number is ${intent.phone}.`,
  'Yes, that’s right. Please go ahead and book it.',
  'So am I booked in or not?',
]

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
