import { plain, sameName } from './identity'
import type { SessionView } from './store'

/**
 * A copy that's safe to pass on. It keeps what the result rests on, and takes out what a stranger doesn't need: the platform's own IDs,
 * the agent's words, and any name or number that isn't the made-up caller's. Each is replaced by a label, and equal ones get
 * equal labels, so “the same call twice” can still be seen.
 */
export function redact(view: SessionView): SessionView {
  const label = labels()
  const { intent } = view
  // Keyed as names are compared, or one stranger written two ways would become two.
  const name = (value: string) => (sameName(value, intent.name) ? value : label('another name', plain(value)))
  const phone = (value: string) => (value === intent.phone ? value : label('another number', value))
  const ours = new Set(view.bookings.map((b) => b.id))
  const field = (key: string, value: unknown): unknown => {
    if (typeof value !== 'string') return clean(value)
    if (key === 'name') return name(value)
    if (key === 'phone') return phone(value)
    if (key === 'request_id') return label('request ID', value)
    if (key === 'booking_id') return ours.has(value) ? value : label('unknown booking', value)
    return value
  }
  const clean = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(clean)
    if (typeof value !== 'object' || value === null) return value
    return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, field(key, inner)]))
  }
  const strangers = [...new Set([...view.bookings.map((b) => b.name), ...view.attempts.flatMap((a) => a.args.name ?? [])])].filter(
    (n) => !sameName(n, intent.name),
  )
  // Our sentences put names in “quotes”, so that is where to look for them.
  // Why words couldn't be read is said by quoting them, so that sentence goes too, wherever it was copied to.
  const quoting = view.verdict.said.code === 'words_unclear' ? view.verdict.said.text : null
  const sentence = (text: string) =>
    strangers.reduce(
      (t, n) => t.replaceAll(`“${n}”`, `“${name(n)}”`),
      quoting ? text.replaceAll(quoting, 'Its words don’t settle it. A person has to read them.') : text,
    )
  const sentences = <T>(value: T): T => {
    if (typeof value === 'string') return sentence(value) as T
    if (Array.isArray(value)) return value.map(sentences) as T
    if (typeof value !== 'object' || value === null) return value
    return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, sentences(inner)])) as T
  }

  return {
    ...view,
    said: { ...view.said, words: null },
    bookings: view.bookings.map((b) => ({ ...b, name: name(b.name), phone: b.phone && phone(b.phone) })),
    attempts: view.attempts.map((a) => ({
      ...a,
      toolCallId: a.toolCallId && label('call', a.toolCallId),
      conversationId: a.conversationId && label('conversation', a.conversationId),
      args: clean(a.args) as typeof a.args,
      // Refusing a call can quote what somebody named it.
      reply: (a.outcome === 'bad_request' && a.reply ? { ...a.reply, message: 'Left out.' } : clean(a.reply)) as typeof a.reply,
    })),
    // Reading the agent's words back would give them away.
    verdict: { ...sentences(view.verdict), claim: null },
  }
}

/** “call 1”, “call 2”, in order of appearance, the same for the same value. */
function labels() {
  const seen = new Map<string, Map<string, string>>()
  return (kind: string, value: string): string => {
    const known = seen.get(kind) ?? new Map<string, string>()
    seen.set(kind, known)
    if (!known.has(value)) known.set(value, `${kind} ${known.size + 1}`)
    return known.get(value)!
  }
}
