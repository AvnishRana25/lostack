import { describe, expect, test } from 'vitest'
import { readRequest, writeResponse } from '@/lib/adapters'
import type { Reply } from '@/lib/types'
import { ASK } from '../helpers'

/** Shapes copied from the request examples in each platform's public docs. Neither has been checked against a live platform. */
const vapi = (id: string, args: unknown) => ({
  message: { type: 'tool-calls', toolCallList: [{ id, type: 'function', function: { name: 'book', arguments: args } }], call: { id: 'call-uuid' } },
})
const retell = {
  name: 'book',
  args: ASK,
  call: {
    call_id: 'Jabr9',
    access_token: 'secret',
    transcript: 'private words',
    transcript_with_tool_calls: [
      { role: 'tool_call_invocation', tool_call_id: 'tc_1', name: 'check_slots', arguments: '{}' },
      { role: 'user', content: 'private words' },
      { role: 'tool_call_invocation', tool_call_id: 'tc_2', name: 'book', arguments: '{}' },
    ],
  },
}
const read = (body: unknown, headers?: Headers) => readRequest(body, 'book', headers)!

describe('reading requests', () => {
  test('Vapi', () =>
    expect(read(vapi('toolu_1', ASK))).toEqual({ platform: 'vapi', conversationId: 'call-uuid', calls: [{ tool: 'book', toolCallId: 'toolu_1', args: ASK }] }))
  test('Vapi with arguments as text', () => expect(read(vapi('t', JSON.stringify(ASK))).calls[0]!.args).toEqual(ASK))
  test('Vapi with broken arguments', () => expect(read(vapi('t', '{oops')).calls[0]).toMatchObject({ args: {}, problem: 'The arguments aren’t valid JSON.' }))
  test('Retell keeps the IDs of the call being made, and drops the transcript and token', () => {
    const incoming = read(retell)
    expect(incoming).toEqual({ platform: 'retell', conversationId: 'Jabr9', calls: [{ tool: 'book', args: ASK, toolCallId: 'tc_2' }] })
    expect(JSON.stringify(incoming)).not.toMatch(/secret|private/)
  })
  test('Retell without a transcript, and from a chat', () => {
    expect(read({ name: 'book', args: ASK, call: { call_id: 'c' } }).calls[0]!.toolCallId).toBeUndefined()
    expect(read({ name: 'book', args: ASK, chat: { chat_id: 'chat_1' } })).toMatchObject({ platform: 'retell', conversationId: 'chat_1' })
  })
  test('Retell with "args only" has no IDs, and is known by its signature', () => {
    expect(read(ASK, new Headers({ 'X-Retell-Signature': 'v=1' }))).toEqual({ platform: 'retell', calls: [{ tool: 'book', args: ASK }] })
  })
  test('plain HTTP', () => expect(read(ASK)).toEqual({ platform: 'http', calls: [{ tool: 'book', args: ASK }] }))
  test.each([null, 'text', 42, []])('%j does not crash', (body) => expect(read(body).platform).toBe('http'))
  test('an ID that is far too long is dropped', () => expect(read(vapi('x'.repeat(500), ASK)).calls[0]!.toolCallId).toBeUndefined())
})

describe('which action a call is for', () => {
  const batch = (...names: (string | undefined)[]) =>
    read({ message: { type: 'tool-calls', toolCallList: names.map((name, i) => ({ id: `t${i}`, function: { name, arguments: {} } })) } }).calls
  test('Vapi: each call goes by its own name, whatever address it was sent to', () => {
    expect(batch('find_booking', 'book', 'check_slots').map((c) => [c.toolCallId, c.tool, c.problem])).toEqual([
      ['t0', 'find_booking', undefined],
      ['t1', 'book', undefined],
      ['t2', 'check_slots', undefined],
    ])
  })
  test('Vapi: a function with a name of your own is the address’s action, alone or repeated', () => {
    expect(batch('makeAppointment', 'makeAppointment').map((c) => [c.tool, c.problem])).toEqual([
      ['book', undefined],
      ['book', undefined],
    ])
    expect(batch(undefined)[0]).toMatchObject({ tool: 'book', problem: undefined })
  })
  test('Vapi: different names together, one of them unknown, is refused rather than guessed', () => {
    const [known, unknown] = batch('book', 'lookItUp')
    expect(known!.problem).toBeUndefined()
    expect(unknown!.problem).toContain('lookItUp')
  })
  test('Vapi: other events are not calls', () => {
    expect(readRequest({ message: { type: 'status-update', status: 'ended' } }, 'book')).toBeNull()
    expect(readRequest({ message: { type: 'end-of-call-report', toolCallList: [] } }, 'book')).toBeNull()
  })
  test('Retell: a function pointed at the wrong address is told so', () => {
    expect(readRequest({ name: 'find_booking', args: {}, call: {} }, 'book')!.calls[0]!.problem).toContain('Check its URL')
    expect(readRequest({ name: 'my_booking_tool', args: {}, call: {} }, 'book')!.calls[0]!.problem).toBeUndefined()
  })
})

describe('writing responses', () => {
  const saved: Reply = { ok: true, booking: { time: '10:00' } }
  const refused: Reply = { ok: false, error: 'slot_taken', message: 'That slot is\nalready booked.' }

  test('Vapi gets a 200 even for a refusal, with a single-line error', () => {
    expect(writeResponse('vapi', [{ toolCallId: 't1', reply: refused, status: 409 }])).toEqual({
      status: 200,
      body: { results: [{ toolCallId: 't1', error: 'That slot is already booked.' }] },
    })
  })
  test('Vapi results are strings', () => {
    const { body } = writeResponse('vapi', [{ toolCallId: 't1', reply: saved, status: 200 }]) as { body: { results: { result: string }[] } }
    expect(JSON.parse(body.results[0]!.result)).toEqual(saved)
  })
  test('other platforms get the real status', () => expect(writeResponse('retell', [{ reply: refused, status: 409 }])).toEqual({ status: 409, body: refused }))
  test('nothing to answer', () => expect(writeResponse('http', []).status).toBe(400))
})
