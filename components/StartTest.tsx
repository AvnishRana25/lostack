'use client'

import { useFormStatus } from 'react-dom'
import { startTest } from '@/app/actions'
import type { Setup } from '@/lib/types'

export function StartTest({ label = 'Test your agent', setup, className = 'button' }: { label?: string; setup?: Setup; className?: string }) {
  return (
    <form
      action={(data) => {
        data.set('timezone', Intl.DateTimeFormat().resolvedOptions().timeZone)
        return startTest(data)
      }}
    >
      {setup && Object.entries(setup).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
      <Submit label={label} className={className} />
    </form>
  )
}

function Submit({ label, className }: { label: string; className: string }) {
  const { pending } = useFormStatus()
  return (
    <button className={className} disabled={pending}>
      {pending ? 'Starting…' : label}
    </button>
  )
}
