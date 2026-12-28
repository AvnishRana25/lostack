import { log } from './log'
import { count, time } from './metrics'

/** What our own small API has in common. The address that agents call is not part of it: that one has to behave like a booking system. */

const problem = (status: number, code: string, error: string, wait?: number) =>
  Response.json({ error, code }, { status, headers: { 'Cache-Control': 'no-store', ...(wait ? { 'Retry-After': String(wait) } : {}) } })

export const badRequest = (error: string) => problem(400, 'bad_request', error)
export const forbidden = (error: string) => problem(403, 'forbidden', error)
export const notFound = (error = 'This test doesn’t exist, or it has been deleted.') => problem(404, 'not_found', error)
export const conflict = (error: string) => problem(409, 'conflict', error)
export const tooMany = (error = 'Too many requests. Wait a minute and try again.') => {
  count('refused.too_many')
  return problem(429, 'too_many', error, 60)
}

/** Times a route, and turns anything unexpected into an answer that says whose fault it is and what to do, without the details. */
export const route =
  <A extends unknown[]>(name: string, handler: (...args: A) => Promise<Response>) =>
  async (...args: A): Promise<Response> => {
    const from = performance.now()
    try {
      return await handler(...args)
    } catch (error) {
      count('failed')
      log.error(`${name}.failed`, error)
      return problem(503, 'unavailable', 'LostAck has a problem right now. It isn’t your agent. Try again in a moment.', 5)
    } finally {
      time(name, performance.now() - from)
    }
  }
