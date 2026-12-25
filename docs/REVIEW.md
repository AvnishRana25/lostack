# The review of 25 December 2026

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
- Requests enter a test one by one, for a couple of milliseconds each. Five simultaneous bookings still duplicate just as often on an unprotected backend, but save 4.2 on average instead of 4.9.
- All 40 recorded Retell chats were judged again. None changed. All 32 results from the sample agents are the same too, because neither ever relied on the faults.
- Two older tests changed what they expect. They altered rows *after* a test was finished and expected the verdict to follow. Reports are now final, so they alter rows before finishing, and a new test checks that nothing changes afterwards.

SECOND_REVIEW_SECTION
