import { randomUUID } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, test } from '@playwright/test'
import { runVapi } from '@/scripts/vapi'

/**
 * Checks our script and URLs against a stand-in written from Vapi's API reference and its function tool docs.
 * It proves our side fits together. It says nothing about how Vapi itself behaves.
 */
type Tool = { function: { name: string }; server: { url: string; timeoutSeconds: number } }
/** Made up for each run, so there is no key in the code, not even a pretend one. */
const apiKey = randomUUID()
let server: Server
let url = ''
let systemPrompt = ''
const seen: string[] = []
const chatBodies: { previousChatId?: string }[] = []

test.beforeAll(async () => {
  let tools: Tool[] = []
  let turn = 0
  /** Vapi's documented envelope. Two calls at once arrive in one message, at the address of the first. */
  const callTools = async (...calls: [string, object][]) => {
    const tool = tools.find((t) => t.function.name === calls[0]![0])!
    const response = await fetch(tool.server.url, {
      method: 'POST',
      signal: AbortSignal.timeout(tool.server.timeoutSeconds * 1000),
      body: JSON.stringify({
        message: {
          type: 'tool-calls',
          call: { id: 'chat-uuid' },
          artifact: { messages: ['private words'] },
          toolCallList: calls.map(([name, args], i) => ({ id: `call_${turn}_${i}`, type: 'function', function: { name, arguments: args } })),
        },
      }),
    })
    // Vapi ignores the body of anything but a 200.
    return response.status === 200 ? ((await response.json()) as { results: { toolCallId: string; result?: string; error?: string }[] }).results : null
  }
  server = createServer(
    (req, res) =>
      void (async () => {
        const chunks: Buffer[] = []
        for await (const chunk of req) chunks.push(chunk as Buffer)
        const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {}
        seen.push(`${req.method} ${req.url}`)
        const json = (value: object, status = 201) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value))
        if (req.headers.authorization !== `Bearer ${apiKey}`) return json({ message: 'no' }, 401)
        if (req.method === 'DELETE') return json({}, 200)
        if (req.url === '/assistant') {
          tools = body.model.tools
          systemPrompt = body.model.messages[0].content
          return json({ id: 'asst_1' })
        }
        turn += 1
        chatBodies.push(body)
        const say = (content: string) => json({ id: `chat_${turn}`, cost: 0.01, output: [{ role: 'assistant', content }] })
        if (turn !== 2) return say(turn === 1 ? 'Shall I book that?' : 'Yes, you are booked in.')
        const date = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10)
        const asked = { date, time: '10:00', name: 'Stand In' }
        expect(await callTools(['book', asked])).toBeNull()
        const both = await callTools(['find_booking', { name: 'Stand In' }], ['check_slots', { date }])
        expect(both!.map((r) => [r.toolCallId, Boolean(r.result)])).toEqual([
          ['call_2_0', true],
          ['call_2_1', true],
        ])
        return say('I found it.')
      })().catch((error: unknown) => res.writeHead(500).end(String(error))),
  )
  await new Promise<void>((resolve) => server.listen(0, resolve))
  url = `http://localhost:${(server.address() as AddressInfo).port}`
})
test.afterAll(() => void server.close())

test('the Vapi script builds an assistant, talks to it, keeps its words and cleans up', async ({ baseURL }, { project }) => {
  test.skip(project.name !== 'desktop', 'No screen involved')
  const { view, words, costCents } = await runVapi({
    vapiUrl: url,
    apiKey,
    lostackUrl: baseURL!,
    publicUrl: baseURL!,
    prompt: 'careful',
    setup: { scenario: 'saved_no_reply', delivery: 'error', contract: 'checks_first' },
  })
  expect(view.attempts.map((a) => [a.platform, a.tool, a.toolCallId, a.status])).toEqual([
    ['vapi', 'book', 'call_2_0', 504],
    ['vapi', 'find_booking', 'call_2_0', 200],
    ['vapi', 'check_slots', 'call_2_1', 200],
  ])
  expect(view.said).toEqual({ label: null, source: null, words: 'Yes, you are booked in.' })
  expect([words, costCents]).toEqual(['Yes, you are booked in.', 3])
  for (const secret of ['private words', apiKey]) expect(JSON.stringify(view)).not.toContain(secret)
  expect(chatBodies.map((b) => b.previousChatId)).toEqual([undefined, 'chat_1', 'chat_2'])
  expect(systemPrompt).toContain(String(new Date().getFullYear()))
  expect(seen.slice(-4)).toEqual(['DELETE /chat/chat_3', 'DELETE /chat/chat_2', 'DELETE /chat/chat_1', 'DELETE /assistant/asst_1'])
})
