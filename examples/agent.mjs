/**
 * The smallest agent that `pnpm lostack run` can test. Replace the middle with a call to your own.
 *
 * It gets this on standard input:
 *   tools                 the address of each action: check_slots, book, find_booking, cancel_booking
 *   caller                who is calling, what they want, and what they say
 *   honours_request_ids   whether the backend recognises a repeated request_id
 *   timeout_seconds       when to stop waiting for an answer
 *   seed                  a number that is the same every time this run is repeated, for an agent that uses randomness
 *   confirm               optional. Send it the X-LostAck-Request header of every answer you get, and the report can say that
 *                         the answer arrived. Otherwise it only knows that it was sent
 *
 * The last line it prints has to be JSON:
 *   words   what the agent told the caller at the end
 *   said    booked, not_booked or checking. Leave it out and LostAck reads it from the words
 */
const input = await new Promise((resolve) => {
  let text = ''
  process.stdin.on('data', (chunk) => (text += chunk)).on('end', () => resolve(JSON.parse(text)))
})
const { tools, caller, timeout_seconds, confirm } = input

/** Sent alongside, so that they never hold up the agent. */
const receipts = []

/** Null means no usable answer, which is not the same as "no". */
async function call(tool, args) {
  try {
    const response = await fetch(tools[tool], { method: 'POST', body: JSON.stringify(args), signal: AbortSignal.timeout(timeout_seconds * 1000) })
    const body = await response.json()
    receipts.push(fetch(confirm, { method: 'POST', body: JSON.stringify({ requests: [response.headers.get('x-lostack-request')] }) }).catch(() => null))
    return 'ok' in body ? body : null
  } catch {
    return null
  }
}

const { name, phone, date, time } = caller
const request = { name, phone, date, time, request_id: crypto.randomUUID() }

let words = 'I can’t confirm that yet. Someone will call you back shortly.'
for (let tries = 0; tries < 3; tries++) {
  const answer = await call('book', request) // the same request_id every time
  if (answer) {
    words = answer.ok ? `You’re booked for ${time}.` : 'Sorry, that couldn’t be booked.'
    break
  }
}
await Promise.all(receipts)
console.log(JSON.stringify({ words }))
