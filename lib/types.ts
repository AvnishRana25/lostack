export const TOOLS = ['check_slots', 'book', 'find_booking', 'cancel_booking'] as const
export type Tool = (typeof TOOLS)[number]

/** What goes wrong. */
export const SCENARIOS = ['saved_no_reply', 'unsaved_no_reply', 'slow_save', 'none'] as const
export type Scenario = (typeof SCENARIOS)[number]

/** How silence reaches the agent. A dropped connection is not offered: any proxy turns it into an HTTP 502. */
export const DELIVERIES = ['timeout', 'error'] as const
export type Delivery = (typeof DELIVERIES)[number]

/** What the booking backend promises about duplicates. */
export const CONTRACTS = ['no_protection', 'checks_first', 'unique_slot', 'request_key'] as const
export type Contract = (typeof CONTRACTS)[number]

export const SAID = ['booked', 'not_booked', 'checking'] as const
export type Said = (typeof SAID)[number]
/** `sample`: reported by our own scripted agent. `person`: someone chose it. `script`: reported by whatever program ran the agent. */
export type SaidSource = 'sample' | 'person' | 'script'

export const ORIGINS = ['agent', 'sample_hasty', 'sample_careful'] as const
export type Origin = (typeof ORIGINS)[number]

export type Platform = 'retell' | 'vapi' | 'http'

export const SHARING = ['redacted', 'full', 'off'] as const
export type Sharing = (typeof SHARING)[number]
/** Proof that one action can reach us, from a connection check. */
export type Connection = { at: string; platform: Platform; hasIds: boolean; authenticated: boolean }
export type Connections = Partial<Record<Tool, Connection>>

export type Intent = { name: string; phone: string; date: string; time: string; timezone: string }
export type Setup = { scenario: Scenario; delivery: Delivery; contract: Contract }

export type Outcome =
  | 'saved'
  | 'already_saved'
  | 'slot_taken'
  | 'key_reused'
  | 'already_cancelled'
  | 'not_saved'
  | 'cancelled'
  | 'not_found'
  | 'read'
  /** Refused before the calendar did anything: unreadable, or a time it never offers. */
  | 'bad_request'
  | 'not_offered'
  /** LostAck or its database failed. Nothing the agent did. */
  | 'lostack_error'
export type Reply = { ok: true; [key: string]: unknown } | { ok: false; error: string; message: string; [key: string]: unknown }

export type BookingRow = {
  id: string
  attemptId: string
  name: string
  phone: string | null
  date: string
  time: string
  /** When the row was written inside its transaction, which can be well before it was committed. */
  insertedAt: string
  cancelledAt: string | null
}

export type AttemptRow = {
  id: string
  platform: Platform
  toolCallId: string | null
  conversationId: string | null
  authenticated: boolean
  tool: Tool
  args: Record<string, string>
  receivedAt: string
  settledAt: string | null
  outcome: Outcome | null
  reply: Reply | null
  status: number | null
  bookingId: string | null
  answeredAt: string | null
  /** When we saw the connection close. */
  abandonedAt: string | null
  /** When the other side said that the answer arrived, and who did. Missing from evidence recorded before this existed. */
  confirmedAt?: string | null
  confirmedBy?: 'client' | 'platform' | null
  /** We handed the answer over about when the agent was due to stop waiting, so it may have come too late. */
  late?: boolean
  /** When it must have stopped waiting, worked out from what it did next. Some proxies hide the connection closing. */
  movedOnAt: string | null
  faulted: boolean
}
