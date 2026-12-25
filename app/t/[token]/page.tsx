import type { Metadata } from 'next'
import { notFound, redirect } from 'next/navigation'
import { connection } from 'next/server'
import { Header } from '@/components/Header'
import { LiveTest } from '@/components/LiveTest'
import { Setup } from '@/components/Setup'
import { curlExample, setupTools } from '@/lib/setup'
import { viewByToken } from '@/lib/store'

export const metadata: Metadata = { title: 'Your test', robots: { index: false }, referrer: 'no-referrer' }

export default async function TestPage({ params }: { params: Promise<{ token: string }> }) {
  await connection()
  const { token } = await params
  const view = await viewByToken(token)
  if (!view) notFound()
  if (view.finishedAt) redirect(`/r/${view.slug}`)

  const base = process.env.APP_URL ?? 'http://localhost:3100'
  return (
    <>
      <Header onYellow />
      <main>
        <LiveTest token={token} initial={view} setupText={<Setup tools={setupTools(base, token, view.setup.contract)} curl={curlExample(base, token, view.intent)} />} />
      </main>
    </>
  )
}
