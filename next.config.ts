import { execFileSync } from 'node:child_process'
import type { NextConfig } from 'next'

const isProduction = process.env.NODE_ENV === 'production'
const CONTENT = [
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "object-src 'none'",
  "form-action 'self'", // reports and test pages must not be shown inside someone else's site
  // Everything comes from us. Next.js puts small scripts into the page itself, so those have to be allowed. Development needs more than this.
  ...(isProduction
    ? ["default-src 'self'", "script-src 'self' 'unsafe-inline'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:", "connect-src 'self'"]
    : []),
]
const HEADERS = {
  'Content-Security-Policy': CONTENT.join('; '),
  'Strict-Transport-Security': 'max-age=31536000',
  'X-Content-Type-Options': 'nosniff',
  // A test's address is its key, so other sites only ever learn which site somebody came from. The test page itself sends nothing.
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
}

/** Which commit is being built. A host that only gets the files has to be told, with LOSTACK_COMMIT. Changes that aren't committed have no commit. */
function commit(): string {
  const given = process.env.LOSTACK_COMMIT || process.env.RAILWAY_GIT_COMMIT_SHA
  if (given) return given
  const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  try {
    return git('status', '--porcelain') ? '' : git('rev-parse', 'HEAD')
  } catch {
    return '' // no git here
  }
}

const config: NextConfig = {
  devIndicators: false,
  poweredByHeader: false,
  env: { LOSTACK_COMMIT: commit() },
  headers: async () => [{ source: '/:path*', headers: Object.entries(HEADERS).map(([key, value]) => ({ key, value })) }],
}
export default config
