'use client'

import { useRouter } from 'next/navigation'
import { useEffect } from 'react'

/** Reloads the report until the last save has finished. */
export function Settling() {
  const router = useRouter()
  useEffect(() => {
    const timer = setInterval(() => router.refresh(), 1000)
    return () => clearInterval(timer)
  }, [router])
  return null
}
