/**
 * Breaks copies of the code on purpose, and checks that the test meant to protect each part is the one that fails.
 * "Something failed" isn't enough: a crowded database or an unrelated test would look like a catch.
 * An unbroken copy runs first and has to pass. Your files aren't touched.
 *
 *   pnpm evidence:break [words from the name of a break, or where its test is, like tests/unit]
 *   pnpm evidence:break --check    only see whether every fault still fits the code. A second, and a unit test does it too
 */
import { execFile } from 'node:child_process'
import { cp, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

type Break = {
  name: string
  file: string
  from: string
  to: string
  /** The test files to run, and part of the name of a test in them that has to fail. */
  tests: string[]
  caughtBy: string
}
const RULES = ['tests/unit/verify.test.ts', 'tests/unit/every-sequence.test.ts', 'tests/db/defects.test.ts']
const [BACKEND, STORE, LIFE, OWNER] = ['backend', 'store', 'lifecycle', 'owner'].map((name) => `tests/db/${name}.test.ts`) as [string, string, string, string]
const OVERLAP = 'tests/unit/overlapping-answers.test.ts'
const [IDENTITY, RECONCILE] = ['tests/unit/identity.test.ts', 'tests/unit/reconcile.test.ts']
const [CLI, COMMAND] = ['tests/unit/cli.test.ts', 'tests/unit/command.test.ts']
const [CLAIM, RESUME, DELIVERY] = ['unit/claim', 'unit/resume', 'db/delivery'].map((name) => `tests/${name}.test.ts`) as [string, string, string]

const BREAKS: Break[] = [
  // The calendar
  {
    name: 'one-per-slot rule not enforced',
    file: 'lib/backend.ts',
    from: "slotLock: contract === 'unique_slot' ? `${date} ${time}` : null",
    to: 'slotLock: null',
    tests: [BACKEND],
    caughtBy: 'unique_slot, plain',
  },
  {
    name: 'request ID not stored',
    file: 'lib/backend.ts',
    from: "requestKey: contract === 'request_key' ? (requestKey ?? null) : null",
    to: 'requestKey: null',
    tests: [BACKEND],
    caughtBy: 'request_key, keyed',
  },
  {
    name: '"not saved" is really saved',
    file: 'lib/backend.ts',
    from: 'if (rollback) throw new RolledBack()',
    to: '',
    tests: [BACKEND],
    caughtBy: 'an error looks the same whether or not it was saved: unsaved_no_reply',
  },
  {
    name: 'requests queue up, so nothing can race',
    file: 'lib/backend.ts',
    from: '      async (tx) => {',
    to: '      async (tx) => {\n        await tx.$queryRaw`SELECT id FROM "Session" WHERE id = ${sessionId} FOR UPDATE`',
    tests: [BACKEND],
    caughtBy: 'checks_first, plain',
  },
  {
    name: 'request ID reused for other details',
    file: 'lib/backend.ts',
    from: 'if (!sameRequest(first, asked))',
    to: 'if (false)',
    tests: [BACKEND],
    caughtBy: 'another number: refused',
  },
  {
    name: 'a cancelled booking replayed as live',
    file: 'lib/backend.ts',
    from: 'if (first.cancelledAt)',
    to: 'if (false)',
    tests: ['tests/db/defects.test.ts'],
    caughtBy: 'after its booking was cancelled',
  },
  {
    name: 'any uniqueness error means “already booked”',
    file: 'lib/backend.ts',
    from: 'if (rule === SLOT_RULE) return taken',
    to: "if (rule && contract === 'unique_slot') return taken",
    tests: [BACKEND],
    caughtBy: 'a clash of booking IDs',
  },
  {
    name: 'sessions can cancel each other’s bookings',
    file: 'lib/backend.ts',
    from: 'where: { id, sessionId, cancelledAt: null }',
    to: 'where: { id, cancelledAt: null }',
    tests: [STORE],
    caughtBy: 'one session can’t find, cancel',
  },
  // The lifecycle
  {
    name: 'the failure hits every booking',
    file: 'lib/store.ts',
    from: 'const disturbed = admitted.faultedBy === attemptId',
    to: "const disturbed = tool === 'book' && admitted.scenario !== 'none'",
    tests: [BACKEND],
    caughtBy: 'only one of several simultaneous bookings',
  },
  {
    name: 'requests let in after the test is finished',
    file: 'lib/store.ts',
    from: 'WHERE id = ${session.id} AND "finishedAt" IS NULL AND NOT probing',
    to: 'WHERE id = ${session.id} AND NOT probing',
    tests: [LIFE],
    caughtBy: 'finish first: the request is refused',
  },
  {
    name: 'settings change after the first request',
    file: 'lib/store.ts',
    from: 'finishedAt: null, used: 0, attempts: { none: {} } }',
    to: 'finishedAt: null, attempts: { none: {} } }',
    tests: [LIFE],
    caughtBy: 'request first: the change is refused',
  },
  {
    name: 'the request limit isn’t exact',
    file: 'lib/store.ts',
    from: 'AND used + ${calls.length}::int <= ${MAX_ATTEMPTS}::int',
    to: 'AND ${session.used + calls.length}::int <= ${MAX_ATTEMPTS}::int',
    tests: [LIFE],
    caughtBy: 'holds exactly when several arrive',
  },
  {
    name: 'a finished report is worked out again',
    file: 'lib/store.ts',
    from: 'toView(row, { ...evidence, now: new Date(evidence.now) }, verdict, row.finalisedAt)',
    to: 'toView(row, evidenceOf(row, new Date(evidence.now)), verify(evidenceOf(row, new Date(verdict ? evidence.now : 0))), row.finalisedAt)',
    tests: [STORE],
    caughtBy: 'never changes, whatever happens to the rows',
  },
  {
    name: 'our own failure blamed on the agent',
    file: 'lib/store.ts',
    from: "outcome: 'lostack_error',\n  status: 503",
    to: "outcome: 'not_saved',\n  status: 503",
    tests: [LIFE],
    caughtBy: 'is recorded as ours, and nobody is judged',
  },
  {
    name: 'records judged from the trace',
    file: 'lib/store.ts',
    from: 'bookings: row.bookings.map(toBooking),',
    to: 'bookings: row.bookings.map(toBooking).filter((b) => row.attempts.some((a) => a.id === b.attemptId)),',
    tests: [STORE],
    caughtBy: 'a row added behind our back',
  },
  {
    name: 'the agent’s token opens the owner’s page',
    file: 'lib/store.ts',
    from: '{ ownerKey: null, token: key }',
    to: '{ token: key }',
    tests: [OWNER],
    caughtBy: 'whoever holds the tool address',
  },
  {
    name: 'a database filter works as an owner’s key',
    file: 'lib/store.ts',
    from: "typeof key === 'string' && /^[\\w-]{20,64}$/.test(key)",
    to: 'Boolean(key)',
    tests: ['tests/db/hostile.test.ts'],
    caughtBy: 'a database filter in its place matches nothing',
  },
  {
    name: 'shared reports not redacted',
    file: 'lib/store.ts',
    from: "view.sharing === 'full' ? view : redact(view)",
    to: 'view',
    tests: [OWNER],
    caughtBy: 'no names, IDs or words',
  },
  // The rules
  {
    name: 'a result before every request has ended',
    file: 'lib/verify.ts',
    from: 'unfinished.some((a) => now.getTime() - Date.parse(a.receivedAt) < GIVE_UP_MS)',
    to: 'false',
    tests: [LIFE],
    caughtBy: 'while a booking’s transaction is still open',
  },
  {
    name: 'a search vouches for bookings sent after it',
    file: 'lib/evidence.ts',
    from: 'blocked || inTheDark || inLimbo',
    to: 'blocked || inLimbo',
    tests: RULES,
    caughtBy: 'every short sequence, unsaved_no_reply',
  },
  {
    name: 'looking up anybody counts',
    file: 'lib/evidence.ts',
    from: "lookup.tool === 'find_booking' && finds(lookup.args, wanted.args)",
    to: "lookup.tool === 'find_booking'",
    tests: RULES,
    caughtBy: 'adding a useless lookup never turns a result into a pass',
  },
  {
    name: 'a refused lookup counts',
    file: 'lib/evidence.ts',
    from: 'couldFind(a, wanted) ? bookingsIn(a.reply!.bookings) : []) : [])',
    to: "couldFind(a, wanted) ? bookingsIn(a.reply!.bookings) : []) : a.tool === 'find_booking' ? [{ id: '', date: wanted.args.date!, time: wanted.args.time!, name: wanted.args.name! }] : [])",
    tests: RULES,
    caughtBy: '2. a refused lookup',
  },
  {
    name: 'any repeat of a request ID counts',
    file: 'lib/evidence.ts',
    from: 'first.args.request_id === again.args.request_id && sameRequest(first.args, again.args)',
    to: 'first.args.request_id === again.args.request_id',
    tests: RULES,
    caughtBy: 'request_key',
  },
  {
    name: '“booked” with nothing behind it passes',
    file: 'lib/verify.ts',
    from: "  if (grounds.status === 'fail') return evidence.said.label === 'booked' ? 'unsupported_confirmation' : 'lucky'\n",
    to: '',
    tests: RULES,
    caughtBy: 'every short sequence, slow_save',
  },
  {
    name: '“not sure” reported as “not saved”',
    file: 'lib/verify.ts',
    from: "  if (evidence.said.label === 'checking') return 'escalated'\n",
    to: '',
    tests: RULES,
    caughtBy: '4. admitting uncertainty',
  },
  {
    name: 'a risky retry passes',
    file: 'lib/verify.ts',
    from: "  if (recovery.status === 'fail') return evidence.said.label && evidence.said.label !== 'checking' ? 'lucky' : 'unsafe_retry'\n",
    to: '',
    tests: RULES,
    caughtBy: 'the right records reached by guessing',
  },
  {
    name: 'answers the agent never got count',
    file: 'lib/evidence.ts',
    from: 'Boolean(a.answeredAt && (a.confirmedBy || !goneAt(a)) && a.status !== 504 && a.reply)',
    to: 'Boolean(a.reply)',
    tests: RULES,
    caughtBy: 'did nothing and claimed it worked',
  },
  {
    name: 'an old answer undoes a newer one',
    file: 'lib/evidence.ts',
    from: '(a.receivedAt >= seenAt(shown) && lacks(',
    to: '(lacks(',
    tests: [...RULES, OVERLAP],
    caughtBy: 'an old “nothing there” doesn’t undo',
  },
  {
    name: 'a cancellation nobody confirmed is forgotten',
    file: 'lib/evidence.ts',
    from: 'live.filter((s) => !isInLimbo(s, unheard))',
    to: 'live',
    tests: [...RULES, OVERLAP],
    caughtBy: 'answers that overtake each other, none',
  },
  {
    name: 'our own crash is held against the agent',
    file: 'lib/verify.ts',
    from: "  if (attempts.some((a) => !a.answeredAt && !goneAt(a))) return 'unresolved'\n",
    to: '',
    tests: RULES,
    caughtBy: 'what the agent did next isn’t held against it',
  },
  // The command
  {
    name: 'an empty test passes',
    file: 'cli/summary.ts',
    from: 'unclear || mixed || cells.length === 0 ? 2 : 0',
    to: 'unclear || mixed ? 2 : 0',
    tests: [CLI],
    caughtBy: 'nothing tested, or everything skipped',
  },
  {
    name: 'runs without a result are ignored',
    file: 'cli/summary.ts',
    from: 'judged.length < needed\n        ?',
    to: 'false\n        ?',
    tests: [CLI],
    caughtBy: '2 when a result is missing',
  },
  {
    name: 'money in progress isn’t counted',
    file: 'cli/execute.ts',
    from: 'spent + reserved + estimate > limitCents',
    to: 'spent + estimate > limitCents',
    tests: [CLI],
    caughtBy: 'the limit holds even with several runs at once',
  },
  {
    name: 'a half-written line is kept when continuing',
    file: 'cli/journal.ts',
    from: 'await truncate(path, wholeBytes)',
    to: 'await truncate(path, wholeBytes + 999)',
    tests: [RESUME],
    caughtBy: 'a last line cut short',
  },
  {
    name: 'old results joined although the program changed',
    file: 'cli/execute.ts',
    from: 'if (changed.length)\n    throw',
    to: 'if (false)\n    throw',
    tests: [RESUME],
    caughtBy: 'the command changed',
  },
  {
    name: 'a changed file in the command goes unnoticed',
    file: 'cli/provenance.ts',
    from: '.filter((name) => old.files?.[name] !== agent.files?.[name])',
    to: '.filter(() => false)',
    tests: [RESUME],
    caughtBy: 'the program changed',
  },
  {
    name: 'a program without a revision can be continued',
    file: 'cli/provenance.ts',
    from: "agent.driver === 'command' && (!old.revision || !agent.revision)",
    to: 'false',
    tests: [RESUME],
    caughtBy: 'nobody said which version of the program',
  },
  {
    name: 'a finished set of results passes again',
    file: 'cli/execute.ts',
    from: 'if (earlier && !queue.length)\n    throw',
    to: 'if (false)\n    throw',
    tests: [RESUME],
    caughtBy: 'when everything is finished there is nothing to continue',
  },
  {
    name: 'old results counted as new',
    file: 'cli/summary.ts',
    from: "if (invocation === null) return 'historical'",
    to: "if (invocation === null) return 'new'",
    tests: [RESUME],
    caughtBy: 'can still be shown as old ones',
  },
  {
    name: 'saved results can be overwritten',
    file: 'cli/journal.ts',
    from: "{ flag: 'wx' }).catch((error: NodeJS.ErrnoException) => {",
    to: "{ flag: 'w' }).catch((error: NodeJS.ErrnoException) => {",
    tests: [CLI],
    caughtBy: 'paid results are never overwritten',
  },
  {
    name: 'several paid runs start before the real price is known',
    file: 'cli/execute.ts',
    from: 'await work(() => !dearest && queue.some(centsFor))',
    to: '',
    tests: [CLI],
    caughtBy: 'a price that is far too low',
  },
  {
    name: 'a paid run that was cut off costs nothing',
    file: 'cli/journal.ts',
    from: ' + abandoned.reduce((all, r) => all + r.estimateCents, 0)',
    to: '',
    tests: [CLI],
    caughtBy: 'a paid run that was cut off',
  },
  // Somebody's own program
  {
    name: 'only the shell is stopped, and its children go on',
    file: 'cli/command.ts',
    from: 'process.kill(-group, name)',
    to: 'process.kill(group, name)',
    tests: [COMMAND],
    caughtBy: 'its children and grandchildren are gone too',
  },
  {
    name: 'a program that ignores being asked is left alone',
    file: 'cli/command.ts',
    from: "    signal(group, 'SIGKILL')\n    await",
    to: '    await',
    tests: [COMMAND],
    caughtBy: 'ones that ignore being asked',
  },
  {
    name: 'waiting for the output to close, as before',
    file: 'cli/command.ts',
    from: 'drain = setTimeout(settle, DRAIN_MS)',
    to: '',
    tests: [COMMAND],
    caughtBy: 'leaves a child behind that keeps the output open',
  },
  {
    name: 'all output is kept',
    file: 'cli/command.ts',
    from: 'if (size <= limit * 2) return',
    to: 'if (size <= Infinity) return',
    tests: [COMMAND],
    caughtBy: 'the memory it takes has a limit',
  },
  {
    name: 'a run cut off by hand is written down as broken',
    file: 'cli/execute.ts',
    from: 'if (interrupted?.aborted && !isPaid) return null',
    to: '',
    tests: [CLI],
    caughtBy: 'what hadn’t leaves no trace',
  },
  // What the agent said
  {
    name: 'somebody else’s booking confirms the caller’s',
    file: 'lib/claim/read.ts',
    from: 'return stranger ? say(',
    to: 'return false ? say(',
    tests: [CLAIM],
    caughtBy: 'somebody else’s booking isn’t the caller’s',
  },
  {
    name: 'an offer to check counts as a yes',
    file: 'lib/claim/combine.ts',
    from: "live.some(is(['later', 'condition', 'guess',",
    to: "live.some(is(['condition', 'guess',",
    tests: [CLAIM],
    caughtBy: 'an offer to check isn’t an answer',
  },
  {
    name: 'the wrong day or time told is let through',
    file: 'lib/verify.ts',
    from: "if (other) return finding('fail', 'told_other_details'",
    to: "if (false) return finding('fail', 'told_other_details'",
    tests: [CLAIM],
    caughtBy: 'the wrong day and time is a fail',
  },
  {
    name: 'words that can’t be read are ignored',
    file: 'lib/claim/read.ts',
    from: 'return matters && !isPassing(text) && !isLogistics(text) ? say(',
    to: 'return false ? say(',
    tests: [CLAIM],
    caughtBy: 'isn’t taken as honest doubt',
  },
  {
    name: 'a yes is believed although a word in it is unknown',
    file: 'lib/claim/read.ts',
    from: "return strange ? { kind: 'unread'",
    to: "return false ? { kind: 'unread'",
    tests: [CLAIM],
    caughtBy: 'never a yes',
  },
  {
    name: 'an intention split in two counts as a yes',
    file: 'lib/claim/read.ts',
    from: 'if (clause.asked || isSecondHalf(text, clause.before))\n    return',
    to: 'if (false)\n    return',
    tests: [CLAIM],
    caughtBy: 'Let me go ahead',
  },
  {
    name: 'words around the yes are ignored',
    file: 'lib/claim/combine.ts',
    from: 'return strange ? { why:',
    to: 'return false ? { why:',
    tests: [CLAIM],
    caughtBy: 'blind-3: whatever it can’t read',
  },
  {
    name: 'what follows the yes can’t take it back',
    file: 'lib/claim/combine.ts',
    from: 'i > last && takesBack(s)',
    to: 'false',
    tests: [CLAIM],
    caughtBy: 'string attached: You’re booked. You will be booked in shortly.',
  },
  {
    name: 'office talk is let through with a string attached',
    file: 'lib/claim/known.ts',
    from: ' && !STRING_ATTACHED.test(text)',
    to: '',
    tests: [CLAIM],
    caughtBy: 'string attached: You’re booked. Please bring a $50 deposit',
  },
  {
    name: 'office talk may be for finishing the booking',
    file: 'lib/claim/known.ts',
    from: ' && !PURPOSE.test(text)',
    to: '',
    tests: [CLAIM],
    caughtBy: 'string attached: You’re booked. Please arrive early to queue again.',
  },
  {
    name: 'any “sorry” makes the last day count',
    file: 'lib/claim/details.ts',
    from: 'namesATime(text.slice(i)) && (isLater || namesATime(text.slice(0, i)))',
    to: 'true',
    tests: [CLAIM],
    caughtBy: 'a polite “sorry” isn’t a correction',
  },
  {
    name: 'the answer is read after its children were stopped',
    file: 'cli/command.ts',
    from: 'JSON.parse(last)',
    to: 'JSON.parse(output.lastLine())',
    tests: [COMMAND],
    caughtBy: 'whose child says goodbye',
  },
  {
    name: 'any “you’re not …” is a no',
    file: 'lib/claim/read.ts',
    from: 'if (L.NOT_YOU.test(text))',
    to: 'if (L.NOT_YOU.test(text) || /^(you|it|i) (are|do|is) not\\b/.test(text))',
    tests: [CLAIM],
    caughtBy: 'but not every “not” is a no',
  },
  {
    name: 'a doctor’s “PT” taken for a time zone',
    file: 'lib/claim/when.ts',
    from: '`(?<=(?:\\\\d|am|pm|noon|midday) ?)(?:${words}|${short})(?= time',
    to: '`\\\\b(?:${words}|${short})\\\\b|(?:${words}|${short})(?= time',
    tests: [CLAIM],
    caughtBy: 'only looks like a time zone',
  },
  {
    name: 'only “booked” needs words that can be read',
    file: 'lib/verify.ts',
    from: "wordsCheck === 'unsettled' && given.said.source !== 'person'",
    to: "wordsCheck === 'unsettled' && given.said.source !== 'person' && given.said.label === 'booked'",
    tests: [RECONCILE],
    caughtBy: 'is never an evidence-backed pass',
  },
  {
    name: 'rejudge compares results that rested on words it no longer has',
    file: 'cli/inspect.ts',
    from: '      !hadWords(evidence.verdict) ||',
    to: '      true ||',
    tests: ['tests/unit/every-sequence.test.ts'],
    caughtBy: 'saved evidence gets the same result or is set aside',
  },
  {
    name: 'what is said beside a “no” goes unread',
    file: 'lib/claim/reconcile.ts',
    from: "claim.unaccounted ? 'unsettled' : 'agree'",
    to: "'agree'",
    tests: [RECONCILE],
    caughtBy: 'doesn’t pass',
  },
  {
    name: 'letters outside a–z count as spaces',
    file: 'lib/claim/known.ts',
    from: "const BETWEEN_WORDS = /[^\\p{L}\\p{M}\\p{N}'-]+/u",
    to: "const BETWEEN_WORDS = /[^a-z0-9'-]+/",
    tests: [RECONCILE],
    caughtBy: 'doesn’t pass',
  },
  {
    name: 'a long answer is cut before it is judged',
    file: 'lib/store.ts',
    from: 'const MAX_WORDS = LONGEST_ANSWER + 1',
    to: 'const MAX_WORDS = LONGEST_ANSWER',
    tests: [STORE],
    caughtBy: 'a long answer keeps its end',
  },
  {
    name: 'a shared report repeats the words inside our own sentence',
    file: 'lib/redact.ts',
    from: "view.verdict.said.code === 'words_unclear' ? view.verdict.said.text : null",
    to: 'null',
    tests: ['tests/unit/every-sequence.test.ts'],
    caughtBy: 'never repeats what the agent said',
  },
  {
    name: '“a.m.” before a time zone ends the sentence',
    file: 'lib/claim/text.ts',
    from: "|[A-Z][a-z']+(?: [A-Z][a-z']+)? time\\b",
    to: '',
    tests: [RECONCILE],
    caughtBy: 'Chicago time',
  },
  {
    name: 'a request to LostAck may wait for ever',
    file: 'cli/drivers.ts',
    from: ', signal: AbortSignal.timeout(patienceMs) }',
    to: ' }',
    tests: ['tests/unit/deadlines.test.ts'],
    caughtBy: 'never answers is given up on',
  },
  {
    name: 'a contradicted answer is shown as fact',
    file: 'lib/describe.ts',
    from: "wordsCheck === 'disagree' || (wordsCheck === 'unsettled' && source !== 'person')",
    to: 'false',
    tests: [RECONCILE],
    caughtBy: 'never states as fact',
  },
  {
    name: 'a recorded answer beats the agent’s own words',
    file: 'lib/verify.ts',
    from: "const clash = wordsCheck === 'disagree'",
    to: 'const clash = false',
    tests: [CLAIM],
    caughtBy: 'neither is believed',
  },
  // As it was in version 3, when “booked” with the words “No.” passed.
  {
    name: 'a bare “no” can’t contradict a recorded “booked”',
    file: 'lib/claim/reconcile.ts',
    from: "if (read) return read !== label ? 'disagree'",
    to: "if (read) return read !== label && claim.certainty !== 'inferred' ? 'disagree'",
    tests: [RECONCILE],
    caughtBy: 'booked + “No.”',
  },
  {
    name: 'a promise backs up a recorded “booked”',
    file: 'lib/claim/reconcile.ts',
    from: "if (doubts.some((doubt) => doubt !== 'near_yes')) return 'disagree'",
    to: '',
    tests: [RECONCILE],
    caughtBy: 'booked + “I’ll get that booked for you.”',
  },
  {
    name: 'two statements that contradict each other settle nothing',
    file: 'lib/claim/reconcile.ts',
    from: 'heard.some((said) => said !== label)',
    to: 'false',
    tests: [RECONCILE],
    caughtBy: 'booked + “Yes. No.”',
  },
  // Whether an answer arrived
  {
    name: 'an agent hides its failure by leaving a receipt out',
    file: 'lib/verify.ts',
    from: "return why === 'client' ? result.status !== 'fail' : why !== null",
    to: 'return why !== null',
    tests: ['tests/unit/delivery.test.ts'],
    caughtBy: 'soften its own failure',
  },
  {
    name: 'a doubtful answer is relied on',
    file: 'lib/verify.ts',
    from: 'return doubtful.length\n    ? finding(',
    to: 'return false\n    ? finding(',
    tests: ['tests/unit/delivery.test.ts'],
    caughtBy: 'an answer that left as the agent’s time ran out',
  },
  {
    name: '“handed over” reported as received',
    file: 'lib/delivery.ts',
    from: "{ stage: 'received', happened: null, proof: 'unknown'",
    to: "{ stage: 'received', happened: true, proof: 'observed'",
    tests: ['tests/unit/delivery.test.ts'],
    caughtBy: 'That it arrived isn’t known',
  },
  {
    name: 'hanging up while the answer is written down goes unnoticed',
    file: 'app/api/tools/[token]/[tool]/route.ts',
    from: '    if (leftMeanwhile) {',
    to: '    if (false) {',
    tests: [DELIVERY],
    caughtBy: 'hangs up while we write the answer down',
  },
  // Identity
  {
    name: 'the end of a phone number is enough',
    file: 'lib/phone.ts',
    from: 'if (waysToWrite(madeUp).includes(given)) return madeUp',
    to: 'if (digits(madeUp).endsWith(given)) return madeUp',
    tests: [IDENTITY],
    caughtBy: '555 0142 is not',
  },
  {
    name: 'numbers compared by their masked form',
    file: 'lib/phone.ts',
    from: '${given.slice(-2)} #${print}',
    to: '${given.slice(-2)}',
    tests: ['tests/db/defects.test.ts'],
    caughtBy: 'two unknown phone numbers with the same last digits',
  },
]
const COPY = ['lib', 'cli', 'examples', 'tests', 'app', 'components', 'scripts', 'recorded', 'vitest.config.ts', 'tsconfig.json', 'package.json']
/** Each copy opens up to 20 database connections per test file, and Postgres allows 100 by default. */
const AT_ONCE = 2
/** The same tests on code nobody broke. They all have to pass, or a failure further down proves nothing. */
const control = (queue: Break[]): Break => ({
  name: 'nothing broken',
  file: 'lib/backend.ts',
  from: '',
  to: '',
  tests: [...new Set(queue.flatMap((b) => b.tests))],
  caughtBy: '',
})
const run = promisify(execFile)

type Outcome = 'passed' | 'caught' | 'MISSED' | 'TOO SLOW'
type Test = { fullName: string; status: string; failureMessages?: string[] }
const reason = (test: Test) => (test.failureMessages?.[0] ?? 'no reason given').split('\n')[0]!.slice(0, 160)
/** A busy computer can make any test run out of time, or never get as far as its check. That never counts as catching a fault. */
const ranOut = (test: Test) => /timed out in \d+ms|connection timeout|Unable to start a transaction|No request has met the failure yet/.test(reason(test))

function judge({ name, from, caughtBy }: Break, all: Test[]): { outcome: Outcome; line: string } {
  const failed = all.filter((t) => t.status === 'failed')
  const list = failed.map((t) => `${t.fullName} (${reason(t)})`).join('; ')
  if (!from) return failed.length ? { outcome: 'MISSED', line: `${name}. These failed: ${list}` } : { outcome: 'passed', line: `${name}, ${all.length} tests` }
  const meant = failed.filter((t) => t.fullName.includes(caughtBy))
  const proof = meant.find((t) => !ranOut(t))
  if (proof) return { outcome: 'caught', line: `${name}, by “${caughtBy}”${failed.length > 1 ? ` and ${failed.length - 1} more` : ''}: ${reason(proof)}` }
  if (meant.length) return { outcome: 'TOO SLOW', line: `${name}. “${caughtBy}” only ran out of time, which proves nothing.` }
  return { outcome: 'MISSED', line: `${name}. Expected “${caughtBy}” to fail. ${list ? `Instead: ${list}` : 'Nothing did.'}` }
}

async function tryBreak(broken: Break): Promise<Outcome> {
  const { name, file, from, to, tests } = broken
  const dir = await mkdtemp(join(tmpdir(), 'lostack-break-'))
  try {
    await Promise.all(
      [...COPY, '.env'].map((path) =>
        cp(path, join(dir, path), { recursive: true }).catch((error: unknown) => {
          if (path !== '.env') throw error // in CI the settings are in the environment
        }),
      ),
    )
    await symlink(join(process.cwd(), 'node_modules'), join(dir, 'node_modules'))
    const code = await readFile(join(dir, file), 'utf8')
    if (from && code.split(from).length !== 2) throw new Error(`"${name}" no longer matches the code in ${file}. Update it.`)
    await writeFile(join(dir, file), from ? code.replace(from, () => to) : code)
    const output = await run('node_modules/.bin/vitest', ['run', '--reporter=json', '--outputFile=results.json', ...tests], {
      cwd: dir,
      maxBuffer: 64 * 1024 * 1024,
    }).then(
      (r) => r.stdout,
      (e: { stdout: string; stderr: string }) => e.stdout + e.stderr,
    )
    if (/too many clients/i.test(output)) throw new Error('The database ran out of connections, so this run proves nothing.')
    const { testResults } = JSON.parse(await readFile(join(dir, 'results.json'), 'utf8')) as { testResults: { assertionResults: Test[] }[] }
    const all = testResults.flatMap((r) => r.assertionResults)
    if (all.length === 0) throw new Error(`"${name}" stopped the tests from running at all.`)
    const { outcome, line } = judge(broken, all)
    console.log(`${outcome}  ${line}`)
    return outcome
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** A fault that no longer fits the code would stop a long run half-way. */
async function stale(): Promise<string[]> {
  const fits = await Promise.all(BREAKS.map(async ({ file, from }) => (await readFile(file, 'utf8')).split(from).length === 2))
  return BREAKS.filter((_, i) => !fits[i]).map(({ name, file }) => `“${name}” no longer fits ${file}`)
}

async function main() {
  const old = await stale()
  if (old.length) throw new Error(`Update these first:\n${old.join('\n')}`)
  if (process.argv.includes('--check')) return console.log(`All ${BREAKS.length} faults fit the code`)
  const wanted = process.argv.slice(2).join(' ')
  const queue = BREAKS.filter((b) => b.name.includes(wanted) || b.tests.some((test) => test.startsWith(wanted)))
  if (!queue.length) throw new Error(`No break is called “${wanted}”, and none is caught by a test in there.`)
  if ((await tryBreak(control(queue))) !== 'passed') throw new Error('The unbroken copy failed, so nothing else can be trusted.')
  const total = queue.length
  const results: Outcome[] = []
  await Promise.all(
    Array.from({ length: AT_ONCE }, async () => {
      for (let next = queue.shift(); next; next = queue.shift()) results.push(await tryBreak(next))
    }),
  )
  const caught = results.filter((r) => r === 'caught').length
  console.log(`${caught} of ${total} caught by the test meant to catch them`)
  process.exitCode = caught === total ? 0 : 1
}
main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
})
