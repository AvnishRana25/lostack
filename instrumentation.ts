/** Next.js runs this once, before the server takes its first request. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs' || process.env.NODE_ENV !== 'production') return
  const { startUp } = await import('./lib/startup')
  startUp()
}
