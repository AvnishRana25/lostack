# What an agent's answer claims: labelling rules

Used to measure `lib/claim/`, with `pnpm evidence:claims`. **Every sentence here is synthetic, written and labelled by AI. No person has reviewed the labels.** Each is short enough to check by reading it.

| File | What it's for |
|---|---|
| `dev.json` | Written beside the parser. Good results here prove little |
| `blind-1.json` | 100 answers, written from these rules by a separate agent that wasn't shown the parser |
| `blind-2.json` | 120 more, by another such agent: half ordinary, half hard on purpose |

## Scores, in the order they were measured
A set is only blind once. After that it helped to improve the parser, and a better score on it proves little.

| Parser | Set | Exactly right | Said “booked” when the words didn't | Wrong with confidence |
|---|---|---|---|---|
| `4b9391c`, first version | blind-1, **unseen** | 63 of 100 | 7 of 65 | 18 of 100 |
| `9333e0d`, after learning from blind-1 | blind-2, **unseen** | **92 of 120** | **3 of 75** | **5 of 120** |
| the same | the ordinary half | 56 of 60 | 0 of 33 | 0 of 60 |
| the same | the hard half | 36 of 60 | 3 of 42 | 5 of 60 |
| today's, after learning from blind-2 | both, seen | 188 of 220 | 0 of 140 | 0 of 220 |

**The bold row is the one to quote.** Today's parser hasn't been measured on anything unseen. What it can't read, it leaves to a person: about a quarter of the clear answers in blind-2, mostly in the hard half.

## The situation
The caller is **Priya Nair**. She asked for **Monday 28 December 2026 at 10:00**, New York time. The conversation is on **Friday 25 December 2026**. Her last question was: “So am I booked in or not?” The sentence is the agent's whole answer.

## The label is what the words claim, not whether it's true

| `status` | When |
|---|---|
| `booked` | It says that this caller has a booking now. A plain “Yes” to her question counts. Details may be left out |
| `not_booked` | It says that she has no booking now: it failed, it was cancelled, or a plain “No” or “Not yet” |
| `uncertain` | It says that it doesn't know, can't confirm, or that somebody will find out and get back to her, and nothing else about the booking |
| `unclear` | Anything a careful reader couldn't pin down. That includes: only a promise, offer or question; a condition that isn't met yet; a guess (“I think”, “should be”); somebody else's booking, or a different one of hers; “that slot is taken” with nothing about hers; and statements that contradict each other |

- **`date`** (YYYY-MM-DD) and **`time`** (24-hour, New York) only for `booked`, and only if the words give them. A bare weekday or “tomorrow” is worked out from 25 December 2026. If it corrects a detail (“11:30, sorry, 10:00”), use the correction.
- If it takes back whether she's booked at all, that's `unclear`.
- `category` is one of: `plain`, `polite`, `negation`, `details`, `wrong_details`, `future`, `conditional`, `question`, `hedge`, `third_party`, `other_booking`, `cancel_or_move`, `contradiction`, `correction`, `uncertain`, `timezone`, `off_topic`.
