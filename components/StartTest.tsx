'use client'

import { useFormStatus } from 'react-dom'
import { startTest } from '@/app/actions'
import type { Setup } from '@/lib/types'

export function StartTest({ label = 'Test your agent', setup }: { label?: string; setup?: Setup }) {
  return (
    <form
      action={(data) => {
        data.set('timezone', Intl.DateTimeFormat().resolvedOptions().timeZone)
        return startTest(data)
      }}
    >
      {setup && Object.entries(setup).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
      <Submit label={label} />
    </form>
  )
}

function Submit({ label }: { label: string }) {
  const { pending } = useFormStatus()
  return <button className="button" disabled={pending}>{pending ? 'Starting…' : label}</button>
}
