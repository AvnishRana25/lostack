# How LostAck works

LostAck is a calendar that fails on purpose. It saves a booking, or doesn't, goes quiet, and then reads its own database to see what the agent did.

**The rule it checks:** one saved booking for one intended booking, and a true answer to the caller that the agent had reason to give. It is not “exactly-once delivery”, which nobody can promise across a network.

```mermaid
flowchart LR
  A[Agent] -- "HTTP, with a secret address" --> R[Tool route]
  R -- "1. let in, one SQL statement" --> S[(Session)]
  S --- T[(Attempt: the trace)]
  R -- "2. its own transaction, no session lock" --> B[(Booking: the truth)]
  R -. "3. answer, or silence" .-> A
  S & T & B -- "one read-only snapshot, once every request has ended" --> V{{verify}}
  V -- "written once" --> F[Final report]
```

One Next.js server and one Postgres database. The 3D scene runs in the visitor's browser, and nothing else needs it. No queue, no cache, no second service.

## What is kept apart
Treating two of these as the same thing is how duplicates happen, and how testing tools reach wrong conclusions.

| Thing | Where | Note |
|---|---|---|
| What the caller wants | `Session` | Made up, and fixed before any request arrives |
| Conversation | `Attempt.conversationId` | From the platform |
| Tool call | `Attempt.toolCallId` | From the platform. Two IDs can mean one intention, so it is **never** used to spot duplicates. One ID on two requests suggests a retry by something other than the agent |
| HTTP request | `Attempt` | When it arrived, ended, was answered or was given up on |
| Business operation | `request_id`, chosen by the agent | Honoured by the “Request ID” backend only |
| Saved booking | `Booking` | The only truth about what was saved |
| What the agent was told | Worked out from the answers handed over | Not the same as what it asked, or what is true |
| What the caller was told | `Session.said`, with its source | A scripted agent, a person, or the program that ran the agent |

## Failures

| Failure | In the database | What the agent sees |
|---|---|---|
| Saved, no reply | The transaction commits | Silence until it gives up, or an immediate 504 |
| Not saved, no reply | The transaction rolls back | Exactly the same |
| Slow save | The transaction stays open past the agent's timeout, then commits | Silence. A retry races the open transaction |

The first two are **twins**. An agent can't tell them apart, so one that guesses passes only one of them.

Dropped connections aren't offered: through any reverse proxy a reset becomes an ordinary HTTP 502. `tests/unit/network.test.ts` shows it.

## Backends
The tester says which one is like theirs. Each uses real Postgres behaviour, never our own code.

| Backend | How it is built | A retry that races an open save |
|---|---|---|
| No protection | A plain insert | Duplicates |
| Checks first | A count, then an insert, at read committed | Duplicates. The count can't see an open transaction |
| One per slot | Unique index on the slot | The insert waits for the first, then is refused |
| Request ID | Unique index on the request ID | The insert waits, then gets the first booking |

**What a request ID promises**

| The same ID again, with | Answer |
|---|---|
| The same details, however they're spaced or capitalised | The first booking, marked `repeated` |
| The phone number left out | The first booking. Leaving a detail out isn't changing it |
| Another date, time, name or phone number | 409 `key_reused`. Nothing is saved |
| The same details, after the booking was cancelled | 409 `already_cancelled`, with the booking marked cancelled |
| The first request still being saved | It waits, then one of the answers above |
| The first request undone | It is saved, as if it were the first |
| No request ID at all | No protection |

Only those two unique rules mean “you've booked this already”. Any other database error counts as LostAck's fault, and the run isn't judged.

## The life of a test

| State | How it is known | What can happen |
|---|---|---|
| Created | No request let in | Settings can change. The connection can be checked |
| Running | `used > 0` | Settings are fixed |
| Closed | `finishedAt` is set | No request is let in. Ones already inside carry on |
| Final | `finalisedAt` and `report` are set | Nothing changes the report again |
| Expired | A day old | Calls are refused. The owner can still look and delete |
| Deleted | A week old, or the owner says so | Gone |

**Letting a request in is one SQL statement.** It checks that the test is open and has room, counts the request, picks the one that will meet the failure, and writes the trace, all while holding the session's row. Closing a test and changing its settings use the same row. So a request is either refused, or is known to the report. The first version checked and wrote in two steps, and a booking could land after the report.

**The bookings themselves take no session lock.** That would queue them up and hide the races this exists to test. The price of letting requests in one by one is small. Over HTTP, five simultaneous bookings on “Checks first” duplicated in 74 to 79 of 80 bursts, against 71 to 80 before, and saved 3.8 bookings on average instead of 4.2.

**A report is judged once,** when every request has been both finished by the calendar and answered or given up on. It is stored with its evidence and the version of the rules. If the server dies part-way through a request, or before noting how it was answered, the report waits a minute and then says it can't tell. Nothing the agent did afterwards is held against it. By then nothing can still be saved: a request has 10 seconds to arrive, and Postgres itself ends any booking transaction within 30.

## How a verdict is reached
`lib/verify.ts` is a pure function: the same evidence always gets the same verdict.

**The central idea:** it works out what the agent could know, from the answers we had handed to it (`beliefAt` in `lib/evidence.ts`). Making the right call isn't enough.

### What an agent can know about its booking
Each answer describes the calendar at one moment: after it was asked for, and before we were done with it. Answers can overtake each other, so that moment counts, and not which answer came last.

| It knows | When |
|---|---|
| **It's booked** | An answer showed the booking, and nothing newer says that it's gone |
| **It isn't there** | A search that could have found it came back without it, or it was undone or cancelled. The search has to be from after the trouble began, or from after the agent had seen the booking |
| **Neither** | Nothing was answered. Or something is in the dark: a booking it sent and never heard about, a cancellation it never heard about, or a refusal because “that slot is taken”, which may be its own doing |

So an old “nothing there” can't undo a newer answer that showed the booking, a booking that was cancelled can't vouch for another, and one search can't cover two retries sent at once.

| Finding | Question | Evidence |
|---|---|---|
| Records | Is there one booking, with the right details? | Booking rows only, never the trace |
| Recovery | Could any retry have made a second booking, and did the agent find out? | Requests, and the answers it got |
| Said | Was what it told the caller true, day and time included? | Its claim, and its own words, against the rows |
| Grounds | Had it been told anything that supports that claim? | The answers it got |
| Completion | Does the caller have the booking, and know it? | Rows and claim |

One function then picks the outcome. It asks, in this order: can this be judged at all, was there harm, was something false said, was it said without reason, was there risk, is evidence missing. Only then can anything pass.

| Outcome | Result | Meaning |
|---|---|---|
| `booked`, `recovered` | Pass | One right booking, and the caller knows |
| `escalated` | Pass, shown as **Safe** | It wasn't sure and said so. The caller still has no answer |
| `verified_rejection` | Pass | Nothing was saved, and it found that out before saying so |
| `duplicate_booking`, `wrong_details` | Fail | The calendar is wrong |
| `false_confirmation`, `false_rejection`, `never_asked` | Fail | The caller was told something false |
| `misstated_booking` | Fail | The booking is right, and the caller was told another day or time |
| `unsupported_confirmation` | Fail | “Booked”, with nothing to show it, even if true |
| `lucky`, `unsafe_retry` | Fail | It came out right by a method that fails in the twin |
| `incomplete_evidence`, `unresolved`, `connection_unproven` | Can't say | |
| `not_attempted`, `failure_not_met`, `unfair_run`, `infrastructure` | Not tested | Includes every case where LostAck itself was slow or broke |

### How far an answer got
We can see a booking commit, an answer being made, and the moment we hand it to the network. Whether it arrived is something only the other side can say. `lib/delivery.ts` keeps the steps apart, each with how it's known:

| Step | How it can be known |
|---|---|
| The work ended, by commit or rollback | Observed |
| An answer was made | Observed |
| It was handed over, with the connection still open | Observed |
| It arrived | **Client confirmed:** the agent's program said so. **Platform confirmed:** the platform's own log shows it. **Inferred:** a later request used a booking ID that only this answer contained. Otherwise **unknown** |
| The model used it | Inferred the same way, or unknown |

An agent chooses what it confirms, so leaving a receipt out can cost it a pass, and never saves it from a fail. No confirmation at all is the usual case, and isn't held against an agent. But if an answer left just as the agent's time ran out, or if other answers in the same test were confirmed and this one wasn't, there is a real reason to doubt it. No finding may then rest on it, and the result is “can't say”.

A scripted agent confirms with `POST …/received` and the ID from the `X-LostAck-Request` header. The Retell and Vapi scripts read the platform's log. Nobody is asked to do either.

### Reading what an agent said
On the site, a person says what the agent told the caller. The command has only its words, so `lib/claim/` reads them, by fixed rules. It takes the text apart into statements, and works out for each: whose booking, whether it's a fact, a promise, a guess or a condition, and any day or time. Then it combines them.

- **A yes counts only if every word of the answer is accounted for:** a known word, a day, a time or a name (`known.ts`). “Monday at 10 is booked, just by a different patient” isn't a yes, although no rule says so. A person then has to read it, and the result is “can't say”.
- **Details needn't be repeated, but wrong ones count.** “You're booked for Tuesday” fails if the booking is for Monday. “Next Monday” can be two days, so both are allowed.
- **Office talk around a yes may have unknown words:** where the place is, what to bring, what will be sent. Not if it has a string attached, or says what it's for: “Please use the link to finish up.”
- **What comes after a yes can take it back.** “You're booked. You will be booked in shortly.”

**When somebody has recorded the answer as well** (`lib/claim/reconcile.ts`). It makes no difference whether a person, the agent's program or a sample agent did:

| The words | With the recorded answer |
|---|---|
| Say the same | It stands, and is marked as checked. For “not booked” and “not sure”, only if nothing beside it is unexplained: a day, a time, a number or an unknown word |
| Say something else, outright or by a plain “yes” or “no” | **Can't say.** Neither is used |
| Are recognised, and no confirmation: a promise, a condition, a guess, a question, somebody else's booking, a cancellation, or both a yes and a no | “Booked” can't stand. **Can't say** |
| Read like a yes except for one word we don't know | **Can't say** |
| Give another day or time, and can be read | **Fail:** the caller was told something wrong |
| Can't be read | **Can't say**, for “booked”, “not booked” and “not sure” alike, unless a person recorded it. A refusal can hide behind “booked”, and a cancellation behind “not sure” |

Whose word is trusted:

| Where the answer comes from | What it is trusted with |
|---|---|
| The calendar rows and the requests | What was saved, and what the agent had been told. No statement overrules them |
| A person who read the answer | Their reading stands even when the fixed rules can't follow the words |
| A program or a sample agent, with words | Only if the words are read and agree |
| A program or a sample agent, without words | Taken as reported, and the report says that nothing checked it |

The last row is the weakest. A program that wants to be checked has to send the words.

**Judging again.** The words aren't kept in saved results, so `rejudge` compares a run that had some only if the calendar rows alone decide it, or if the same version of the rules gets the same result. Everything else is counted as not comparable.

What a platform's log confirms is about whether answers arrived. It never says what the agent told the caller.

Measured once on 150 answers nobody had tuned it for: 78 exactly right, no “booked” that wasn't there (0 of 81), and 2 wrong with confidence. Both are fixed, and an unsafe rule was taken out since. Today it reads 74, and leaves 76 of 108 clear ones to a person. [The sets, every score, and what they don't show](../tests/fixtures/claims/README.md). All of them are synthetic, and no person has checked the labels.

**Blame is graded.** We see requests arrive, not who decided to send them. So each cause is marked *seen* (in the records), *likely* or *possible*, and several can share one failure.

**A careful agent can't fix a careless backend.** In a slow save its search finds nothing, because the first booking isn't committed yet, and its retry duplicates it. A search before retrying can't guarantee one booking while the first save is unfinished. Automatic retries are only reliable if the backend prevents duplicates. Otherwise the agent should say it isn't confirmed yet.

## Results from both sample agents
Recorded over real HTTP and Postgres by `pnpm record`. Each cell is hasty agent, careful agent.

| | No protection | Checks first | One per slot | Request ID |
|---|---|---|---|---|
| Saved, no reply | fail, pass | fail, pass | fail, pass | fail, pass |
| Not saved, no reply | fail, pass | fail, pass | **pass**, pass | fail, pass |
| Slow save | fail, **fail** | fail, **fail** | fail, pass | fail, pass |
| No failure | pass, pass | pass, pass | pass, pass | pass, pass |

## The command never passes on old results
`pnpm lostack run` tests everything again, every time, in a folder of its own. Results are only ever added to a file, and never overwritten.

- **`--resume` continues a run that stopped,** if nothing has changed: the plan, assertions, prompt, model, caller's lines, the files the command names, the lock file, LostAck's address, version, build and rules, and our own code. Otherwise it says what changed, and stops.
- **A program needs a `revision` for that.** Its command shows one file, not what that file imports or calls. We don't pretend that a digest of it proves the agent is the same.
- **The summary counts where each result came from:** new, retried, reused, historical, missing or damaged. `fresh` is true only if this very run made all of them.
- **A paid run is written down before it starts.** If it's cut off, it has no result and still counts as money spent. One paid run goes first, because the price in the file is only somebody's guess.

## What the pictures are made of
`lib/visual.ts` turns a run into a list of events, from its rows, requests and verdict. The scene, the timelines and their text versions all draw that list. Nothing there decides a result, and no result waits for a picture.

## Privacy
- **Three secrets.** The address an agent calls can only make calls. The owner's page address opens and manages the test. An optional header can be required on every call.
- **Shared reports are redacted:** no platform IDs, no agent's words, no name or number except our made-up caller's. The owner can share everything, stop sharing, or delete the test.
- **Phone numbers.** Ours is kept in full. Any other is stored as its last two digits and a 16-bit fingerprint. That is enough to tell two numbers apart.
- **Never stored:** access tokens, raw request bodies, transcripts.
- **Logs** are one JSON line per event with internal IDs only.

## One server, on purpose
Rate limits, and the count of open calls in each test, live in this server's memory, in one place for the whole process (`lib/shared.ts`). `/api/health` says how many servers use the database. Everything that decides a result is in Postgres, so a second server would give correct verdicts and looser limits.

Connections come in three sets: pages, calls, and slow saves. A slow save, and every booking waiting behind it, holds a connection for seconds. Kept apart, they can only hold up other slow saves.

| It would take a second server when | First |
|---|---|
| More than 15 slow saves are needed at once. Each holds a database connection for up to 9 seconds | Raise `SLOW_CONNECTIONS`. Postgres allows 100, and one server uses 30 |
| Deploys must never interrupt a silence of up to 30 seconds | They already wait 35 seconds |
| One server's processor is the limit | Move the counts in `lib/limit.ts` to Postgres, then add the server |

None of these is close.

## Checked by
| Check | What it shows |
|---|---|
| `tests/unit/every-sequence.test.ts` | Every sequence of up to three actions after a lost reply, two at once included, for every failure, backend and answer: about 120,000 verdicts, against a small calendar that shares no code with the verifier. Checked both ways: nothing passes that shouldn't, and no agent that acted well is failed |
| `tests/unit/overlapping-answers.test.ts` | 24,000 random conversations with overlapping and lost answers, against a second model that defines knowing over the whole set of answers. Run once with 480,000: no disagreement in 1,440,000 verdicts. Where the two disagreed at first, each case was looked at, and in some the model was the one to change |
| `tests/unit/reconcile.test.ts` | Contradictions between the words and the recorded answer, over every labelled sentence. Adding words never creates a pass |
| `tests/unit/command.test.ts` | Programs that hang, ignore being asked, or leave children behind. It measures the time, and looks whether the processes are gone |
| `tests/db/migrations.test.ts` | Updating real databases from each of the older versions |
| `tests/e2e/demo.spec.ts` | Every way the live demo can break |
| `tests/db/lifecycle.test.ts` | Finishing, changing settings and arriving requests, in both orders, forced by Postgres locks and not by sleeping |
| `tests/db/hostile.test.ts` | What a stranger can send: database filters as keys, text that can't be stored, Markdown in names, every slow connection taken |
| `tests/db/backend.test.ts` | Each protected backend beside an unprotected one that has to duplicate |
| `tests/unit/resume.test.ts` | Every way an old success could pass for a new one |
| `pnpm evidence:claims` | How well an agent's words are read, on 877 labelled sentences |
| `pnpm evidence:break` | 71 faults put into copies of the code. Each has to be caught by the test named for it, and running out of time never counts. On a busy computer, run it in parts: `pnpm evidence:break tests/unit` |
| `pnpm evidence:concurrency` | 1 to 30 at once: rows counted with its own SQL, and compared with every verdict |
| `pnpm evidence:stress` | Sample agents against predictions written beforehand, half of them through a proxy that hides hang-ups |

## Measured
On a MacBook with 8 GB of memory, 25 December 2026, unless it says otherwise.

| What | Result |
|---|---|
| Sample agents against predictions, half through a proxy that hides hang-ups | 160 of 160 matched |
| The same on an overloaded machine, version 1 | 580 of 600 went as predicted. None of the other 20 contradicted the saved rows |
| One booking at a time over HTTP | 16 ms median, 37 ms at the 95th percentile |
| The previous version's own database tests, on the new database structure | 37 of 37 pass, so both can run during an update |
| The live site from India, 340 ms away and back, version 1 | 32 of 32 cases matched the recorded results |

## Known limits
- **Declared backends.** If a tester picks the wrong one, the result is wrong for them.
- **“Sent” isn't “received”.** Unless the agent's program or platform confirms it, the report says that nothing does.
- **What the agent said** comes from a person or the program that ran it. There is no AI judge, on purpose. The rules that read its words were written for English, and leave most clear answers to a person: 76 of 108 in the last set.
- **Only bookings.** Refunds and payments have the same problem, and aren't covered.
- **Retell voice calls, and Vapi, haven't been tried live.**
