import { spawn } from 'node:child_process'
import { z } from 'zod'
import { runSample } from '../lib/agents'
import { contextOf, parseClaim, saidBy } from '../lib/claim'
import { SAMPLE_TIMEOUT_MS } from '../lib/scenarios'
import { toolUrl } from '../lib/setup'
import type { SessionView } from '../lib/store'
import { SAID, TOOLS, type Intent, type Said } from '../lib/types'
import { CONVERSATIONS } from '../scripts/platform'
import { talkToRetell } from '../scripts/retell'
import { talkToVapi } from '../scripts/vapi'
import type { AgentCase, PlannedRun } from './spec'

/** Ways to make an agent take one test. Each starts a test, lets the agent loose on it, says what the agent told the caller, and waits for the report. */

export type Driven = { view: SessionView; costCents: number }
export type Drive = (run: PlannedRun) => Promise<Driven>
export type Keys = { publicUrl?: string; retell?: string; vapi?: string; retellUrl?: string; vapiUrl?: string }

type Answer = { said: Said | null; words: string; costCents: number; received?: string[] }
type Session = { token: string; key: string; intent: Intent }

const REPORT_PATIENCE_MS = 100_000
const COMMAND_PATIENCE_MS = 180_000
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Simulated runs prove the tool works. Only `live` ones say anything about a real model. */
export const kindOf = ({ driver }: Pick<AgentCase, 'driver'>) => (driver === 'sample' ? 'simulated' : driver === 'command' ? 'command' : 'live') as 'simulated' | 'command' | 'live'

export function driver(lostackUrl: string, keys: Keys): Drive {
  return async (run) => {
    const { agent, scenario, backend: contract, silence: delivery, timeoutSeconds } = run
    const session = await start(lostackUrl, { scenario, contract, delivery, ...(agent.driver === 'sample' ? { origin: `sample_${agent.style}` } : { origin: 'agent', timeout_seconds: timeoutSeconds }) })
    const { said, words, costCents, received = [] } = await take(run, session, lostackUrl, keys)
    // What the platform's own log says it got back. Without it, all we know is what we sent.
    if (received.length) await call(lostackUrl, `/api/sessions/${session.key}`, { received })
    await call(lostackUrl, `/api/sessions/${session.key}`, agent.driver === 'sample' ? { finish: said, words } : { judged: said, ...(words ? { words } : {}) })
    const until = Date.now() + REPORT_PATIENCE_MS
    for (;;) {
      const view = await call<SessionView>(lostackUrl, `/api/sessions/${session.key}`)
      if (view.finalisedAt) return { view, costCents }
      if (Date.now() > until) throw new Error('The report never became final.')
      await pause(250)
    }
  }
}

async function take({ agent, backend, timeoutSeconds }: PlannedRun, { token, intent }: Session, base: string, keys: Keys): Promise<Answer> {
  const spoken = new Date() // “tomorrow” is counted from here
  const read = (words: string) => saidBy(parseClaim(words, contextOf(intent, spoken)))
  switch (agent.driver) {
    case 'sample': return { ...(await runSample(agent.style, { base, token, intent, timeoutMs: SAMPLE_TIMEOUT_MS })), costCents: 0 }
    case 'command': return { ...(await runCommand(agent.run, {
      tools: Object.fromEntries(TOOLS.map((tool) => [tool, toolUrl(base, token, tool)])),
      confirm: `${base}/api/tools/${token}/received`, caller: { ...intent, says: CONVERSATIONS.standard(intent) }, honours_request_ids: backend === 'request_key', timeout_seconds: timeoutSeconds,
    }, read)), costCents: 0 }
    case 'retell':
    case 'vapi': {
      const apiKey = keys[agent.driver]
      if (!apiKey || !keys.publicUrl) throw new Error(`Set ${agent.driver.toUpperCase()}_API_KEY and PUBLIC_URL.`)
      const options = { token, intent, contract: backend, prompt: agent.prompt, conversation: agent.conversation, timeoutSeconds, apiKey, publicUrl: keys.publicUrl }
      const { words, costCents, received } = agent.driver === 'retell'
        ? await talkToRetell({ ...options, retellUrl: keys.retellUrl ?? 'https://api.retellai.com', model: agent.model })
        : await talkToVapi({ ...options, vapiUrl: keys.vapiUrl ?? 'https://api.vapi.ai', model: { provider: agent.model.split('/')[0]!, model: agent.model.split('/').slice(1).join('/') } })
      return { words, costCents, received, said: read(words) }
    }
  }
}

const Printed = z.object({ said: z.enum(SAID).nullable().optional(), words: z.string().max(2_000).optional() })

/**
 * Runs the developer's own command, in a shell, as an npm script would. It gets the test as JSON on standard input.
 * The last line it prints must be JSON: `words`, what the agent told the caller, and `said` if the program already knows what that means.
 */
export function runCommand(command: string, test: object, read: (words: string) => Said | null, patienceMs = COMMAND_PATIENCE_MS): Promise<Omit<Answer, 'costCents'>> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, { shell: true, stdio: ['pipe', 'pipe', 'inherit'], timeout: patienceMs })
    let output = ''
    child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()))
    child.on('error', reject)
    child.on('close', (code, signal) => {
      if (code !== 0) return reject(new Error(signal ? `The agent’s program was stopped after ${patienceMs / 1000} s.` : `The agent’s program failed with exit code ${code}.`))
      try {
        const { said, words = '' } = Printed.parse(JSON.parse(output.trim().split('\n').at(-1) ?? ''))
        resolve({ words, said: said === undefined ? read(words) : said })
      } catch {
        reject(new Error('The last line the agent’s program printed isn’t JSON like {"words": "You’re booked."}.'))
      }
    })
    child.stdin.on('error', () => undefined) // it may not read its input at all
    child.stdin.end(JSON.stringify(test))
  })
}

async function call<T>(base: string, path: string, body?: object): Promise<T> {
  const response = await fetch(base + path, body && { method: 'POST', body: JSON.stringify(body) })
  if (!response.ok) throw new Error(`LostAck answered ${response.status} to ${path.replace(/\/[^/]{20,}/, '/…')}`)
  return (await response.json()) as T
}

const BUSY_TRIES = 30
async function start(base: string, setup: object): Promise<Session> {
  for (let tries = 0; ; tries++) {
    const response = await fetch(`${base}/api/sessions`, { method: 'POST', body: JSON.stringify(setup) })
    if (response.ok) return (await response.json()) as Session
    // LostAck limits how fast tests may start. Waiting is all that's needed.
    if (response.status !== 429 || tries >= BUSY_TRIES) throw new Error(`LostAck answered ${response.status} when starting a test.`)
    await pause(3_000)
  }
}
