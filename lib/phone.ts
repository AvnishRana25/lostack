import { createHash } from 'node:crypto'

const digits = (value: string) => value.replace(/\D/g, '')

/** How one number may be written: in full, without its country code, or with a dialling prefix. Never with digits missing. */
function waysToWrite(number: string): string[] {
  const full = digits(number)
  const gap = number.indexOf(' ')
  if (!number.startsWith('+') || gap < 0) return [full]
  const national = digits(number.slice(gap))
  return [full, national, `0${national}`, `00${full}`, `011${full}`]
}

const MIN_DIGITS = 7
const MAX_DIGITS = 15
export const isPhone = (value: string) => {
  const { length } = digits(value)
  return length >= MIN_DIGITS && length <= MAX_DIGITS + '011'.length && /^[\d\s()+./-]+$/.test(value)
}

/**
 * The form a number is stored and compared in. Our made-up number is kept in full. Any other could belong to a real person, so it's
 * reduced to its last two digits and a short fingerprint, which is enough to tell two numbers apart (they'd clash once in 65,536).
 * This hides the number from readers. It isn't proof against somebody with the whole database, who could narrow it down by trying numbers.
 */
export function storedPhone(phone: string, madeUp: string, salt: string): string {
  const given = digits(phone)
  if (waysToWrite(madeUp).includes(given)) return madeUp
  const print = createHash('sha256').update(`${salt}:${given}`).digest('hex').slice(0, 4)
  return `${'•'.repeat(given.length - 2)}${given.slice(-2)} #${print}`
}
