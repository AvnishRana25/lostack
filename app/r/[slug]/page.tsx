import type { Metadata } from 'next'
import { headers } from 'next/headers'
import { notFound, redirect } from 'next/navigation'
import { connection } from 'next/server'
import { cache } from 'react'
import { Report } from '@/components/Report'
import { resultWord } from '@/lib/describe'
import { mayLook } from '@/lib/limit'
import { SCENARIO } from '@/lib/scenarios'
import { viewReport } from '@/lib/store'

/** The title and the page need the same report. It's read once. */
const reportOf = cache(viewReport)

type Props = { params: Promise<{ slug: string }> }

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  await connection()
  const report = await reportOf((await params).slug)
  if (!report) return { title: 'Report not found' }
  return { title: `${resultWord(report.verdict)}: ${SCENARIO[report.setup.scenario].name}`, description: report.verdict.headline, robots: { index: false } }
}

/** What anybody with the link sees. Names, IDs and words are taken out before it gets here, unless the owner chose otherwise. */
export default async function ReportPage({ params }: Props) {
  await connection()
  if (!mayLook(await headers())) redirect('/busy')
  const report = await reportOf((await params).slug)
  if (!report) notFound()
  return <Report report={report} />
}
