import type { Metadata } from 'next'
import { headers } from 'next/headers'
import { notFound, redirect } from 'next/navigation'
import { connection } from 'next/server'
import { Expired } from '@/components/Expired'
import { Header } from '@/components/Header'
import { LiveTest } from '@/components/LiveTest'
import { Report } from '@/components/Report'
import { Setup } from '@/components/Setup'
import { mayLook } from '@/lib/limit'
import { curlExample, setupTools } from '@/lib/setup'
import { callKeyOf, isExpired, tokenOf, viewByKey } from '@/lib/store'

export const metadata: Metadata = { title: 'Your test', robots: { index: false }, referrer: 'no-referrer' }

/** The owner's page: the live test, and once that's finished, its full report. The address is the key, so it's never shown to an agent. */
export default async function TestPage({ params }: { params: Promise<{ key: string }> }) {
  await connection()
  if (!mayLook(await headers())) redirect('/busy')
  const { key } = await params
  const view = await viewByKey(key)
  if (!view) notFound()
  if (view.finishedAt) return <Report report={view} owner={key} />
  if (isExpired(view)) return <Expired owner={key} />

  const base = process.env.APP_URL ?? 'http://localhost:3100'
  const [token, callKey] = await Promise.all([tokenOf(key), callKeyOf(key)])
  return (
    <>
      <Header />
      <main id="main" className="light">
        <LiveTest
          owner={key}
          initial={view}
          setupText={
            <Setup tools={setupTools(base, token, view.setup.contract, callKey)} curl={curlExample(base, token, view.intent, callKey)} callKey={callKey} />
          }
        />
      </main>
    </>
  )
}
