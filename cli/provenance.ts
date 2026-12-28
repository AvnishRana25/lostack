import { createHash } from 'node:crypto'
import { readdir, readFile, stat } from 'node:fs/promises'
import { basename, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import pkg from '../package.json' with { type: 'json' }
import { PROMPTS } from '../lib/prompts'
import { CONVERSATIONS, type Conversation } from '../scripts/platform'
import { fingerprint, type AgentCase, type Spec } from './spec'

/**
 * What produced a set of results. Two sets can only be joined if all of it is the same.
 * A digest proves that the thing it covers changed or didn't, and nothing more. For somebody's own program we only see the files its
 * command names, not what they import or call, so that is never treated as proof that the agent is the same. Only its owner's `revision` is.
 */
export type AgentIdentity = {
  label: string
  driver: AgentCase['driver']
  /** Digest of the command. Never the command itself: people put keys in those. */
  command?: string
  /** Files the command names, and their digests. */
  files?: Record<string, string>
  /** The owner's own name for this version, like a commit. */
  revision?: string | null
  /** As asked for. Platforms don't say which snapshot of a model answered. */
  model?: string
  prompt?: { name: string; digest: string }
  conversation?: { name: string; digest: string }
}
export type Provenance = {
  spec: string
  policy: string
  agents: AgentIdentity[]
  /** `build` is the exact one that was running. Version numbers don't change with every edit. */
  target: { url: string; version: string | null; verifier: number | null; build: string | null }
  /** Addresses that stand in for the real Retell or Vapi, if any. */
  platforms?: Record<string, string>
  lostack: { version: string; code: string }
  /** Digest of the lock file in the folder it was started from, if there is one. */
  dependencies: string | null
  node: string
}
export type Target = Provenance['target']

const digest = (text: string | Buffer) => createHash('sha256').update(text).digest('hex').slice(0, 16)
const LOCK_FILES = ['pnpm-lock.yaml', 'package-lock.json', 'yarn.lock', 'bun.lock', 'uv.lock', 'poetry.lock', 'requirements.txt']
const MOST_BYTES = 5_000_000
/** Somebody made up, only so that what the caller says can be compared as text. */
const ANYONE = { name: 'Priya Nair', phone: '+15555550100', date: '2026-12-28', time: '10:00', timezone: 'America/New_York' }

export async function identify(
  spec: Spec,
  target: Target,
  { revision, platforms, cwd = process.cwd() }: { revision?: string; platforms?: Record<string, string>; cwd?: string } = {},
): Promise<Provenance> {
  const locks = await Promise.all(LOCK_FILES.map((name) => readFile(join(cwd, name)).catch(() => null)))
  const lock = locks.find((content) => content !== null)
  return {
    spec: fingerprint(spec),
    policy: digest(JSON.stringify(spec.assertions)),
    agents: await Promise.all(spec.agents.map((a) => identifyAgent(a, cwd, revision))),
    target,
    ...(platforms && Object.keys(platforms).length ? { platforms } : {}),
    lostack: { version: pkg.version, code: await ownCode() },
    dependencies: lock ? digest(lock) : null,
    node: process.versions.node,
  }
}

const said = (name: Conversation) => ({ name, digest: digest(CONVERSATIONS[name](ANYONE).join('\n')) })

async function identifyAgent(agent: AgentCase, cwd: string, revision?: string): Promise<AgentIdentity> {
  const { label, driver } = agent
  if (driver === 'sample') return { label, driver }
  if (driver === 'command')
    return {
      label,
      driver,
      command: digest(agent.run),
      files: await filesIn(agent.run, cwd),
      revision: revision ?? agent.revision ?? null,
      conversation: said(agent.conversation),
    }
  return {
    label,
    driver,
    model: agent.model,
    prompt: { name: agent.prompt, digest: digest(PROMPTS[agent.prompt]) },
    conversation: said(agent.conversation),
  }
}

/** “node agent.mjs --fast” names one file. A program found on the PATH, like node itself, isn't looked up. */
async function filesIn(command: string, cwd: string): Promise<Record<string, string>> {
  const words = [
    ...new Set(
      command
        .split(/[\s;|&<>()]+/)
        .map((word) => word.replace(/^['"]|['"]$/g, ''))
        .filter(Boolean),
    ),
  ]
  const found = await Promise.all(
    words.map(async (word) => {
      const path = resolve(cwd, word)
      const info = await stat(path).catch(() => null)
      if (!info?.isFile() || info.size > MOST_BYTES) return null
      const inside = relative(cwd, path)
      return [inside.startsWith('..') || isAbsolute(inside) ? basename(path) : inside, digest(await readFile(path))] as const
    }),
  )
  return Object.fromEntries(found.filter((entry) => entry !== null))
}

/** The code that drives the agents and measures the runs, so that a change to it can't go unnoticed either. */
async function ownCode(): Promise<string> {
  const root = fileURLToPath(new URL('..', import.meta.url))
  const folders = await Promise.all(
    ['cli', 'lib', 'scripts'].map(async (folder) => (await readdir(join(root, folder), { recursive: true })).map((name) => join(folder, name))),
  )
  const paths = folders
    .flat()
    .filter((path) => path.endsWith('.ts'))
    .sort()
  const contents = await Promise.all(paths.map((path) => readFile(join(root, path))))
  return digest(contents.map((content, i) => `${paths[i]}:${digest(content)}`).join('\n'))
}

/** Everything that has changed, in words. Something that can't be compared counts as changed. An empty list means that results may be joined. */
export function differences(before: Provenance, now: Provenance): string[] {
  const say = (changed: boolean, what: string) => (changed ? [what] : [])
  const agents = now.agents.flatMap((agent) => {
    const old = before.agents.find((a) => a.label === agent.label)
    if (!old) return [`the agent “${agent.label}” is new`]
    const files = [...new Set([...Object.keys(old.files ?? {}), ...Object.keys(agent.files ?? {})])].filter((name) => old.files?.[name] !== agent.files?.[name])
    return [
      ...say(old.command !== agent.command, `the command that starts “${agent.label}” changed`),
      ...files.map((name) => `${name}, which “${agent.label}” runs, changed`),
      ...(agent.driver === 'command' && (!old.revision || !agent.revision)
        ? [
            `nobody has said which version of “${agent.label}” this is. Its command doesn’t show everything it uses, so give it a “revision” in the file, or pass --revision, both when starting and when continuing`,
          ]
        : say(old.revision !== agent.revision, `“${agent.label}” is now revision ${agent.revision}, and was ${old.revision}`)),
      ...say(old.model !== agent.model, `the model of “${agent.label}” changed`),
      ...say(old.prompt?.digest !== agent.prompt?.digest, `the prompt of “${agent.label}” changed`),
      ...say(old.conversation?.digest !== agent.conversation?.digest, `what the caller says to “${agent.label}” changed`),
    ]
  })
  return [
    ...say(before.spec !== now.spec, 'the test file asks for other runs'),
    ...say(before.policy !== now.policy, 'the assertions changed'),
    ...agents,
    ...say(before.target.url !== now.target.url, `it was testing against ${before.target.url}, not ${now.target.url}`),
    ...(before.target.verifier === null || now.target.verifier === null
      ? ['LostAck doesn’t say which version of its rules it uses']
      : say(
          before.target.verifier !== now.target.verifier,
          `LostAck judged by version ${before.target.verifier} of its rules, and now uses ${now.target.verifier}`,
        )),
    ...say(
      before.target.version !== now.target.version,
      `the LostAck being tested against was version ${before.target.version}, and is now ${now.target.version}`,
    ),
    ...say(before.target.build !== now.target.build, 'the LostAck being tested against is another build'),
    ...['retell', 'vapi'].flatMap((name) => say(before.platforms?.[name] !== now.platforms?.[name], `it talked to another address for ${name}`)),
    ...say(before.lostack.code !== now.lostack.code, 'LostAck’s own command has changed'),
    ...say(before.dependencies !== now.dependencies, 'the installed packages changed (lock file)'),
    ...say(before.node.split('.')[0] !== now.node.split('.')[0], `Node was ${before.node}, and is now ${now.node}`),
  ]
}
