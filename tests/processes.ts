import { spawnSync } from 'node:child_process'

/** Whether a process is still running. One that has ended stays in the list for a moment, marked Z, until the system has noticed. */
export function isRunning(pid: number): boolean {
  const { status, stdout, error } = spawnSync('ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8' })
  // Without ps nothing can be said, and “not running” would let every test here pass.
  if (error) throw new Error(`These tests need the program “ps”: ${error.message}`)
  return status === 0 && !stdout.trim().startsWith('Z')
}
