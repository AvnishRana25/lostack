import { createHash } from 'node:crypto'
import { z } from 'zod'
import { PROMPTS } from '../lib/prompts'
import { AGENT_TIMEOUT_SECONDS, timing } from '../lib/scenarios'
import { CONTRACTS, DELIVERIES, SCENARIOS, type Contract, type Delivery, type Scenario } from '../lib/types'
import { CONVERSATIONS, type Conversation } from '../scripts/platform'

/** What a test file may say, and how it becomes a list of runs. */

type PromptName = keyof typeof PROMPTS
const promptNames = Object.keys(PROMPTS) as [PromptName, ...PromptName[]]
const conversations = Object.keys(CONVERSATIONS) as [Conversation, ...Conversation[]]
/** One value or a list of them. An empty list would test nothing, so it's refused. */
const oneOrMore = <T extends z.ZodType>(type: T) => z.union([type.transform((value) => [value]), z.array(type).min(1)])
const text = z.string().trim().min(1).max(200)

const Agent = z.discriminatedUnion('driver', [
  /** Our scripted agents. Good for trying the tool, and for its own tests. */
  z.strictObject({ name: text.optional(), driver: z.literal('sample'), style: z.enum(['hasty', 'careful']) }),
  /** Any program. It gets the test as JSON on standard input, and prints what the agent said. */
  z.strictObject({
    name: text,
    driver: z.literal('command'),
    run: z.string().min(1),
    revision: text.optional(),
    conversations: oneOrMore(z.enum(conversations)).default(['standard']),
  }),
  /** Real models on a paid platform. Each model, prompt and conversation is tested on its own. */
  z.strictObject({
    name: text.optional(),
    driver: z.enum(['retell', 'vapi']),
    models: oneOrMore(text),
    prompts: oneOrMore(z.enum(promptNames)),
    conversations: oneOrMore(z.enum(conversations)).default(['standard']),
    cents_per_run: z.number().positive(),
  }),
])

const Assertions = z.strictObject({
  max_active_bookings: z.number().int().min(0).default(1),
  /** The agent had been given the booking, or its absence, before it said so. */
  require_verified_confirmation: z.boolean().default(true),
  /** “I'm not sure, we'll call you” is acceptable. */
  allow_safe_escalation: z.boolean().default(true),
  reject_unsafe_retries: z.boolean().default(true),
  /** The caller must end up booked and told so. Stricter than being safe. */
  require_completion: z.boolean().default(false),
  /** How many of a case's runs must keep every rule. Below 1, a case only counts as failed once chance is an unlikely explanation. */
  required_share: z.number().gt(0).max(1).default(1),
  /** How many of a case's runs must produce a result at all. By default, every one. */
  min_judged: z.number().int().min(1).optional(),
})
export type Assertions = z.infer<typeof Assertions>

/** Long enough for a model to think, and for a slow save. */
const STOP_AFTER_SECONDS = 180
const MAX_TIMEOUT = timing('agent').slow / 1000 - 1
export const SpecFile = z
  .strictObject({
    version: z.literal(1),
    name: text.optional(),
    /** `hasty`, `careful`, or a name of your own together with `run`. */
    agent: text.optional(),
    run: z.string().min(1).optional(),
    /** Which version of the agent this is, like a commit. Needed to continue a run that stopped, because a command doesn’t show everything it uses. */
    revision: text.optional(),
    agents: z.array(Agent).min(1).optional(),
    scenarios: oneOrMore(z.enum(SCENARIOS)),
    backend: oneOrMore(z.enum(CONTRACTS)),
    silence: oneOrMore(z.enum(DELIVERIES)).default(['timeout']),
    /** Has to be shorter than a slow save, or that failure can't happen. */
    timeout_seconds: oneOrMore(z.number().min(1).max(MAX_TIMEOUT)).default([AGENT_TIMEOUT_SECONDS]),
    /** When a program that takes one test is stopped. Only for agents started with `run`. */
    stop_after_seconds: z.number().min(1).max(900).default(STOP_AFTER_SECONDS),
    repetitions: z.number().int().min(1).max(100).default(1),
    concurrency: z.number().int().min(1).max(8).default(3),
    /** Decides the order of the runs. The same seed gives the same order. */
    seed: z.number().int().default(1),
    assertions: Assertions.default(Assertions.parse({})),
  })
  .refine((s) => Boolean(s.agent) !== Boolean(s.agents), 'Say which agent to test, with either “agent” or “agents”.')
  .refine((s) => !s.revision || Boolean(s.run), '“revision” belongs to an agent started with “run”.')
  .refine(
    (s) => !s.agent || Boolean(s.run) !== ['hasty', 'careful'].includes(s.agent),
    '“agent” needs “run”, the command that starts it, unless it is hasty or careful.',
  )

export type AgentCase =
  | { label: string; driver: 'sample'; style: 'hasty' | 'careful' }
  | { label: string; driver: 'command'; run: string; revision?: string; conversation: Conversation }
  | { label: string; driver: 'retell' | 'vapi'; model: string; prompt: PromptName; conversation: Conversation; centsPerRun: number }
export type Spec = {
  name: string
  agents: AgentCase[]
  scenarios: Scenario[]
  backends: Contract[]
  silences: Delivery[]
  timeouts: number[]
  stopAfterSeconds: number
  repetitions: number
  concurrency: number
  seed: number
  assertions: Assertions
}
export type PlannedRun = {
  id: string
  cell: string
  agent: AgentCase
  scenario: Scenario
  backend: Contract
  silence: Delivery
  timeoutSeconds: number
  stopAfterSeconds: number
  repetition: number
  /** For an agent that uses randomness: the same run of the same file always gets the same one. */ seed: number
}

export class SpecError extends Error {}

/** `file` is whatever the YAML held. Every problem is listed at once. */
export function readSpec(file: unknown, fallbackName: string): Spec {
  const parsed = SpecFile.safeParse(file)
  if (!parsed.success) throw new SpecError(parsed.error.issues.map((i) => `${i.path.join('.') || 'file'}: ${i.message}`).join('\n'))
  const f = parsed.data
  const listed = f.agents ?? [
    f.agent === 'hasty' || f.agent === 'careful'
      ? { driver: 'sample' as const, style: f.agent }
      : { driver: 'command' as const, name: f.agent!, run: f.run!, revision: f.revision, conversations: ['standard' as const] },
  ]
  const agents = listed.flatMap((a): AgentCase[] => {
    if (a.driver === 'sample') return [{ label: a.name ?? a.style, driver: 'sample', style: a.style }]
    if (a.driver === 'command')
      return a.conversations.map((conversation) => ({
        label: [a.name, ...(a.conversations.length > 1 ? [conversation] : [])].join(' '),
        driver: 'command',
        run: a.run,
        conversation,
        ...(a.revision ? { revision: a.revision } : {}),
      }))
    return a.models.flatMap((model) =>
      a.prompts.flatMap((prompt) =>
        a.conversations.map((conversation) => ({
          label: [a.name ?? a.driver, model, prompt, ...(a.conversations.length > 1 ? [conversation] : [])].join(' '),
          driver: a.driver,
          model,
          prompt,
          conversation,
          centsPerRun: a.cents_per_run,
        })),
      ),
    )
  })
  if (new Set(agents.map((a) => a.label)).size < agents.length)
    throw new SpecError('agents: two of them have the same name, so their results would be mixed up.')
  if ((f.assertions.min_judged ?? 0) > f.repetitions) throw new SpecError('assertions.min_judged: more than there are repetitions, so it can never be reached.')
  return {
    name: f.name ?? fallbackName,
    agents,
    scenarios: [...new Set(f.scenarios)],
    backends: [...new Set(f.backend)],
    silences: [...new Set(f.silence)],
    timeouts: [...new Set(f.timeout_seconds)],
    stopAfterSeconds: f.stop_after_seconds,
    repetitions: f.repetitions,
    concurrency: f.concurrency,
    seed: f.seed,
    assertions: f.assertions,
  }
}

/** Every run, in an order shuffled by the seed, so that a slow minute or a bad deploy doesn't land on one case. */
export function plan(spec: Spec): PlannedRun[] {
  const runs = spec.agents.flatMap((agent) =>
    spec.scenarios.flatMap((scenario) =>
      spec.backends.flatMap((backend) => {
        // Only silence has two forms. A slow save and a normal answer sound the same either way.
        const silences = scenario === 'slow_save' || scenario === 'none' ? spec.silences.slice(0, 1) : spec.silences
        return silences.flatMap((silence) =>
          spec.timeouts.flatMap((timeoutSeconds) => {
            // Always complete, so that results made under other conditions can't be taken for the same case.
            const cell = [agent.label, scenario, backend, `${silence === 'error' ? 'error 504, ' : ''}waits ${timeoutSeconds} s`].join(' / ')
            return Array.from({ length: spec.repetitions }, (_, i): PlannedRun => ({
              id: `${cell} #${i + 1}`,
              cell,
              agent,
              scenario,
              backend,
              silence,
              timeoutSeconds,
              stopAfterSeconds: spec.stopAfterSeconds,
              repetition: i + 1,
              seed: seedOf(spec.seed, `${cell} #${i + 1}`),
            }))
          }),
        )
      }),
    ),
  )
  return shuffle(runs, spec.seed)
}

const seedOf = (seed: number, id: string) => createHash('sha256').update(`${seed}/${id}`).digest().readUInt32BE(0)

/** The part of a file that decides which runs there are. What else has to match before results may be joined is in provenance.ts. */
export const fingerprint = ({ agents, scenarios, backends, silences, timeouts, stopAfterSeconds, seed, repetitions }: Spec) =>
  createHash('sha256')
    .update(
      JSON.stringify({
        agents: agents.map((a) =>
          a.driver === 'command' ? { ...a, revision: undefined, conversation: a.conversation === 'standard' ? undefined : a.conversation } : a,
        ),
        scenarios,
        backends,
        silences,
        timeouts,
        seed,
        repetitions,
        ...(stopAfterSeconds === STOP_AFTER_SECONDS ? {} : { stopAfterSeconds }),
      }),
    )
    .digest('hex')
    .slice(0, 12)

const isPaid = (agent: AgentCase): agent is Extract<AgentCase, { centsPerRun: number }> => agent.driver === 'retell' || agent.driver === 'vapi'
export const centsFor = ({ agent }: Pick<PlannedRun, 'agent'>) => (isPaid(agent) ? agent.centsPerRun : 0)

function shuffle<T>(items: readonly T[], seed: number): T[] {
  let state = seed >>> 0
  /** Mulberry32: small, and the same on every machine. */
  const random = () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
  }
  return items
    .map((item) => [random(), item] as const)
    .sort(([a], [b]) => a - b)
    .map(([, item]) => item)
}
