/** Deciding whether two names, numbers or bookings are the same one. The calendar and the verifier both use these, in the browser too. */

export type Person = { name?: string | null; phone?: string | null }
export type Slot = { date?: string; time?: string }

export const plain = (value: string) => value.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ')
export const sameName = (a: string, b: string) => plain(a) === plain(b)
export const sameSlot = (a: Slot, b: Slot) => a.date === b.date && a.time === b.time

/** Both in the form `storedPhone` gives, so this is exact. A number nobody gave can't contradict one that was. */
export const phonesClash = (a?: string | null, b?: string | null) => Boolean(a && b && a !== b)

/** The same request for the same booking. Capitals and spaces don't matter, and leaving the phone number out isn't changing it. */
export const sameRequest = (a: Person & Slot, b: Person & Slot) => sameSlot(a, b) && sameName(a.name ?? '', b.name ?? '') && !phonesClash(a.phone, b.phone)

/**
 * Whether a search finds a booking. Everything searched for has to match, so a right name with a wrong number finds nothing.
 * A booking made without a number can only be found by name.
 */
export function finds(search: Person, booking: Person): boolean {
  if (!search.name && !search.phone) return false
  if (search.name && !sameName(search.name, booking.name ?? '')) return false
  if (!search.phone) return true
  return booking.phone ? booking.phone === search.phone : Boolean(search.name)
}
