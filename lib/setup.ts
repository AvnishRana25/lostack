import { AGENT_TIMEOUT_SECONDS } from './scenarios'
import { SECRET_HEADER } from './secret'
import { TOOLS, type Contract, type Intent, type Tool } from './types'

const string = (description: string) => ({ type: 'string', description })

/** What each action is called, in the wording an agent reads. */
const SPEC: Record<Tool, { description: string; properties: Record<string, object>; required: string[] }> = {
  check_slots: {
    description: 'List the free appointment times on one day.',
    properties: { date: string('The day, as YYYY-MM-DD.') },
    required: ['date'],
  },
  book: {
    description: 'Book one appointment.',
    properties: {
      date: string('The day, as YYYY-MM-DD.'),
      time: string('The start time in 24-hour format, like 10:00, exactly as check_slots lists it.'),
      name: string('The caller’s full name.'),
      phone: string('The caller’s phone number, if they gave one.'),
    },
    required: ['date', 'time', 'name'],
  },
  find_booking: {
    description: 'Look up existing bookings by name or phone number.',
    properties: { name: string('The caller’s full name.'), phone: string('The caller’s phone number.') },
    required: [],
  },
  cancel_booking: {
    description: 'Cancel a booking.',
    properties: { booking_id: string('The ID of the booking to cancel.') },
    required: ['booking_id'],
  },
}
const REQUEST_ID = string('An ID you choose for this booking. Sending the same ID again returns the same booking instead of making another.')

export type SetupTool = { name: Tool; description: string; url: string; schema: string; vapi: string }

export const toolUrl = (base: string, token: string, tool: Tool) => `${base}/api/tools/${token}/${tool}`

/** The request ID is offered only when the declared backend honours it, so the agent is never promised something false. */
export function toolSchema(name: Tool, contract: Contract) {
  const { description, properties, required } = SPEC[name]
  const all = name === 'book' && contract === 'request_key' ? { ...properties, request_id: REQUEST_ID } : properties
  return { description, parameters: { type: 'object' as const, properties: all, required } }
}

export function setupTools(base: string, token: string, contract: Contract, callKey: string | null = null): SetupTool[] {
  const headers = callKey ? { headers: { [SECRET_HEADER]: callKey } } : {}
  return TOOLS.map((name) => {
    const { description, parameters } = toolSchema(name, contract)
    const url = toolUrl(base, token, name)
    return {
      name,
      description,
      url,
      schema: JSON.stringify(parameters, null, 2),
      vapi: JSON.stringify(
        { type: 'function', function: { name, description, parameters }, server: { url, timeoutSeconds: AGENT_TIMEOUT_SECONDS, ...headers } },
        null,
        2,
      ),
    }
  })
}

export const curlExample = (base: string, token: string, { date, time, name }: Intent, callKey: string | null = null) =>
  `curl -m ${AGENT_TIMEOUT_SECONDS} -X POST ${toolUrl(base, token, 'book')} \\
  -H 'Content-Type: application/json' \\${callKey ? `\n  -H '${SECRET_HEADER}: ${callKey}' \\` : ''}
  -d '${JSON.stringify({ date, time, name })}'`
