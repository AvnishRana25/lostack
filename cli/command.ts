import { spawn, type ChildProcess } from 'node:child_process'
import { z } from 'zod'
import { SAID } from '../lib/types'

/**
 * Runs a developer's own program for one test, and makes sure that nothing of it is left behind.
 *
 * A command is a shell, with programs under it that can have children of their own. Stopping only the shell leaves the rest running, and
 * waiting for the output to close waits for all of them. So each command gets a process group of its own, the whole group is stopped,
 * and nothing here waits without a limit. A program that starts something in a group of its own (detached) takes it out of our reach. For macOS and Linux: Windows has no process groups.
 */

/** What the program printed last. `said` is missing if it left that to us, and null if it doesn't know. */
const Printed = z.object({ said: z.enum(SAID).nullable().optional(), words: z.string().max(2_000).default('') })
export type Printed = z.infer<typeof Printed>

export type ProgramReason = 'timeout' | 'exit' | 'signal' | 'output' | 'spawn' | 'interrupted'
/** The program broke, or was stopped. That says nothing about how the agent behaves, so it's never a verdict. */
export class ProgramError extends Error {
  constructor(
    readonly reason: ProgramReason,
    message: string,
  ) {
    super(message)
  }
}

/** How long a program may take to end by itself once it's asked to. */
const GRACE_MS = 300
/** How long to wait for the last output after the program has ended, in case a child still holds it open. */
const DRAIN_MS = 250
/** After being killed, a process is gone within milliseconds. If the system can't manage that, we don't wait for it. */
const GONE_MS = 250
const POLL_MS = 10
/** The answer is one line of at most 2,000 letters. */
const KEEP_BYTES = 64 * 1024
const NOT_FOUND = 127

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** The process groups we started and that may still be there. Nothing outside this list is ever signalled. */
const groups = new Set<number>()

/** False if nobody is left in it. A group's number isn't given to anybody else while it has members. */
function signal(group: number, name: NodeJS.Signals | 0): boolean {
  try {
    process.kill(-group, name)
    return true
  } catch {
    return false // gone, or nothing in it that we may signal
  }
}
async function isGone(group: number, withinMs: number): Promise<boolean> {
  for (const until = performance.now() + withinMs; performance.now() < until; await pause(POLL_MS)) if (!signal(group, 0)) return true
  return !signal(group, 0)
}
/** Asks first, so that a program can clean up after itself, and then doesn't ask. */
async function stop(group: number): Promise<void> {
  if (signal(group, 'SIGTERM') && !(await isGone(group, GRACE_MS))) {
    signal(group, 'SIGKILL')
    await isGone(group, GONE_MS)
  }
  groups.delete(group)
}
/** At once, and without asking. For when this process itself is about to end. */
export function stopCommands(): void {
  for (const group of groups) signal(group, 'SIGKILL')
  groups.clear()
}

/** Keeps the end of what is written, and forgets the rest. */
export function tail(limit: number) {
  let kept: Buffer[] = []
  let size = 0
  const joined = () => Buffer.concat(kept)
  return {
    add(chunk: Buffer) {
      kept.push(chunk)
      size += chunk.length
      if (size <= limit * 2) return // not on every chunk, or a slow trickle would copy everything each time
      kept = [Buffer.from(joined().subarray(-limit))]
      size = kept[0]!.length
    },
    bytes: () => size,
    lastLine: () => joined().toString('utf8').trimEnd().split('\n').at(-1) ?? '',
  }
}

/** The program gets the test as JSON on standard input. The last line it prints has to be JSON too. */
export async function runCommand(command: string, test: object, deadlineMs: number, interrupted?: AbortSignal): Promise<Printed> {
  if (interrupted?.aborted) throw new ProgramError('interrupted', 'Stopped before it began.')
  const child = spawn(command, { shell: true, detached: true, stdio: ['pipe', 'pipe', 'inherit'] })
  const output = tail(KEEP_BYTES)
  child.stdout.on('data', output.add)
  child.stdin.on('error', () => undefined) // it may not read its input at all
  child.stdin.end(JSON.stringify(test))

  const group = child.pid
  if (group) groups.add(group)
  let last = ''
  try {
    await ended(child, deadlineMs, interrupted)
    last = output.lastLine() // before stopping its children, which may say goodbye
  } finally {
    // Whatever is still running in the group goes, however the program itself ended.
    if (group) await stop(group)
    child.stdout.destroy()
    child.stdin.destroy()
  }
  try {
    return Printed.parse(JSON.parse(last))
  } catch {
    throw new ProgramError('output', 'The last line the agent’s program printed isn’t JSON like {"words": "You’re booked."}.')
  }
}

/** Resolves when the program has ended well and its output is in. Rejects at the deadline, whatever its children are doing. */
function ended(child: ChildProcess, deadlineMs: number, interrupted?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    let drain: NodeJS.Timeout | undefined
    const settle = (error?: ProgramError) => {
      clearTimeout(deadline)
      clearTimeout(drain)
      interrupted?.removeEventListener('abort', onInterrupt)
      if (error) reject(error)
      else resolve()
    }
    const onInterrupt = () => settle(new ProgramError('interrupted', 'Stopped before it had finished.'))
    const deadline = setTimeout(() => settle(new ProgramError('timeout', `The agent’s program was stopped after ${deadlineMs / 1000} s.`)), deadlineMs)
    interrupted?.addEventListener('abort', onInterrupt, { once: true })
    child.once('error', (error) => settle(new ProgramError('spawn', `The agent’s program couldn’t be started: ${error.message}`)))
    child.once('exit', (code, name) => {
      clearTimeout(deadline) // it ended in time. What follows only waits for its output
      if (name) return settle(new ProgramError('signal', `The agent’s program was ended by ${name}, and not by LostAck.`))
      if (code === NOT_FOUND)
        return settle(
          new ProgramError(
            'exit',
            'The agent’s program, or something it runs, wasn’t found (exit code 127). Check the “run” line, and the folder you started this from.',
          ),
        )
      if (code) return settle(new ProgramError('exit', `The agent’s program failed with exit code ${code}.`))
      drain = setTimeout(settle, DRAIN_MS)
      child.once('close', () => settle())
    })
  })
}
