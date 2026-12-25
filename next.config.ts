import type { NextConfig } from 'next'

const HEADERS = {
  // Reports and test pages must not be shown inside someone else's site.
  'Content-Security-Policy': "frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'",
  'Strict-Transport-Security': 'max-age=31536000',
  'X-Content-Type-Options': 'nosniff',
}

const config: NextConfig = {
  devIndicators: false,
  poweredByHeader: false,
  headers: async () => [{ source: '/:path*', headers: Object.entries(HEADERS).map(([key, value]) => ({ key, value })) }],
}
export default config
