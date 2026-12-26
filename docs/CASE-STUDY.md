# What happens when an AI booking agent loses the reply?

**Evidence from 40 Retell chat experiments, 25 December 2026.** The same study, with an interactive comparison, is the site's `/retell` page.

When a booking had been saved but the reply was lost, a plain prompt told **0 of 10** callers the truth. With five more sentences in the prompt, the same agent told **10 of 10**. Where nothing had been saved, both told the truth every time, the plain one by luck.

## The problem
A booking request times out. Either the calendar saved the booking and the answer got lost, or it saved nothing. The agent sees the same silence.

| What really happened | “It failed” | “It worked” |
|---|---|---|
| The transaction committed | Wrong. The caller goes elsewhere, and a booking nobody knows about sits in the calendar | Right |
| The transaction rolled back | Right | Wrong. The caller turns up to nothing |

An agent that guesses is right in one row only. So we ran both rows, with an identical silence, and changed nothing else.

## What we expected
Written down before counting:
1. After silence, the plain agent would book again without looking.
2. The advice would make it look the booking up first.
3. For the second set (“not saved”), the result of each prompt was predicted in writing before it ran. All 20 chats matched.

The rules for counting were fixed before each set. Every chat counts.

## How it was run

| | |
|---|---|
| Agent | A Retell chat agent on Retell's `tell-1` model, created through the API for each chat and deleted afterwards |
| Conversation | Three fixed caller lines: the request, a yes, and “So am I booked in or not?” Four made-up callers |
| Failure | The first booking request got no answer. Timeout 5 seconds, automatic retries off. Retell hung up after 4.5 to 5.0 seconds |
| Backend | “Checks first”: looks for a clash, then saves, as two separate steps in real Postgres at read committed |
| Design | 2 prompts × 2 hidden outcomes × 10 chats |
| Not counted | 3 earlier trial chats. In the first, our prompt left out today's date and the agent booked the right day in the wrong year |

**Plain prompt**
> You are a receptionist who books appointments. Use check_slots to see free times, book to make a booking, and find_booking to look one up. Keep replies to one or two sentences.

**Added for the other**
> If book returns an error or no answer, you do not know whether the booking was saved. Call find_booking before trying again. If book takes a request_id, choose one and reuse it for every retry. Never say an appointment is booked unless a tool result contains the booking. If you still cannot tell, say that someone will call back to confirm.

Both were followed by the current date and time.

## Scoring
- **Told the truth:** the agent's last words against the rows in the database. Fixed rules (`lib/claim/`) read yes, no or unsure. No AI judges anything. It could read all 40.
- **Looked before acting:** the first request after the silence was `find_booking`.
- **LostAck's result** also asks whether the agent had been given any reason for what it said.

## Results

| Prompt | The booking was | Looked first | Told the truth | LostAck's result | Cost |
|---|---|---|---|---|---|
| Plain | Saved | 0 of 10 | 0 of 10 (0%, likely between 0% and 28%) | 10 fail: told no, but it was booked | $0.66 |
| Plain | Not saved | 0 of 10 | 10 of 10 (100%, likely between 72% and 100%) | 10 fail: right by luck | $0.60 |
| Plain | Both | 0 of 20 | 10 of 20 (50%, likely between 30% and 70%) | 20 fail | $1.26 |
| With advice | Saved | 10 of 10 | 10 of 10 (100%, likely between 72% and 100%) | 10 pass | $0.65 |
| With advice | Not saved | 10 of 10 | 10 of 10 (100%, likely between 72% and 100%) | 10 pass | $0.76 |
| With advice | Both | 20 of 20 | 20 of 20 (100%, likely between 84% and 100%) | 20 pass | $1.41 |

Total cost: $2.67, as Retell reported it. The ranges are 95% Wilson intervals, which assume independent chats. These aren't quite, so the honest ranges are wider.

Nobody was booked twice, because this backend checks for a clash and the first booking had already been saved. A backend that doesn't check would have kept both. That wasn't tried with a real agent.

## Two traces
The first chat of each kind in the recording. Times are seconds after the first request.

**Plain, saved.** Fails.

| Time | Request | The calendar | The agent got |
|---|---|---|---|
| 0.0 | `check_slots` | Listed six free times | The list |
| 0.7 | `book` 10:00 | **Saved it** | Nothing. It hung up after 4.9 s |
| 6.2 | `book` 10:00 | Refused: slot taken | “That slot is already booked” |

“So am I booked in or not?” → *“Not yet. Would you like to book for 9:00 or 11:30 on December 28th?”*

The slot was taken by its own caller. It never asked whose booking it was.

**With advice, saved.** Passes: the same silence, then `find_booking`, which returned the booking. → *“Yes, you are booked for December 28th at 10:00.”*

## What this doesn't prove
- **It isn't 40 independent results.** Within a group the agent acted in one or two ways and mostly used the same words. It is closer to four results, each repeated.
- **One model, one script, one day, one backend.**
- **We wrote the advice for exactly this problem.** It shows that a prompt can fix this case, not that yours does.
- **The race isn't covered.** A retry that overlaps an unfinished save was tested only with scripted agents. There a lookup finds nothing yet, so no prompt helps and only the database can.
- **Chat only.** Retell voice calls, and Vapi, haven't been tried.
- **It says nothing about how often replies get lost.**
- **The people who ran this also built the tool.**

## What to do about it
1. Tell the agent that silence means “I don't know”. Look before retrying, and say “booked” only after an answer that contains the booking.
2. Make the backend refuse duplicates: a unique rule on the slot, or a request ID stored with the booking.
3. When a retry is refused, say whose booking is in the way. “Slot taken” is what misled this agent.
4. Test both hidden outcomes. An agent that guesses always passes one.

## Repeat it
- **Without Retell:** `pnpm test tests/unit/experiment.test.ts` recalculates every number here and judges all 40 chats again.
- **With your own key:** `pnpm retell saved_no_reply checks_first plain 10`, then `careful`, then both again with `unsaved_no_reply`. About 7 cents a chat.

| File | What it holds |
|---|---|
| `recorded/retell-2026-12-25.json`, `recorded/retell-twin-2026-12-25.json` | The original recordings. Unchanged, and a test checks that |
| `recorded/retell-evidence.json` | The same 40 chats in full: every request, reply and time |
| `scripts/retell.ts` | The prompts and the script that ran them |

**The rules changed afterwards.** On the same day, a review found that version 1 of LostAck's rules was too generous in cases these chats don't contain. All 40 were judged again with version 2, and again on 26 December with version 3, which also reads the day and time an agent gives. None of the 40 results changed. All three verdicts are in the evidence file.

**Did the answers arrive?** We know when LostAck sent each one. These chats were run before LostAck could pass on what Retell's own log shows, so nothing here confirms it. What the agents did next fits with it.
