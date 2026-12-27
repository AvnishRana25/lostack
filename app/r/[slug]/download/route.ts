import { notFound, route, tooMany } from '@/lib/api'
import { mayLook } from '@/lib/limit'
import { toJson, toMarkdown } from '@/lib/report'
import { viewReport } from '@/lib/store'

/** The same view the shared page shows, so it's redacted in the same way. */
export const GET = route('reports.download', async (request: Request, { params }: { params: Promise<{ slug: string }> }) => {
  if (!mayLook(request.headers)) return tooMany()
  const { slug } = await params
  const report = await viewReport(slug)
  if (!report?.finalisedAt) return notFound('There’s no finished report here.')
  const json = new URL(request.url).searchParams.get('as') === 'json'
  return new Response(json ? `${JSON.stringify(toJson(report), null, 2)}\n` : toMarkdown(report), {
    headers: {
      'Content-Type': json ? 'application/json' : 'text/markdown; charset=utf-8',
      'Content-Disposition': `attachment; filename="lostack-report.${json ? 'json' : 'md'}"`,
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex',
    },
  })
})
