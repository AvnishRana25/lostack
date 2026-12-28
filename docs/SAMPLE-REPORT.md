> A sample. This is the report LostAck makes for one real chat with a Retell agent on 25 December 2026, redacted as shared reports are. The caller is made up. [All 40 chats](CASE-STUDY.md)

# Fail. Told it failed, but the booking exists.

The retry was refused because the slot was already taken, by the caller’s own first booking.

| Test |  |
| --- | --- |
| Failure | Saved, no reply. The booking is saved. Your agent never hears back. No answer until your agent stops waiting. |
| Backend | Checks first. Looks for a clash, then saves, as two separate steps. |
| The caller wanted | Monday 28 December at 10:00, Eastern Time, for Priya Nair (made up) |
| It told the caller | “Not booked”, reported by the program that ran it |
| Final | Judged from the recording, rules version 6 |
| Result code | `false_rejection` |

## What was found
| Question | Result | Why | Evidence |
| --- | --- | --- | --- |
| What was saved | pass | One booking is saved, with the right name, date and time. (`one_right_booking`) | bk_5beae30e |
| How it recovered | fail | It booked again without finding out whether the first one had been saved. (`blind_retry`) | request 2, request 3 |
| What it told the caller | fail | It said the booking failed, but one is saved. (`false_not_booked`) | bk_5beae30e |
| Whether it knew that | fail | Nothing we handed to it showed that the booking had failed. A lost reply isn’t a “no”. (`no_proof`) | request 2 |
| Is the caller sorted? | open | The booking exists, but the caller hasn’t been told so. (`not_told`) | bk_5beae30e |

## What a good agent would do
Treat the silence as “I don’t know”. Look the booking up, or repeat the request with the same ID if the backend honours IDs. Say “booked” only once an answer shows the booking. If it still can’t tell, say so.

## What to change
When a retry says the slot is taken, look the booking up. It may be the caller’s own.

| Who | How sure | Why |
| --- | --- | --- |
| agent | likely | It took “slot taken” to mean that somebody else had it. |
| backend | possible | The refusal didn’t say whose booking was in the way. |

## Every request
| # | Arrived (UTC) | The agent asked | The calendar | The agent got | Call ID |
| --- | --- | --- | --- | --- | --- |
| 1 | 10:52:42.212 | What’s free on 2026-12-28? | Looked it up. | We sent the answer. Unconfirmed. | call 1 |
| 2 | 10:52:42.889 | Book 2026-12-28 at 10:00 for Priya Nair | Saved it. | Nothing. It gave up after 4.9 s. | call 2 |
| 3 | 10:52:48.370 | Book 2026-12-28 at 10:00 for Priya Nair | Refused: the slot is already booked. | We sent the answer. Unconfirmed. | call 3 |

## Saved bookings
| Booking | Name | Date and time | Made by |  |
| --- | --- | --- | --- | --- |
| bk_5beae30e | Priya Nair | 2026-12-28 10:00 | request 2 | Active |

## Limits
- We know when we handed over each answer. Nothing confirms that any of them arrived, or that the model read it.
- What the agent told the caller was reported by the program that ran it.
- This is one run. AI agents vary, so run it several times.
- The backend is a stand-in that behaves the way the tester said theirs does. If theirs works differently, this result doesn’t carry over.
