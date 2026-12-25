'use server'

import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { z } from 'zod'
import { DEFAULT_TIMEZONE, isTimezone, newIntent } from '@/lib/intent'
import { allow, callerOf } from '@/lib/limit'
import { changeSetup, createSession, finish, SessionError, viewByToken } from '@/lib/store'
import { CONTRACTS, DELIVERIES, SAID, SCENARIOS, type Setup } from '@/lib/types'

const SetupInput = z.object({ scenario: z.enum(SCENARIOS), delivery: z.enum(DELIVERIES), contract: z.enum(CONTRACTS) })
const FIRST: Setup = { scenario: 'saved_no_reply', delivery: 'timeout', contract: 'checks_first' }

export async function startTest(data: FormData) {
  if (!allow(`start:${callerOf(await headers())}`, 20, 60_000)) redirect('/busy')
  const asked = data.get('timezone')
  const picked = SetupInput.safeParse(Object.fromEntries(data))
  const intent = newIntent(new Date(), isTimezone(asked) ? asked : DEFAULT_TIMEZONE)
  const { token } = await createSession(picked.success ? picked.data : FIRST, intent, 'agent')
  redirect(`/t/${token}`)
}

export async function chooseSetup(token: string, setup: Setup): Promise<{ error?: string }> {
  const parsed = SetupInput.safeParse(setup)
  if (!parsed.success) return { error: 'Those settings don’t exist.' }
  try {
    await changeSetup(token, parsed.data)
    return {}
  } catch (error) {
    if (error instanceof SessionError) return { error: error.message }
    throw error
  }
}

export async function submitSaid(token: string, data: FormData) {
  const view = await viewByToken(token)
  if (!view) redirect('/')
  const answer = z.enum([...SAID, 'unknown']).safeParse(data.get('said'))
  if (!answer.success || view.attempts.length === 0) redirect(`/t/${token}`)
  if (!view.finishedAt) await finish(token, answer.data === 'unknown' ? null : answer.data, 'person')
  redirect(`/r/${view.slug}`)
}
