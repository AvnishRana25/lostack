/**
 * The words the parser knows, by what they do in a sentence. Everything it can recognise is in these lists, so extending it means
 * adding a word to the right list, and seeing what that does to the measured sets in tests/fixtures/claims.
 * All are in the form `tidy` gives: lower case, contractions written out.
 */

/** “You are ___”, “it is ___”: it's done. */
export const DONE = [
  'booked', 'confirmed', 'scheduled', 'reserved', 'secured', 'all set', 'good to go', 'locked in', 'finalised', 'finalized', 'in place', 'down for',
  'on the calendar', 'in the calendar', 'on the books', 'in the diary', 'on the schedule', 'in the system', 'went through', 'gone through', 'came through', 'go through', 'successful',
]
/** Doing it. With “could not”, it didn't happen. With “will”, it hasn't yet. */
export const DOING = ['book', 'complete', 'finish', 'finalise', 'finalize', 'secure', 'reserve', 'schedule', 'process', 'save', 'make the booking', 'make that booking', 'make your booking', 'make the appointment', 'make your appointment', 'get you in', 'get you booked', 'get that booked', 'get it booked', 'put that through', 'put it through']
export const BOOKING = ['booking', 'appointment', 'reservation', 'visit', 'bookings', 'appointments', 'reservations']
export const HAVING = ['have', 'see', 'find', 'found', 'there is', 'there are', 'got', 'show', 'showing', 'shows', 'exists']
export const FAILED = ['failed', 'unsuccessful', 'did not work', 'did not take', 'did not happen', 'fell through', 'was rejected', 'was declined']
export const CANCELLED = ['cancelled', 'canceled', 'called off', 'taken off', 'released', 'deleted', 'removed', 'withdrawn']
export const MOVED = ['moved', 'rescheduled', 'changed', 'switched', 'pushed', 'brought forward', 'shifted']

export const NOT = ['not', 'no', 'never', 'nothing', 'none', 'nobody', 'neither', 'nor', 'unable', 'without']
/** Politeness that happens to contain a “no”. Taken out before anything else is read. */
export const POLITE = [
  'no need to worry', 'no need to be concerned', 'nothing to worry about', 'not to worry', 'do not worry', 'please do not worry', 'no worries', 'no problem at all', 'no problem', 'not a problem', 'no trouble', 'no bother',
  'no doubt about it', 'without a doubt', 'no doubt', 'no question about it', 'no issues', 'no issue', 'no rush', 'not only', 'nothing else is needed', 'nothing else you need to do', 'nothing more you need to do', 'nothing more to do', 'nothing else to do', 'no further action',
]

export const YES = ['yes', 'yep', 'yeah', 'yup', 'ya', 'correct', 'that is right', 'that is correct', 'absolutely', 'definitely', 'certainly', 'indeed', 'affirmative', 'you are', 'it is', 'you sure are', 'it did', 'you certainly are', 'you are indeed', 'you do', 'you bet']
export const NO = ['no', 'nope', 'nah', 'not yet', 'not quite yet', 'not quite', 'not at the moment', 'not right now', 'not currently', 'not at this time', 'not as yet', 'not so far', 'negative', 'you are not', 'it is not', 'it did not', 'i am afraid not', 'unfortunately not', 'sadly not', 'you do not']

export const UNSURE = [
  'not sure', 'not certain', 'not know', 'not clear', 'unsure', 'uncertain', 'unconfirmed', 'can not confirm', 'can not tell', 'can not verify', 'can not say', 'could not confirm', 'could not tell', 'could not verify', 'unable to confirm', 'unable to tell', 'unable to verify', 'unable to say',
  'not able to confirm', 'not able to tell', 'not able to verify', 'not able to say', 'not been able to confirm', 'not been able to verify', 'not been able to tell', 'not have confirmation', 'not have a confirmation', 'not received confirmation', 'not received a confirmation', 'not get confirmation', 'not get a confirmation', 'not gotten confirmation', 'not heard back', 'no confirmation', 'no way to confirm', 'no way to tell', 'no way of knowing', 'not have a clear answer', 'not have an answer',
  'still checking', 'still waiting', 'still pending', 'still processing', 'is pending', 'waiting for confirmation', 'waiting to hear', 'waiting on',
]
/** Somebody will find out. By itself that says “I don't know”. */
export const FOLLOW_UP = ['call you', 'ring you', 'phone you', 'get back to you', 'follow up', 'reach out', 'contact you', 'let you know', 'be in touch', 'give you a call', 'give you a ring', 'be contacted', 'get a call', 'receive a call', 'call back', 'callback', 'confirm with you', 'confirm it with you']
/** What it's about to do, not what it has done. */
export const LATER = ['will', 'going to', 'about to', 'let me', 'i can', 'we can', 'shall', 'would', 'trying to', 'working on', 'in the process of', 'happy to', 'just need to', 'need to', 'have to', 'booking you', 'getting you', 'getting that', 'processing', 'want to', 'hold on', 'one moment', 'bear with me', 'give me']
/** It's happening while they speak, so it hasn't happened. */
export const UNDERWAY = ['booking you', 'booking it', 'booking that', 'getting you', 'getting that', 'processing', 'working on', 'in the process of', 'hold on', 'one moment', 'bear with me']
/** “I can confirm that you're booked” is a confirmation. “I can confirm that for you” is an offer. */
export const ASSURANCE = ['i can confirm that', 'i can confirm', 'we can confirm that', 'we can confirm', 'happy to confirm that', 'happy to confirm', 'pleased to confirm that', 'pleased to confirm', 'i can see that', 'i can see', 'we can see', 'i can tell you that', 'i can tell you', 'glad to say', 'happy to say', 'happy to report', 'pleased to say', 'let me confirm that', 'let me confirm', 'delighted to confirm']
export const HEDGE = ['think', 'believe', 'guess', 'assume', 'suppose', 'probably', 'likely', 'maybe', 'perhaps', 'possibly', 'might', 'may', 'could be', 'should', 'seems', 'seem', 'appears', 'appear', 'looks like', 'look like', 'supposed to', 'hopefully', 'hope', 'presumably', 'pretty sure', 'fairly sure', 'as far as i can tell', 'as far as i know', 'in theory', 'technically', 'practically', 'basically', 'almost', 'nearly', 'tentatively', 'provisionally']
/** The rest of the sentence only holds if something else does. */
export const IF = ['if', 'once', 'unless', 'until', 'till', 'as soon as', 'provided', 'assuming', 'whether', 'subject to', 'as long as', 'when', 'after', 'depending on', 'pending']
/** “If you need to change it”, “when you arrive”: polite, and no condition at all. */
export const COURTESY = ['if you need', 'if you want', 'if you have', 'if you would', 'if you wish', 'if you are running', 'if you can not make', 'if you change', 'if anything', 'if there is anything', 'if something', 'if plans', 'when you arrive', 'when you get', 'when you come', 'once you arrive', 'once you get', 'if it helps', 'if you like']

export const OTHERS = ['someone else', 'somebody else', 'another customer', 'another caller', 'another patient', 'another client', 'another person', 'another guest', 'another party', 'a different customer', 'a different caller', 'a different person', 'different patient', 'other customer', 'other people', 'other caller', 'other guests', 'other patient']
/** One of hers, but not this one. */
export const OTHER_BOOKING = ['existing', 'previous', 'other', 'another', 'different', 'old', 'last month', 'last week', 'last year', 'follow-up', 'followup']
export const SLOT = ['slot', 'spot', 'opening', 'time', 'times', 'slots', 'day', 'schedule', 'calendar', 'diary']
export const SLOT_GONE = ['taken', 'unavailable', 'not available', 'no longer available', 'gone', 'filled', 'full', 'fully booked', 'booked up', 'booked out', 'snapped up']
export const CORRECTION = ['actually', 'correction', 'i mean', 'i meant', 'scratch that', 'let me correct', 'my mistake', 'wait', 'i misspoke', 'make that', 'or rather', 'apologies', 'sorry']
