/**
 * One JSON line per event, so a host's log search can follow a test by its internal ID.
 * Never put a token, key, name, phone number, argument or anything an agent said in here.
 */
type Fields = Record<string, string | number | boolean | null | undefined>
const write = (level: 'info' | 'warn' | 'error', event: string, fields: Fields) =>
  console[level](JSON.stringify({ at: new Date().toISOString(), level, event, ...fields }))

/** The kind of error and where it came from. The message can hold values from a query, so only its first line is kept, shortened. */
const describeError = (error: unknown): Fields => {
  const { name, code, message, stack } = (error ?? {}) as { name?: string; code?: string; message?: string; stack?: string }
  return { error: name ?? typeof error, code, message: message?.split('\n').findLast((line) => line.trim())?.slice(0, 200), where: stack?.split('\n').find((line) => line.includes('/lib/') || line.includes('/app/'))?.trim() }
}

export const log = {
  info: (event: string, fields: Fields = {}) => write('info', event, fields),
  warn: (event: string, fields: Fields = {}) => write('warn', event, fields),
  error: (event: string, error: unknown, fields: Fields = {}) => write('error', event, { ...fields, ...describeError(error) }),
}
