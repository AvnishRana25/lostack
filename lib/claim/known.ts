/**
 * The words a plain “you're booked” is made of. A statement only counts as a yes if every word in it is here, or is a day, a time or a name.
 * One unexpected word can turn a yes into anything: “booked in theory”, “all set to try again”, “saved your details”. Rather than knowing
 * all of those, the parser knows what a yes looks like, and leaves everything else to a person. So a word belongs here only if it could
 * never change what the statement means.
 */
const KNOWN = new Set(`
a an the this that it its is are am was were be been being has have had having i we you your yours my our us me he she they them there here
and or of for to at on in with by from as into onto under per
booking bookings booked appointment appointments reservation reserved visit slot spot place session consultation checkup check-up cleaning meeting table seat room haircut general initial routine annual dental medical
confirmed confirmation scheduled secured set good go locked finalised finalized down calendar diary books schedule system file record records list
went gone came come through successful successfully made created saved recorded registered active stands still completed complete processed done sorted taken care
all now just already also too indeed officially definitely certainly absolutely really actually completely totally fully both everything thing things so then well okay ok alright right yes yep yeah yup sure correct affirmative bet do does did
name day date time times today tomorrow tonight morning afternoon evening noon midday midnight sharp o'clock am pm next coming upcoming original requested same new exact exactly
see seen find found got get put show shows showing exists look looked looking check checked checking confirm know tell say said told let happy glad pleased great perfect wonderful lovely excellent news
mr mrs ms miss sir madam ma'am maam dear love mate friend dr doctor
moved rescheduled changed switched pushed brought forward shifted instead
office clinic team staff desk side end one single
`.trim().split(/\s+/))

/** “At Mt Sinai”, “with Dr Patel”: where and with whom. A name after “for” or “under” is somebody the booking belongs to, and isn't let through here. */
const PLACE = /\b(?:at|with|by)\s+((?:(?:our|the)\s+)?(?:[A-Z][\w'&.-]*\s*){1,5})/g

/** The first word that isn't accounted for, or null. `rest` is the statement without its day and time, and `spoken` the sentence as it was said. */
export function strangeWord(rest: string, spoken: string, callerName: string): string | null {
  const names = new Set([callerName, ...[...spoken.matchAll(PLACE)].map((m) => m[1]!)].flatMap((name) => name.toLowerCase().split(/[^a-z0-9'-]+/)))
  return rest.split(/[^a-z0-9'-]+/).find((word) => word && !KNOWN.has(word) && !names.has(word)) ?? null
}
