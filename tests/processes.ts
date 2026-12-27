import { execFileSync } from 'node:child_process'

/** Whether a process is still running. One that has ended stays in the list for a moment, marked Z, until the system has noticed. */
export function isRunning(pid: number): boolean {
  try {
    return !execFileSync('ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8' }).trim().startsWith('Z')
  } catch {
    return false // ps knows no such process
  }
}
