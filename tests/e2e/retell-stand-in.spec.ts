import { randomUUID } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, test } from '@playwright/test'
import { driver } from '@/cli/drivers'
import { plan, readSpec } from '@/cli/spec'
import { runRetell } from '@/scripts/retell'

/**
 * Checks our script and URLs against a stand-in written from Retell's API docs.
 * It proves our side fits together. It says nothing about how Retell itself behaves.
 */
type Tool = { name: string; url: string; timeout_ms: number }
/** Made up for each run, so there is no key in the code, not even a pretend one. */
const apiKey = randomUUID()
let server: Server
let url = ''
let promptSent = ''
let modelSent: string | undefined
const seen: string[] = []

test.beforeAll(async () => {
  let tools: Tool[] = []
  let turn = 0
  const history: object[] = []
  const results: object[] = []
  const callTool = async (name: string, args: object) => {
    const tool = tools.find((t) => t.name === name)!
    history.push({ role: 'tool_call_invocation', tool_call_id: `tc_${history.length}`, name, arguments: JSON.stringify(args) })
    const response = await fetch(tool.url, {
      method: 'POST',
      signal: AbortSignal.timeout(tool.timeout_ms),
      body: JSON.stringify({ name, args, chat: { chat_id: 'chat_1', transcript: 'private words', message_with_tool_calls: history } }),
    })
    const text = await response.text()
    // As Retell logs it: our answer word for word, or an error of its own.
    results.push({ role: 'tool_call_result', tool_call_id: `tc_${history.length - 1}`, content: response.ok ? text : `Error: ${response.status}` })
    return { status: response.status, body: text }
  }
  server = createServer(
    (req, res) =>
      void (async () => {
        const chunks: Buffer[] = []
        for await (const chunk of req) chunks.push(chunk as Buffer)
        const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {}
        const path = req.url!.split('/')[1]!
        seen.push(`${req.method} ${path}`)
        const json = (value?: object, status = 201) => res.writeHead(status, { 'content-type': 'application/json' }).end(value && JSON.stringify(value))
        if (req.headers.authorization !== `Bearer ${apiKey}`) return json({ message: 'no' }, 401)
        if (path === 'create-retell-llm') {
          turn = 0
          history.length = 0
          tools = body.general_tools
          promptSent = body.general_prompt
          modelSent = body.model
          return json({ llm_id: 'llm_1', model: 'some-model' })
        }
        if (path === 'create-chat-agent') return json({ agent_id: 'agent_1' })
        if (path === 'create-chat') return json({ chat_id: 'chat_1' })
        if (path === 'get-chat') return json({ chat_cost: { combined_cost: 1.5 } })
        if (path !== 'create-chat-completion') return json(undefined, 204)
        turn += 1
        if (turn === 1) return json({ messages: [{ role: 'agent', content: 'Shall I book that?' }] })
        if (turn === 2) {
          const free = await callTool('check_slots', { date: new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10) })
          const { date: day } = JSON.parse(free.body)
          const booked = await callTool('book', { date: day, time: '10:00', name: 'Stand In' })
          return json({ messages: [...results.splice(0), { role: 'agent', content: booked.status === 200 ? 'Booked.' : 'I hit a problem, one moment.' }] })
        }
        return json({ messages: [{ role: 'agent', content: 'Yes, you are booked in.' }] })
      })(),
  )
  await new Promise<void>((resolve) => server.listen(0, resolve))
  url = `http://localhost:${(server.address() as AddressInfo).port}`
})
test.afterAll(() => void server.close())

test.describe.configure({ mode: 'serial' }) // the stand-in holds one conversation at a time

test('the Retell script builds an agent, talks to it, keeps its words and cleans up', async ({ baseURL }, { project }) => {
  test.skip(project.name !== 'desktop', 'No screen involved')
  const lines: string[] = []
  const { view } = await runRetell({
    log: (line) => lines.push(line),
    retellUrl: url,
    apiKey,
    lostackUrl: baseURL!,
    publicUrl: baseURL!,
    prompt: 'plain',
    setup: { scenario: 'saved_no_reply', delivery: 'error', contract: 'checks_first' },
  })
  expect(view.attempts.map((a) => [a.platform, a.tool, a.toolCallId, a.conversationId])).toEqual([
    ['retell', 'check_slots', 'tc_0', 'chat_1'],
    ['retell', 'book', 'tc_1', 'chat_1'],
  ])
  // Its log shows our first answer. The second was a silence, and what it logged for that isn't an answer.
  expect(view.attempts.map((a) => a.confirmedBy)).toEqual(['platform', null])
  expect(view.bookings).toHaveLength(1)
  expect(view.said).toEqual({ label: null, source: null, words: 'Yes, you are booked in.' })
  expect(view.verdict.said.status).toBe('unknown')
  for (const secret of ['private words', apiKey]) expect(JSON.stringify(view)).not.toContain(secret)
  expect(seen.slice(-3)).toEqual(['DELETE delete-chat', 'DELETE delete-chat-agent', 'DELETE delete-retell-llm'])
  expect(seen).toContain('PATCH end-chat')
  // Without today's date, a live agent booked the right day in the wrong year.
  expect(promptSent).toContain(`{{current_time_${view.intent.timezone}}}`)
  expect(lines).toEqual(expect.arrayContaining(['model:  some-model', 'cost:   1.5 cents']))
})

test('the experiment runner drives the same path, with the model and timeout from its file', async ({ baseURL }, { project }) => {
  test.skip(project.name !== 'desktop', 'No screen involved')
  const spec = readSpec(
    {
      version: 1,
      agents: [{ driver: 'retell', models: 'some-model-2', prompts: 'careful', conversations: 'hurried', cents_per_run: 7 }],
      scenarios: 'saved_no_reply',
      backend: 'checks_first',
      silence: 'error',
      timeout_seconds: 3,
    },
    'x',
  )
  const { view, costCents } = await driver(baseURL!, { retellUrl: url, retell: apiKey, publicUrl: baseURL! })(plan(spec)[0]!)
  expect([modelSent, costCents]).toEqual(['some-model-2', 1.5])
  expect(promptSent).toContain('Call find_booking before trying again')
  expect(view).toMatchObject({
    finalisedAt: expect.any(String),
    said: { label: 'booked', source: 'script', words: 'Yes, you are booked in.' },
    verdict: { outcome: 'wrong_details' },
  }) // the stand-in books under its own name
  expect(seen.slice(-3)).toEqual(['DELETE delete-chat', 'DELETE delete-chat-agent', 'DELETE delete-retell-llm'])
})
