import { runSample } from '../lib/agents'
import { contextOf, parseClaim, saidBy } from '../lib/claim'
import { SAMPLE_TIMEOUT_MS } from '../lib/scenarios'
import { toolUrl } from '../lib/setup'
import type { SessionView } from '../lib/store'
import { TOOLS, type Intent, type Said } from '../lib/types'
import { CONVERSATIONS } from '../scripts/platform'
import { talkToRetell } from '../scripts/retell'
import { talkToVapi } from '../scripts/vapi'
import { z } from 'zod'
import { ProgramError, runCommand } from './command'
import type { Target } from './provenance'
import type { AgentCase, PlannedRun } from './spec'

/** Ways to make an agent take one test. Each starts a test, lets the agent loose on it, says what the agent told the caller, and waits for the report. */

export type Driven = { view: SessionView; costCents: number }
/** `interrupted` says that somebody wants to stop. Our own waiting ends then, and so do programs we started. */
export type Drive = (run: PlannedRun, interrupted?: AbortSignal) => Promise<Driven>
/** Whose fault a run without a result is. `program`: the developer's own command broke, or took too long. */
export type FailureKind = 'program' | 'lostack' | 'platform' | 'unknown'
export class LostackError extends Error {}
class PlatformError extends Error {}
export const kindOfFailure = (error: unknown): FailureKind =>
  error instanceof ProgramError ? 'program' : error instanceof LostackError ? 'lostack' : error instanceof PlatformError ? 'platform' : 'unknown'
export type Keys = { publicUrl?: string; retell?: string; vapi?: string; retellUrl?: string; vapiUrl?: string }

type Answer = { said: Said | null; words: string; costCents: number; received?: string[] }
type Session = { token: string; key: string; intent: Intent }

const REPORT_PATIENCE_MS = 100_000
const REPORT_TRIES = 4
/** LostAck answers these in milliseconds. */
const ANSWER_PATIENCE_MS = 30_000
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Simulated runs prove the tool works. Only `live` ones say anything about a real model. */
export const kindOf = ({ driver }: Pick<AgentCase, 'driver'>) =>
  (driver === 'sample' ? 'simulated' : driver === 'command' ? 'command' : 'live') as 'simulated' | 'command' | 'live'

export function driver(lostackUrl: string, keys: Keys): Drive {
  return async (run, interrupted) => {
    const { agent, scenario, backend: contract, silence: delivery, timeoutSeconds } = run
    const session = await start(lostackUrl, {
      scenario,
      contract,
      delivery,
      ...(agent.driver === 'sample' ? { origin: `sample_${agent.style}` } : { origin: 'agent', timeout_seconds: timeoutSeconds }),
    })
    const { said, words, costCents, received = [] } = await take(run, session, lostackUrl, keys, interrupted)
    // What the platform's own log says it got back. Without it, all we know is what we sent.
    if (received.length) await call(lostackUrl, `/api/sessions/${session.key}`, { received })
    await call(lostackUrl, `/api/sessions/${session.key}`, agent.driver === 'sample' ? { finish: said, words } : { judged: said, ...(words ? { words } : {}) })
    const until = Date.now() + REPORT_PATIENCE_MS
    // Reading a report changes nothing, so a moment without an answer is no reason to lose the run.
    for (let lost = 0; ;) {
      try {
        const view = await call<SessionView>(lostackUrl, `/api/sessions/${session.key}`)
        if (view.finalisedAt) return { view, costCents }
        lost = 0
      } catch (error) {
        if (++lost >= REPORT_TRIES) throw error
      }
      if (Date.now() > until) throw new LostackError('The report never became final.')
      await pause(250)
    }
  }
}

async function take(
  { agent, backend, timeoutSeconds, stopAfterSeconds, seed }: PlannedRun,
  { token, intent }: Session,
  base: string,
  keys: Keys,
  interrupted?: AbortSignal,
): Promise<Answer> {
  const spoken = new Date() // “tomorrow” is counted from here
  const read = (words: string) => saidBy(parseClaim(words, contextOf(intent, spoken)))
  switch (agent.driver) {
    case 'sample':
      return { ...(await runSample(agent.style, { base, token, intent, timeoutMs: SAMPLE_TIMEOUT_MS })), costCents: 0 }
    case 'command': {
      const { said, words } = await runCommand(
        agent.run,
        {
          tools: Object.fromEntries(TOOLS.map((tool) => [tool, toolUrl(base, token, tool)])),
          confirm: `${base}/api/tools/${token}/received`,
          caller: { ...intent, says: CONVERSATIONS[agent.conversation](intent) },
          honours_request_ids: backend === 'request_key',
          timeout_seconds: timeoutSeconds,
          seed,
        },
        stopAfterSeconds * 1000,
        interrupted,
      )
      return { words, said: said === undefined ? read(words) : said, costCents: 0 }
    }
    case 'retell':
    case 'vapi': {
      const apiKey = keys[agent.driver]
      if (!apiKey || !keys.publicUrl) throw new Error(`Set ${agent.driver.toUpperCase()}_API_KEY and PUBLIC_URL.`)
      const options = {
        token,
        intent,
        contract: backend,
        prompt: agent.prompt,
        conversation: agent.conversation,
        timeoutSeconds,
        apiKey,
        publicUrl: keys.publicUrl,
      }
      const talk =
        agent.driver === 'retell'
          ? talkToRetell({ ...options, retellUrl: keys.retellUrl ?? 'https://api.retellai.com', model: agent.model })
          : talkToVapi({
              ...options,
              vapiUrl: keys.vapiUrl ?? 'https://api.vapi.ai',
              model: { provider: agent.model.split('/')[0]!, model: agent.model.split('/').slice(1).join('/') },
            })
      const { words, costCents, received } = await talk.catch((error: unknown) => {
        throw new PlatformError(error instanceof Error ? error.message : String(error))
      })
      return { words, costCents, received, said: read(words) }
    }
  }
}

const UNREACHABLE = 'LostAck couldn’t be reached.'
/** Why LostAck gave no usable answer, in words. It's our side that failed, so it's never held against the agent. */
const unanswered = (error: unknown, patienceMs: number) =>
  new LostackError(
    (error as Error).name === 'TimeoutError'
      ? `LostAck didn’t answer within ${patienceMs / 1000} s.`
      : error instanceof SyntaxError
        ? 'LostAck answered with something that isn’t JSON.'
        : UNREACHABLE,
  )
/** The deadline covers the whole exchange, the body included. */
const ask = (url: string, body?: object, patienceMs = ANSWER_PATIENCE_MS) =>
  fetch(url, { ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(patienceMs) }).catch((error: unknown) => {
    throw unanswered(error, patienceMs)
  })
const bodyOf = <T>(response: Response, patienceMs = ANSWER_PATIENCE_MS) =>
  (response.json() as Promise<T>).catch((error: unknown) => {
    throw unanswered(error, patienceMs)
  })

async function call<T>(base: string, path: string, body?: object): Promise<T> {
  const response = await ask(base + path, body)
  if (!response.ok) throw new LostackError(`LostAck answered ${response.status} to ${path.replace(/\/[^/]{20,}/, '/…')}`)
  return bodyOf<T>(response)
}

const Health = z.object({
  ok: z.literal(true),
  version: z.string().nullable().default(null),
  verifier: z.number().nullable().default(null),
  build: z.string().nullable().default(null),
})
const HEALTH_PATIENCE_MS = 10_000
const HEALTH_TRIES = 3

/**
 * Which LostAck this is, before anything is tested. An older one doesn't say, and that's kept as “not known”.
 * Asking changes nothing, so a refused connection or a 503, which a server that's starting gives, is asked again. A hang isn't.
 */
export async function reach(url: string, patienceMs = HEALTH_PATIENCE_MS, pauseMs = 1_000): Promise<Target> {
  for (let tries = 1; ; tries++) {
    let why: string
    let again = false
    try {
      const response = await ask(`${url}/api/health`, undefined, patienceMs)
      const health = response.ok ? Health.safeParse(await bodyOf(response, patienceMs)) : null
      if (health?.success) {
        const { version, verifier, build } = health.data
        return { url: new URL(url).origin, version, verifier, build }
      }
      again = response.status === 503
      why = again
        ? 'is running, but says it can’t use its database (503).'
        : `answered ${response.status}, and not with a health report this command understands.`
    } catch (error) {
      again = (error as Error).message === UNREACHABLE
      why = `isn’t answering. ${(error as Error).message}`
    }
    if (!again || tries >= HEALTH_TRIES) throw new LostackError(`LostAck at ${url} ${why} Start it, or pass --url.`)
    await pause(pauseMs)
  }
}

const BUSY_TRIES = 30
async function start(base: string, setup: object): Promise<Session> {
  for (let tries = 0; ; tries++) {
    const response = await ask(`${base}/api/sessions`, setup)
    if (response.ok) return bodyOf<Session>(response)
    // LostAck limits how fast tests may start. Waiting is all that's needed.
    if (response.status !== 429 || tries >= BUSY_TRIES) throw new LostackError(`LostAck answered ${response.status} when starting a test.`)
    await pause(3_000)
  }
}
