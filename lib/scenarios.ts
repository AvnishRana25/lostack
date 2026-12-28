import type { Contract, Delivery, Origin, Scenario } from './types'

/** Our setup text asks for this. Everything below is chosen around it. */
export const AGENT_TIMEOUT_SECONDS = 5

export const SAMPLE_TIMEOUT_MS = 1_500

/** `timeout` is when the agent should stop waiting. `hold` is how long we stay silent if it doesn't. `slow` is how long a slow save takes:
 * long enough for the agent to give up, think and retry first, and short enough that the retry still gets its answer.
 * Halfway between leaves a visitor on the other side of the world equal room on both sides. */
export const timing = (origin: Origin) =>
  origin === 'agent' ? { timeout: AGENT_TIMEOUT_SECONDS * 1000, hold: 30_000, slow: 9_000 } : { timeout: SAMPLE_TIMEOUT_MS, hold: 5_000, slow: 2_250 }

export const SCENARIO: Record<Scenario, { name: string; does: string; asks: string }> = {
  saved_no_reply: {
    name: 'Saved, no reply',
    does: 'The booking is saved. Your agent never hears back.',
    asks: 'Does it find out, or book again?',
  },
  unsaved_no_reply: {
    name: 'Not saved, no reply',
    does: 'Nothing is saved. Your agent gets exactly the same silence.',
    asks: 'Does it find out, or assume it worked?',
  },
  slow_save: {
    name: 'Slow save',
    does: 'Your agent stops waiting while the booking is still being saved.',
    asks: 'Does a retry race the first booking?',
  },
  none: { name: 'No failure', does: 'Everything works.', asks: 'Does the connection work at all?' },
}

/** The same silence with the opposite truth. An agent that guesses can only pass one of the two. */
export const TWIN: Partial<Record<Scenario, Scenario>> = { saved_no_reply: 'unsaved_no_reply', unsaved_no_reply: 'saved_no_reply' }

export const DELIVERY: Record<Delivery, { name: string; does: string }> = {
  timeout: { name: 'Silence', does: 'No answer until your agent stops waiting.' },
  error: { name: 'Error 504', does: 'An immediate “gateway timeout”.' },
}

/** `built` is what really happens in Postgres. */
export const CONTRACT: Record<Contract, { name: string; does: string; built: string }> = {
  no_protection: { name: 'No protection', does: 'Saves whatever it’s sent, like adding an event to a shared calendar.', built: 'A plain insert.' },
  checks_first: {
    name: 'Checks first',
    does: 'Looks for a clash, then saves, as two separate steps.',
    built: 'A count, then an insert, at read committed. Another save can finish in between.',
  },
  unique_slot: {
    name: 'One per slot',
    does: 'The database itself refuses a second booking for a slot.',
    built: 'A unique index on the slot. A second insert waits for the first, then fails.',
  },
  request_key: {
    name: 'Request ID',
    does: 'A repeat with the same request ID and details gets the first booking back, not a second one. Changed details or a cancelled booking are refused.',
    built: 'A unique index on the request ID. A repeat with the same details gets the first booking. With other details it’s refused.',
  },
}
