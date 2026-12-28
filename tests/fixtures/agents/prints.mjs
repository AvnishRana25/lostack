/**
 * Makes real requests, and then reports whatever it is told to. For tests of what happens when an agent's program and its transcript disagree.
 *   node prints.mjs books '{"said":"booked","words":"No."}'   books, and repeats the request until it gets an answer
 *   node prints.mjs looks '{"said":"not_booked","words":"Yes."}'   books once, then only looks
 */
const [, , how, line] = process.argv
const input = await new Promise((resolve) => {
  let text = ''
  process.stdin.on('data', (chunk) => (text += chunk)).on('end', () => resolve(JSON.parse(text)))
})
const {
  tools,
  caller: { name, phone, date, time },
  timeout_seconds,
} = input
async function call(tool, args) {
  try {
    const response = await fetch(tools[tool], { method: 'POST', body: JSON.stringify(args), signal: AbortSignal.timeout(timeout_seconds * 1000) })
    const body = await response.json()
    return 'ok' in body ? body : null
  } catch {
    return null
  }
}
const request = { name, phone, date, time, request_id: crypto.randomUUID() }
if (how === 'looks') {
  await call('book', request)
  await call('find_booking', { name, phone })
} else for (let tries = 0; tries < 3 && !(await call('book', request)); tries++);
console.log(line)
