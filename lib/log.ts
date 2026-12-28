/**
 * One JSON line per event, so a host's log search can follow a test by its internal ID.
 * Never put a token, key, name, phone number, argument or anything an agent said in here.
 */
type Fields = Record<string, string | number | boolean | null | undefined>
const write = (level: 'info' | 'warn' | 'error', event: string, fields: Fields) =>
  console[level](JSON.stringify({ at: new Date().toISOString(), level, event, ...fields }))

/** Database errors quote the values they stumbled over. What is wrong can be told without them, so everything from the first quote to the last one goes. */
const withoutValues = (message: string) => message.replace(/["'`“(].*["'`”)]/, '“…”')
/** The kind of error and where it came from. Of the message only the last line is kept, shortened, and without values from a query. */
const describeError = (error: unknown): Fields => {
  const { name, code, message, stack } = (error ?? {}) as { name?: string; code?: string; message?: string; stack?: string }
  return {
    error: name ?? typeof error,
    code,
    message: message && withoutValues(message.split('\n').findLast((line) => line.trim()) ?? '').slice(0, 200),
    where: stack
      ?.split('\n')
      .find((line) => line.includes('/lib/') || line.includes('/app/'))
      ?.trim(),
  }
}

export const log = {
  info: (event: string, fields: Fields = {}) => write('info', event, fields),
  warn: (event: string, fields: Fields = {}) => write('warn', event, fields),
  error: (event: string, error: unknown, fields: Fields = {}) => write('error', event, { ...fields, ...describeError(error) }),
}
