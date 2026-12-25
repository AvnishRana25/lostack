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
see seen find found got get put show shows showing exists look looked looking check checked checking confirm know say let happy glad pleased great perfect wonderful lovely excellent news
mr mrs ms miss sir madam ma'am maam dear love mate friend dr doctor dentist hygienist nurse practitioner therapist stylist specialist provider physician technician
moved rescheduled changed switched pushed brought forward shifted instead
office clinic team staff desk side end one single
`.trim().split(/\s+/))

/** What people say around a yes, in statements of its own: when to come, what to bring, what will be sent, and goodbye. */
const AROUND = new Set(`
arrive arriving early earlier minutes minute few before beginning start bring card id insurance paperwork documents photo wear parking park
will would can could please if you'd like need want anything else question questions help helping free feel
change changes cancel reschedule contact call calling phone ring text email message reminder remind receive send sent shortly soon later day days week prior ahead
thank thanks patience waiting wait hold holding sorry apologies apologize apologise confusion trouble delay about up
mean meant correction misspoke mistake rather quick quickly double heard worry
give least hours fill form forms beforehand out go way paid holiday holidays christmas welcoming excited nothing went wrong
have nice great good rest weekend evening forward seeing meet welcome bye goodbye take make sure when only any more some also
number reference code details included
`.trim().split(/\s+/))

/** “At Mt Sinai”, “with Dr Patel”, “Dr Chen will see you”: where and with whom. A name after “for” or “under” is somebody the booking belongs to, and isn't let through here. */
const PLACE = /\b(?:at|with|by|Dr\.?|Doctor|Nurse)\s+((?:(?:our|the)\s+)?(?:[A-Z][\w'&.-]*\s*){1,5})/g

/** The first word that isn't accounted for, or null. `rest` is the statement without its day and time, and `spoken` the sentence as it was said. `around`: it isn't the yes itself, but something said with it. */
export function strangeWord(rest: string, spoken: string, callerName: string, around = false): string | null {
  const names = new Set([callerName, ...[...spoken.matchAll(PLACE)].map((m) => m[1]!)].flatMap((name) => name.toLowerCase().split(/[^a-z0-9'-]+/)))
  const reference = /\b(reference|number|code)\b/.test(rest)
  return rest.split(/[^a-z0-9'-]+/).find((word) => word && !(reference && /\d/.test(word)) && !KNOWN.has(word) && !names.has(word) && !(around && (AROUND.has(word) || /^\d+$|^[a-z]{1,4}-?\d{3,}$/.test(word)))) ?? null
}
