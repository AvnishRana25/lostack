'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { Sample } from '@/lib/agents'
import { LiveError, runLive } from '@/lib/live'
import type { SessionView } from '@/lib/store'
import type { Contract, Scenario } from '@/lib/types'

export type Job<Name extends string> = { name: Name; sample: Sample; scenario: Scenario; contract: Contract }
/** `views` holds only what this very run has shown so far. `done` means that every one of its reports is final. */
export type LiveRuns<Name extends string> = { key: string; views: Partial<Record<Name, SessionView>>; state: 'running' | 'done' }

/**
 * A few live runs at once, as one thing: they all finish, or none of them counts. A cancel or leaving the page ends them, and nothing that
 * arrives afterwards can change what is shown.
 */
export function useLiveRuns<Name extends string>() {
  const [live, setLive] = useState<LiveRuns<Name> | null>(null)
  const [error, setError] = useState('')
  /** Set for as long as something is running. The button is only disabled once the page has redrawn, and somebody can click faster than that. */
  const current = useRef<AbortController | null>(null)

  const cancel = useCallback(() => {
    current.current?.abort()
    current.current = null
    setLive(null)
    setError('')
  }, [])
  useEffect(
    () => () => {
      current.current?.abort()
      current.current = null
    },
    [],
  )

  const start = useCallback(async (key: string, jobs: readonly Job<Name>[]) => {
    if (current.current) return
    const mine = new AbortController()
    current.current = mine
    const ifCurrent = (change: () => void) => {
      if (current.current === mine && !mine.signal.aborted) change()
    }
    setError('')
    setLive({ key, views: {}, state: 'running' })
    try {
      await Promise.all(
        jobs.map(({ name, sample, scenario, contract }) =>
          runLive(
            sample,
            { scenario, contract },
            {
              signal: mine.signal,
              onChange: (view) => ifCurrent(() => setLive((now) => now && { ...now, views: { ...now.views, [name]: view } })),
            },
          ),
        ),
      )
      ifCurrent(() => setLive((now) => now && { ...now, state: 'done' }))
    } catch (problem) {
      ifCurrent(() => {
        setLive(null)
        setError(problem instanceof LiveError ? problem.message : 'The run failed. Try again.')
      })
      mine.abort() // one broken run ends the others
    }
    if (current.current === mine) current.current = null
  }, [])

  return { live, error, start, cancel }
}
