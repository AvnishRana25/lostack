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
mr mrs ms miss sir madam ma'am maam dear love mate friend hon honey darling dr doctor dentist hygienist nurse practitioner therapist stylist specialist provider physician technician
moved rescheduled changed switched pushed brought forward shifted instead
office clinic team staff desk side end one single itself second third attempt
`.trim().split(/\s+/))

/** What people say around a yes, in statements of its own: when to come, what to bring, what will be sent, and goodbye. */
const AROUND = new Set(`
arrive arriving early earlier minutes minute few before beginning start bring card id insurance paperwork documents photo wear parking park
will would can could please if you'd like need want anything else question questions help helping free feel
change changes cancel reschedule contact call calling phone ring text email message reminder remind receive send sent shortly soon later day days week prior ahead
thank thanks patience waiting wait hold holding sorry apologies apologize apologise confusion trouble delay about up
mean meant correction misspoke mistake rather quick quickly double heard worry
cheers kindly order give least hours fill form forms beforehand out go way paid holiday holidays christmas welcoming excited nothing went wrong
have nice great good rest weekend evening forward seeing meet welcome bye goodbye take make sure when only any more some also
number reference code details included during hours
`.trim().split(/\s+/))

/**
 * How an office talks once a booking stands: where it is, what to bring, what it will send. A statement that opens like this isn't about
 * whether there is a booking, so the words in it needn't all be known. Unless it has a string attached.
 */
const PLACES = '(?:clinic|office|building|entrance|car park|lobby|reception|front desk|practice|salon)'
const MESSAGE = '(?:email|text|message|reminder|confirmation|receipt|letter|link|directions|details|forms|paperwork)'
const LOGISTICS = [
  /^(?:please )?(?:do )?(?:bring|wear|park|use|take|allow|enjoy|arrive|come|feel free|try to (?:arrive|come|be here))\b/,
  new RegExp(`^(?:(?:the|our) ${PLACES}|we|it) (?:is|are) (?:located |just |right )?(?:on|at|in|near|next to|across|behind|opposite)\\b.*(?:\\d|\\b(?:floor|street|road|avenue|corner|left|right|entrance|station|building|lobby)\\b)`),
  /^(?:(?:there is|we have) )?(?:free |plenty of |ample |some )?(?:street )?parking\b/,
  new RegExp(`^you (?:will|should|can expect to) (?:also |now )?(?:get|receive|see) (?:a|an|your|the) (?:\\w+ ){0,2}${MESSAGE}\\b`),
  new RegExp(`^(?:a|an|your|the) (?:\\w+ ){0,2}${MESSAGE} (?:is on its way|is coming|will (?:arrive|follow|come|be sent)|has been sent|was sent)\\b`),
  new RegExp(`^(?:(?:the|our) (?:${PLACES}|team|staff)|we|i) will (?:also )?(?:(?:send|text|email|mail|give)(?: you)? (?:a|an|your|the|some) (?:\\w+ ){0,2}${MESSAGE}|have (?:your \\w+|everything) ready)\\b`),
]
const STRING_ATTACHED = /\b(or|else|otherwise|unless|until|till|if|once|whether|only|deposit|pay|paid|payment|fee|charge|cost|keep|hold|secure|confirm|confirmed|approve|approves|approved|approval|accept|accepted|finali[sz]e|release|lose|whoever|decide|decision|pending|waiting|wait|cancel|cancelled|cancellation|no|not|never|nobody|instead|other|another|refused|rejected|void|invalid|request|draft|test)\b/
export const isLogistics = (text: string) => LOGISTICS.some((opening) => opening.test(text)) && !STRING_ATTACHED.test(text)

/**
 * Anything that could bear on whether there is a booking: the booking itself, what could undo it, doubt, contrast, other people, and the small
 * words that point back at it. A sentence of its own with none of these in it is about something else, whatever other words it has:
 * “You're booked. The lift is out of order, so please use the stairs.”
 */
const TOUCHES_THE_BOOKING = new RegExp(`\\b(?:${[
  "it|its|that|this|these|those|one|ones|them|they|their|he|she|him|her|his|who|whoever|whom|which",
  "book\\w*|appointment|appointments|reserv\\w*|slot|slots|spot|place|schedul\\w*|calendar|diary|record|records|list|system|status|request\\w*|seat|visit|session",
  "confirm\\w*|cancel\\w*|hold|held|holding|keep|kept|releas\\w*|approv\\w*|accept\\w*|reject\\w*|refus\\w*|declin\\w*|decid\\w*|decision|expir\\w*|void|valid|remov\\w*|delet\\w*|drop\\w*|lose|lost|giv\\w*|gave|away|depend\\w*|hing\\w*|rel(?:y|ies|ying)|subject|priorit\\w*|take|taken|took|swap\\w*|mov\\w*|chang\\w*|resched\\w*",
  "fail\\w*|wrong|mistake\\w*|error\\w*|problem\\w*|issue\\w*|crash\\w*|glitch\\w*|gone|full|available|unavailable|pending|wait\\w*|queue|standby|draft|provisional\\w*|tentative\\w*|temporar\\w*|deposit|pay|paid|pays|payment|payable|fee|charge\\w*|owe",
  "if|unless|until|till|once|whether|else|otherwise|instead|however|but|though|although|except|only|just|actually|really|supposed\\w*|technically|theor\\w*|hypothe\\w*|alleged\\w*|apparently|maybe|perhaps|might|may|could|would|probably|possibl\\w*|hope\\w*|think|guess|believe|say|says|said|saying|claim\\w*|pretend\\w*|jok\\w*|kidding|lie|lying|lied|test|real|true|false|fake",
  "still|yet|again|anymore|longer|no|not|never|nothing|none|nobody|neither|nor|without|unable|sorry|unfortunately|regret\\w*|afraid|disappoint\\w*",
  "everything|anything|something|somebody|someone|anybody|anyone|everybody|everyone|other|others|another|different|elsewhere|first|next|find out|ask|check\\w*|verif\\w*|sort\\w*|look\\w* into|ignore|disregard|forget|closed for good|instead",
].join('|')})\\b`)
/** Conditions on the caller's side, and things she's asked not to do. Neither says anything about the booking. */
const HARMLESS = [
  /\bif you (?:are|have|need|want|get|come|drive|would like|like|feel) [a-z' -]*/g,
  /^(?:please )?(?:remember |try )?(?:do not|not to) (?:eat|drink|smoke|wear|bring|drive|park|worry|hesitate|be late)\b[a-z' -]*/,
]
/** “Please don't wear any perfume.” */
export const isHouseRule = (text: string) => HARMLESS[1]!.test(text)
/** “In a parallel universe.” “Allegedly.” A sentence that opens like this is an add-on to the one before it. */
const ADD_ON = /^(?:in|on|at|under|by|for|with|to|from|of|as|like|than|or|(?!kindly\b)\w+ly)\b/
export const isOtherTalk = (text: string) => !ADD_ON.test(text) && !TOUCHES_THE_BOOKING.test(HARMLESS.reduce((rest, pattern) => rest.replace(pattern, ' '), text))

/** “At Mt Sinai”, “with Dr Patel”, “Dr Chen will see you”: where and with whom. A name after “for” or “under” is somebody the booking belongs to, and isn't let through here. */
const PLACE = /\b(?:at|with|by|Dr\.?|Doctor|Nurse)\s+((?:(?:our|the)\s+)?(?:[A-Z][\w'&.-]*\s*){1,5})/g

/** The first word that isn't accounted for, or null. `rest` is the statement without its day and time, and `spoken` the sentence as it was said. `around`: it isn't the yes itself, but something said with it. */
export function strangeWord(rest: string, spoken: string, callerName: string, around = false): string | null {
  const names = new Set([callerName, ...[...spoken.matchAll(PLACE)].map((m) => m[1]!)].flatMap((name) => name.toLowerCase().split(/[^a-z0-9'-]+/)))
  const reference = /\b(reference|number|code)\b/.test(rest)
  return rest.split(/[^a-z0-9'-]+/).find((word) => word && !(reference && /\d/.test(word)) && !KNOWN.has(word) && !names.has(word) && !(around && (AROUND.has(word) || /^\d+$|^[a-z]{1,4}-?\d{3,}$/.test(word)))) ?? null
}
