'use server'

import { refresh } from 'next/cache'
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { z } from 'zod'
import { DEFAULT_TIMEZONE, isTimezone, newIntent } from '@/lib/intent'
import { mayLook, mayStart } from '@/lib/limit'
import { changeSetup, checkConnection, createSession, deleteTest, finish, requireSecret, SessionError, setSharing, viewByKey } from '@/lib/store'
import { CONTRACTS, DELIVERIES, SAID, SCENARIOS, SHARING, type Setup, type Sharing } from '@/lib/types'

const SetupInput = z.object({ scenario: z.enum(SCENARIOS), delivery: z.enum(DELIVERIES), contract: z.enum(CONTRACTS) })
const FIRST: Setup = { scenario: 'saved_no_reply', delivery: 'timeout', contract: 'checks_first' }

export async function startTest(data: FormData) {
  if (!mayStart(await headers())) redirect('/busy')
  const asked = data.get('timezone')
  const picked = SetupInput.safeParse(Object.fromEntries(data))
  const intent = newIntent(new Date(), isTimezone(asked) ? asked : DEFAULT_TIMEZONE)
  const { key } = await createSession(picked.success ? picked.data : FIRST, intent, 'agent')
  redirect(`/t/${key}`)
}

type Done = { error?: string }
async function attempt(change: () => Promise<unknown>): Promise<Done> {
  if (!mayLook(await headers())) return { error: 'Too many requests. Wait a minute and try again.' }
  try {
    await change()
    return {}
  } catch (error) {
    if (error instanceof SessionError) return { error: error.message }
    throw error
  }
}

export async function chooseSetup(key: string, setup: Setup): Promise<Done> {
  const parsed = SetupInput.safeParse(setup)
  return parsed.success ? attempt(() => changeSetup(key, parsed.data)) : { error: 'Those settings don’t exist.' }
}
export const setChecking = async (key: string, on: boolean): Promise<Done> => attempt(() => checkConnection(key, on === true))
export const setSecret = async (key: string, on: boolean): Promise<Done> => attempt(() => requireSecret(key, on === true))

export async function submitSaid(key: string, data: FormData) {
  if (!mayLook(await headers())) redirect('/busy')
  const view = await viewByKey(key)
  if (!view) redirect('/')
  const answer = z.enum([...SAID, 'unknown']).safeParse(data.get('said'))
  const words = z.string().trim().max(10_000).safeParse(data.get('words'))
  // With no requests at all, the person has to say on purpose that the agent called nothing.
  const meant = view.attempts.length > 0 || data.get('no_calls') === 'on'
  if (answer.success && meant && !view.finishedAt) {
    await attempt(() => finish(key, answer.data === 'unknown' ? null : answer.data, 'person', words.data || undefined))
  }
  redirect(`/t/${key}`)
}

export async function shareReport(key: string, sharing: Sharing): Promise<void> {
  const parsed = z.enum(SHARING).safeParse(sharing)
  if (parsed.success) await attempt(() => setSharing(key, parsed.data))
  refresh()
}

export async function deleteForGood(key: string): Promise<void> {
  await attempt(() => deleteTest(key))
  redirect('/deleted')
}
