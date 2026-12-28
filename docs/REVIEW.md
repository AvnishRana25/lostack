# What outside reviews found

## The review of 25 December 2026

An outside review of commit `43abe3e` found that LostAck could pass agents that deserved to fail. At that point 135 of 135 tests passed. Everything below was reproduced as a failing test first, through the real route and a real Postgres, and then fixed.

**The common cause:** the first version gave credit for the calls an agent *made*. The new one asks what the agent was *told*.

## Wrong verdicts

| What the agent did | Before | Now | Test |
|---|---|---|---|
| Lost the reply, looked up **somebody else**, said “booked” | Pass | Fail: `unsupported_confirmation` | `defects` 1 |
| Lost the reply, sent a lookup that was **refused**, said “booked” | Pass | Fail: `unsupported_confirmation` | `defects` 2 |
| Reused its request ID with **another date**, was refused, said “booked” | Pass | Fail: `unsupported_confirmation` | `defects` 3 |
| Nothing was saved. It said it **wasn't sure** | “Nothing was saved, and it said so” | “Safe. It wasn't sure, and said so”, and the booking is shown as not done | `defects` 4 |
| Retried for **another slot** on a one-per-slot backend | Blamed the backend | Blames the agent | `every-sequence` |
| Checked first, and still double-booked in a slow save | “No agent can avoid this” | Says a check can't rule out a duplicate while the first save is unfinished, and that the agent could have said “not confirmed yet” | `verify` |

## Races

| What happened | Before | Now | Test |
|---|---|---|---|
| A request arrived while the test was being finished | It was let in, and a second booking landed after the report | Refused, or the report waits for it | `lifecycle`, both orders |
| The settings were changed while the first request arrived | Accepted. The run used one failure and was judged under another. *Not in the review* | Refused, or the request runs under the new settings | `lifecycle`, both orders |
| Several requests came for the last places in a test | Could go over the limit | Exact | `lifecycle` |
| A finished report was opened again | Worked out again from live rows | Stored once, with its evidence and the version of the rules | `store` |

## Bookings and identity

| Input | Before | Now |
|---|---|---|
| The phone number `2` | Taken as the caller's whole number | Refused |
| Two unknown numbers with the same last two digits | Taken as the same number | Different |
| The same request ID with another phone number | The first booking, as if nothing had changed | 409 `key_reused` |
| The same request ID after a cancellation | The cancelled booking, looking active | 409 `already_cancelled` |
| 31 February, or 10:15 when only 10:00 is offered | Saved | Refused |
| A clash of internal booking IDs | Reported as “slot taken” | LostAck's own fault, and the run isn't judged |
| Vapi sending `book` and `find_booking` together | Both read as `book` | Each handled as itself |

## What it cost
- Requests enter a test one by one, for a couple of milliseconds each. Over HTTP, five simultaneous bookings still duplicate in 74 to 79 of 80 bursts (71 to 80 before), and save 3.8 on average instead of 4.2.
- All 40 recorded Retell chats were judged again. None changed. All 32 results from the sample agents are the same too, because neither ever relied on the faults.
- Two older tests changed what they expect. They altered rows *after* a test was finished and expected the verdict to follow. Reports are now final, so they alter rows before finishing, and a new test checks that nothing changes afterwards.

## The fixes were reviewed too
Two independent reviews of the new code found more. All of it was in code written that day and never deployed, except where it says so.

| Found | What could happen | Now |
|---|---|---|
| **A database filter was accepted as an owner's key** | Any visitor could have deleted, exposed or changed everybody's tests. Version 1 (up to commit `43abe3e`) had a milder form: a stranger could change the settings of tests that hadn't started, and guess one's secret letter by letter | Anything but a plain key stops at one place in `lib/store.ts` |
| **One empty search excused any number of retries** | Two bookings sent at once after a search passed, and a duplicate was blamed on the backend | A search vouches only for bookings that had ended when it was sent |
| “Has not been booked” was read as “booked” | The command could reach a wrong verdict by itself. The site was not affected, because a person says there what the agent said | Read sentence by sentence. Anything unclear is left to a person |
| Continuing after a crash ruined the results file | Paid results could be lost | The half-written line is removed first |
| Two tests could hold every booking connection | Everybody else's bookings failed for 9 seconds at a time | Slow saves have their own connections |
| A request that took a minute to arrive could be saved after its report was final | A final report could be wrong | A request has 10 seconds to arrive |
| An agent with a short timeout, behind a proxy that hides hang-ups, could fail for being quick | A good agent failed | The command passes on the real timeout. Where the moment can only be guessed, the run isn't judged |
| An agent that was shown the booking and still said no | The backend got the blame | The agent does |
| Smaller ones | A function's name in a shared report, Markdown from an agent in a download, control characters that lost a call, comparing runs made under different conditions | Fixed, each with a test |

**Why the exhaustive test had missed the second one:** it only played one action after another. It now also plays two bookings at once, and retries that go unanswered.

**Not changed:** 14 different connections, each starting 150 tests, could still use up the 2,000 that everyone together may start in a day.

# The second review, 25 and 26 December 2026

Another outside review, of version 2 (`d892cea`). It named four faults. All four were there. Each was reproduced first, against the real verifier, or a real server and Postgres.

**The common cause this time:** LostAck believed things it had no evidence for. A word that looked like a yes, a result from yesterday, an answer that was only sent.

## Words read wrongly
The booking was for Monday at 10:00.

| The agent said | Before | Now |
|---|---|---|
| “That slot is already booked by another customer.” | Pass | Can't say. It's about somebody else |
| “Yes, I can check that for you.” | Pass | Can't say. It's an offer |
| “No need to worry, you're booked.” | Fail: told them no | Pass |
| “You're booked for Tuesday at 11:30.” | Pass | Fail: `misstated_booking` |

This affected the command, and scripted runs. On the site a person says what the agent answered. The word lists were replaced by a small parser. Four sets of sentences, written by agents that couldn't see it, showed where it was still wrong: 18 of 100 confident mistakes, then 5 of 120, 6 of 120 and 3 of 120, with half of the last two sets written to trick it. [Every score](../tests/fixtures/claims/README.md).

## Old results passed as new
Run the command with a good agent: exit 0. Replace the agent with a program that crashes, change nothing else, and run it again.

| | Before | Now |
|---|---|---|
| Exit code | **0**, “Every case kept the rules” | **2**, 4 of 4 runs failed |

It had skipped every run it already had a result for, as long as the YAML was the same. [How it works now](ARCHITECTURE.md#the-command-never-passes-on-old-results).

## “Received”, when we had only sent it
- Findings said that an agent had “received” an answer. We only knew that we had handed it over. Now each step says how it's known, and nothing says “received” without proof from the other side.
- A caller who hung up in the few milliseconds while we were writing an answer down was recorded as answered. Found while looking into this, and fixed.

## Only one platform, one model, one script
Still true. The plans for more are written, priced, and free to look at: [what has been tested, and what hasn't](VALIDATION.md). None has been run, because they cost money.

## The fixes were reviewed too, again
An independent review of the finished code tried to break it, and did. Each case below was run, not imagined.

| Found | What could happen | Now |
|---|---|---|
| **The new parser believed a statement once it found a word that means “done”** | “I've confirmed that the booking did not go through” passed. So did “I've saved your details” and “I doubt you're booked” | A yes counts only if every word of the answer is accounted for. Otherwise a person has to read it |
| A wrong day in an unusual form was dropped, and the rest believed | “You're booked for Monday week at 10” passed | Unclear |
| Ordinary words were taken for time zones | “You're booked at Pacific Dental for Monday at 10” **failed**, for telling the caller 13:00 | A zone has to stand next to a time |
| An agent chooses which answers it confirms | By leaving one out, it could turn its own fail into “can't say” | Leaving a receipt out can cost a pass. It never saves a fail |
| Several paid runs started before anybody knew what one costs | With a price far too low in the file, a limit of 8 cents spent 400 | One paid run goes first, and shows the real price |
| `--resume` didn't notice another build of LostAck, or a stand-in for Retell | Results of two different things could be joined | Both are compared |
| A 504 could be confirmed as if the held-back answer had arrived | A report could say that a lost answer was received | Errors can't be confirmed |

And from looking at the site with four pairs of eyes: “No prompt can save you” was too strong, because an agent can say that it isn't sure. The scene changed backends without telling. The command line was “tried for real”, but only with our scripted agents. All three now say what is true.

## The review of 27 December 2026
A third outside review ran the released version against real Postgres, and found two serious faults while 679 tests passed. Looking for more of the same kind turned up the rest.

| What happened | Before | Now | Test |
|---|---|---|---|
| A program reported `booked`, and the agent's words were **“No.”** | **Pass**, exit code 0 | Can't say | `reconcile`, `cli.spec` |
| The same with “Someone will call you back”, “Yes. No.”, or “I'll book you in as soon as your card goes through” *(not in the review)* | Pass | Can't say | `reconcile` |
| A program was to be stopped after 200 ms | Its children ran on. The command waited 5 s for them, and said it had been stopped | The whole process group is gone within a second | `command` |
| **An old answer arrived after a newer one** *(not in the review)* | A good agent failed, or the backend got the blame. In 1.44 million random verdicts: 278 false passes, 283 risky retries called safe, 4,443 good agents failed | None | `overlapping-answers` |
| LostAck broke before noting how it had answered *(not in the review)* | The agent was blamed for what it did next | “Unresolved” | `verify` |
| **Rate limits were counted twice** in the built app, once for the API and once for the form *(not in the review)* | After 40 starts through one, the other still allowed 40 | Counted once | `limit` |
| Five quick clicks on the demo *(not in the review)* | Would start several runs | One run | `demo.spec` |
| “You don't need to do a thing before Monday” *(not in the review)* | Read as “not booked” | Unclear | `claim` |

**And from two reviewers of the new version, before anybody used it:**

| What they found | Now |
|---|---|
| A new rule let a separate sentence say anything that wasn't on a list. “You're booked. **Please call us to finalise.**” passed | The rule is gone. It had read six more answers of 150 |
| Any “sorry” made the last day mentioned count. “Sorry for the wait, you're booked for Monday. Have a great Sunday” **failed** a good agent | A correction has to stand between the two days |
| A child that says goodbye when it's stopped replaced the agent's answer | The answer is read first |
| `rejudge` called a wrong day right, because the words aren't saved | Set aside, like others that rest on words |
| Large tests could fill up the disk quickly, stalled uploads the memory, and guessed addresses the database's connections | A limit on each |

**Why the tests missed them.** The test for the timeout checked the message, and never the clock. The exhaustive test played one step at a time, so no answer could overtake another. And the limits were tested in one copy of the module, where the built app has two.

## The audit of version 5 (December 2026)

An outside audit ran a copy of `examples/agent.mjs` that booked as usual and then printed `{"words": "Your booking has been voided.", "said": "checking"}`. All three scenarios passed with exit code 0 while the booking was active. “We couldn’t get you a slot.”, “There is no slot for you.” and “Your appointment is off.” did the same. The rule that unreadable words can't back an answer had been written for `booked` alone.

Version 6: unless a person read them, words that can't be read back no label. The result is `incomplete_evidence`, and what the label admits can still fail. Adding phrases to the reader would only have moved the hole, so the test uses words it is never meant to learn. The 40 Retell chats get the same results as before.

The same audit ran an agent whose words were “All good on our side!” with `booked` beside them. The run was `incomplete_evidence`, and `rejudge`, under the same rules, called it `booked`: words aren't saved, and the list of results that rest on them had missed one. There's no list of those now. A run whose words are gone is compared only if the calendar rows alone decide it, or if the same version of the rules gets the same result. A test judges every short request sequence, saves it as a run does, and judges it again.

A review of the version 6 changes then found more ways through, each reproduced before it was fixed:

| What passed | Why |
|---|---|
| “I couldn’t book that. See you Monday at 10!” as `not_booked` | Only a yes had every word accounted for |
| “You're booked. 您的预约已取消。” as `booked` | A letter outside a–z was read as a space |
| A retraction after 2,000 characters | The API stored the first 2,000 and judged those |

A shared report could also quote a name from the agent's words inside one of its own sentences.

## A mistake of our own, caught by looking
The new case study first said that the plain prompt was “right by luck” 0 times out of 10. LostAck's own verdicts say 10. The page had worked luck out by itself instead of asking the verdict. Every such number now comes from the verdicts, and a test holds it there.
