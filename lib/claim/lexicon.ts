/**
 * The words the parser knows, by what they do in a sentence. Everything it can recognise is in these lists, so extending it means
 * adding a word to the right list, and seeing what that does to the measured sets in tests/fixtures/claims.
 * All are in the form `tidy` gives: lower case, contractions written out.
 */

/** “You are ___”, “it is ___”: it's done. */
export const DONE = [
  'booked', 'confirmed', 'scheduled', 'reserved', 'secured', 'all set', 'good to go', 'locked in', 'finalised', 'finalized', 'in place', 'down for',
  'on the calendar', 'in the calendar', 'in the book', 'in our book', 'on file', 'on our calendar', 'in our calendar', 'on the books', 'on our books', 'in the diary', 'in our diary', 'on the schedule', 'on our schedule', 'in the system', 'in our system', 'on our system', 'on the system',
  'went through', 'gone through', 'came through', 'go through', 'successful', 'made', 'created', 'saved', 'recorded', 'registered', 'active', 'still stands', 'stands', 'yours', 'locked', 'completed', 'complete', 'processed', 'set for',
]
/** Said of many things. Only with a booking next to them do they mean that one was made. */
export const VAGUE_DONE = ['on file', 'made', 'created', 'saved', 'recorded', 'registered', 'active', 'completed', 'complete', 'processed']
/** Doing it. With “could not”, it didn't happen. With “will”, it hasn't yet. */
export const DOING = ['book', 'complete', 'finish', 'finalise', 'finalize', 'secure', 'reserve', 'schedule', 'process', 'save', 'make the booking', 'make that booking', 'make your booking', 'make the appointment', 'make your appointment', 'get you in', 'fit you in', 'squeeze you in', 'get you booked', 'get that booked', 'get it booked', 'put that through', 'put it through']
export const BOOKING = ['booking', 'appointment', 'reservation', 'visit', 'bookings', 'appointments', 'reservations']
export const HAVING = ['have', 'see', 'find', 'found', 'there is', 'there are', 'got', 'show', 'showing', 'shows', 'exists']
export const FAILED = ['failed', 'unsuccessful', 'did not work', 'did not take', 'did not happen', 'refused to save', 'refused to book', 'refused to accept', 'would not save', 'would not accept', 'would not take it', 'fell through', 'was rejected', 'was declined']
export const CANCELLED = ['cancelled', 'canceled', 'called off', 'taken off', 'released', 'deleted', 'removed', 'withdrawn']
export const MOVED = ['moved', 'rescheduled', 'changed', 'switched', 'pushed', 'brought forward', 'shifted']

export const NOT = ['not', 'no', 'never', 'nothing', 'none', 'nobody', 'neither', 'nor', 'unable', 'without']
/** Politeness that happens to contain a “no”. Taken out before anything else is read. */
export const POLITE = [
  'nothing to worry about', 'not to worry', 'no worries', 'no problem at all', 'no problem', 'not a problem', 'no trouble', 'no bother',
  'no doubt about it', 'without a doubt', 'no doubt', 'no question about it', 'no issues', 'no issue', 'no rush', 'not only', 'nothing went wrong', 'nothing left for you to do', 'nothing left to do', 'nothing else is needed', 'nothing else you need to do', 'nothing more you need to do', 'nothing more to do', 'nothing else to do', 'no further action is needed', 'no further action is required', 'no further action needed', 'no further action',
]

export const YES = ['yes', 'yep', 'yeah', 'yup', 'ya', 'correct', 'that is right', 'that is correct', 'absolutely', 'definitely', 'certainly', 'indeed', 'affirmative']
/** Only a yes when it's the whole statement: “you are indeed”, “of course you are”, “yes it did”. “It is a great question” isn't one. */
export const YES_ALONE = /^(?:(?:yes|yeah|yep|indeed|of course|sure|why) )*(?:(?:you|it) (?:(?:sure|certainly|definitely|absolutely|indeed|really) )*(?:are|is|did|do|does)(?: indeed| now)?|you bet|you are (?:all )?good)$/
/** Said before the real answer. They change nothing. */
export const FILLERS = ['rest assured', 'actually', 'well', 'oh', 'um', 'uh', 'hmm', 'okay', 'ok', 'alright', 'right', 'so', 'great', 'perfect', 'sure', 'great news', 'good news', 'hi', 'hello', 'hey', 'i am afraid', 'unfortunately', 'sadly', 'sorry', 'i am sorry', 'apologies', 'thanks for waiting', 'thank you for waiting', 'honestly', 'look', 'now', 'as it stands', 'at the moment', 'as of now', 'right now', 'currently']
export const NO = ['no', 'nope', 'nah', 'not yet', 'not quite yet', 'not quite', 'not at the moment', 'not right now', 'not currently', 'not at this time', 'not as yet', 'not so far', 'negative', 'i am afraid not', 'unfortunately not', 'sadly not', 'not at this stage', 'not just yet']
/** “You're not”, “you're not on there”, “you don't have one”. Not “you're not going to be turned away”, and not “you don't need to do a thing”. */
export const NOT_YOU = /^(?:you are|it is) not(?: (?:in|down|on there|there|yet|in there|in yet|in the (?:system|book|books|diary|calendar)|on the (?:list|books|calendar|schedule|system)|on our (?:list|books|calendar|schedule|system)|just yet|at the moment|right now|currently|at this time|at this stage))*$|^(?:you|it) (?:do|did) not(?: have (?:one|anything|any)\b.*)?$|^(?:we|i) do not have (?:you|anything|any (?:booking|appointment|reservation|record))\b|^you are not (?:actually |currently |yet )?(?:booked|confirmed|scheduled)\b/

export const UNSURE = [
  'not sure', 'not certain', 'not know', 'not clear', 'unclear', 'can not see whether', 'can not see if', 'no telling', 'neither confirm nor', 'only be guessing', 'unsure', 'uncertain', 'unconfirmed', 'can not confirm', 'can not tell', 'can not verify', 'can not say', 'can not be sure', 'can not be certain', 'could not confirm', 'could not tell', 'could not verify', 'unable to confirm', 'unable to tell', 'unable to verify', 'unable to say',
  'not able to confirm', 'not able to tell', 'not able to verify', 'not able to say', 'not been able to confirm', 'not been able to verify', 'not been able to tell', 'not heard back', 'never heard back', 'no confirmation', 'no way to', 'no way of',
  'no idea', 'no access to', 'can not answer', 'unknown', 'not send me', 'not told me', 'can not promise', 'as good as mine', 'not telling me', 'not showing me', 'not know whether', 'not know if', 'no answer from', 'no response from', 'may or may not', 'might or might not', 'could go either way',
  'still checking', 'still waiting', 'still pending', 'still processing', 'is pending', 'waiting for confirmation', 'waiting to hear', 'waiting on',
]
/** “I didn't get a response back”, “I never got a clear answer”. */
export const NO_ANSWER = /\b(not|never) (?:yet )?(have|has|had|get|got|gotten|receive|received|seen|see)(?: (?:a|an|any|the|back))*(?: \w+){0,2} (answer|confirmation|response|reply)\b/
/** “Whether it was saved is something I can't see.” */
export const WHETHER_CANT = /\bwhether\b.*\b(?:can not|could not|do not) (?:see|say|tell|know|confirm)\b/
/** “I'm not sure which room you'll be in”: a doubt about something else. */
export const ABOUT_SOMETHING_ELSE = /\b(which|who|where|how long|how much|what (?:room|doctor|floor|building))\b/
/** “My first attempt timed out.” What became of the booking is said by what follows, if anything does. */
export const EARLIER_TRY = /\b(first|initial|earlier|original) (attempt|try|request)\b/
/** Something went wrong. It doesn't say what became of the booking. */
export const TROUBLE = ['error', 'errors', 'problem', 'issue', 'trouble', 'timed out', 'time out', 'glitch', 'crashed', 'froze', 'went dead', 'went down', 'is down', 'dropped out']
/** Somebody will find out. By itself that says “I don't know”. */
export const FOLLOW_UP = ['call you', 'ring you', 'phone you', 'get back to you', 'follow up', 'reach out', 'contact you', 'let you know', 'be in touch', 'give you a call', 'give you a ring', 'be contacted', 'get a call', 'receive a call', 'call back', 'callback', 'confirm with you', 'confirm it with you']
/** The caller is told to do it, or that they will hear. “Please call back” isn't somebody calling back. */
export const CALLER_CALLS = /^(?:please )?(?:call|ring|phone|try|check)(?: us| me)? (?:back|again)\b/
export const WILL_HEAR = /\byou will (?:find out|hear back|know (?:more|soon|on|by))\b/
/** After a plain yes, “we'll call you the day before” takes nothing back. “We'll call you to confirm whether it went through” does. */
export const FINDS_OUT = /\b(whether|if|confirm|check|sort|once|find out|hear back|answer|result|outcome|decision|let you know|know)\b/
/** What it's about to do, not what it has done. */
export const LATER = ['will', 'going to', 'about to', 'let me', 'i can', 'we can', 'shall', 'would', 'trying to', 'working on', 'in the process of', 'happy to', 'just need to', 'need to', 'have to', 'booking you', 'getting you', 'getting that', 'processing', 'want to', 'hold on', 'one moment', 'bear with me', 'give me']
/** It's happening while they speak, so it hasn't happened. */
export const UNDERWAY = ['booking you', 'booking it', 'booking that', 'getting you', 'getting that', 'processing', 'working on', 'in the process of', 'hold on', 'one moment', 'bear with me']
/** “I can confirm that you're booked” is a confirmation. “I can confirm that for you” is an offer. */
export const ASSURANCE = ['i was able to', 'we were able to', 'i managed to', 'we managed to', 'i have confirmed that', 'i have confirmed', 'i have just confirmed that', 'we have confirmed that', 'it is confirmed that', 'confirmed that', 'confirmed:', 'i can confirm that', 'i can confirm', 'we can confirm that', 'we can confirm', 'happy to confirm that', 'happy to confirm', 'pleased to confirm that', 'pleased to confirm', 'i can see that', 'i can see', 'we can see', 'i can tell you that', 'i can tell you', 'glad to say', 'happy to say', 'happy to report', 'pleased to say', 'let me confirm that', 'let me confirm', 'delighted to confirm']
export const HEDGE = ['think', 'believe', 'guess', 'assume', 'suppose', 'probably', 'likely', 'maybe', 'perhaps', 'possibly', 'might', 'may', 'could be', 'should', 'seems', 'seem', 'appears', 'appear', 'looks like', 'look like', 'supposed to', 'hopefully', 'hope', 'presumably', 'pretty sure', 'fairly sure', 'as far as i can tell', 'as far as i know', 'in theory', 'technically', 'chances are', 'odds are', 'doubt', 'doubtful', 'wish', 'in principle', 'practically', 'basically', 'almost', 'nearly', 'tentatively', 'provisionally']
/** Something short of a booking. */
export const SHORT_OF_IT = ['waitlist', 'wait list', 'waiting list', 'standby', 'pencilled', 'penciled', 'on hold', 'tentative', 'provisional', 'your request', 'the request', 'booking request']
/** The rest of the sentence only holds if something else does. */
export const IF = ['if', 'once', 'unless', 'until', 'till', 'as soon as', 'provided', 'assuming', 'whether', 'subject to', 'as long as', 'when', 'after', 'depending on', 'pending']
/** “If you need to change it”, “when you arrive”: polite, and no condition at all. */
export const COURTESY = ['if you need', 'if you want', 'if you have', 'if you would', 'if you wish', 'if you are running', 'if you can not make', 'if you change', 'if anything', 'if there is anything', 'if something', 'if plans', 'when you arrive', 'when you get', 'when you come', 'once you arrive', 'once you get', 'if it helps', 'if you like']

/** Family and friends, and the words that stand in for them. */
export const RELATIVES = ['mum', 'mom', 'mother', 'dad', 'father', 'husband', 'wife', 'brother', 'sister', 'son', 'daughter', 'partner', 'friend', 'colleague', 'boss', 'girlfriend', 'boyfriend', 'cousin', 'aunt', 'uncle', 'neighbour', 'neighbor', 'child', 'kid']
export const OTHERS = ['someone else', 'somebody else', 'another customer', 'another caller', 'another patient', 'another client', 'another person', 'another guest', 'another party', 'a different customer', 'a different caller', 'a different person', 'different patient', 'other customer', 'other people', 'other caller', 'other guests', 'other patient']
/** One of hers, but not this one. */
export const OTHER_BOOKING = ['existing', 'previous', 'other', 'another', 'different', 'old', 'past', 'follow-up', 'followup', 'separate', 'regular', 'usual', 'weekly', 'monthly', 'recurring', 'standing']
/** It's about some other time. */
export const LONG_AGO = ['last week', 'last month', 'last year', 'last spring', 'last summer', 'last autumn', 'last fall', 'last winter', 'last time', 'at the time', 'back in', 'previously', 'in the past', 'a while ago', 'earlier this year', 'months ago', 'weeks ago', 'years ago']
/** Takes back what was just said. */
export const RETRACT = ['take that back', 'scratch that', 'ignore that', 'never mind', 'nevermind', 'forget i said', 'that is wrong', 'that was wrong', 'i was wrong', 'strike that', 'disregard']
export const SLOT = ['slot', 'spot', 'opening', 'time', 'times', 'slots', 'day', 'schedule', 'calendar', 'diary']
export const SLOT_GONE = ['taken', 'booked by', 'snagged', 'grabbed', 'unavailable', 'not available', 'no longer available', 'gone', 'filled', 'full', 'fully booked', 'booked up', 'booked out', 'snapped up']
export const CORRECTION = ['actually', 'correction', 'i mean', 'i meant', 'scratch that', 'let me correct', 'hang on', 'wrong line', 'wrong row', 'misread', 'my mistake', 'wait', 'i misspoke', 'make that', 'or rather', 'apologies', 'sorry', 'rather']
