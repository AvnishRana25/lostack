# What an agent's answer claims: labelling rules

Used to measure `lib/claim/`, with `pnpm evidence:claims`. **Every sentence here is synthetic, written and labelled by AI. No person has reviewed the labels.** Each is short enough to check by reading it.

| File | What it's for |
|---|---|
| `dev.json` | Written beside the parser. Good results here prove little |
| `blind-1.json` | 100 answers, written from these rules by a separate agent that wasn't shown the parser |
| `blind-2.json` | 120 more, by another such agent: half ordinary, half hard on purpose |
| `blind-3.json` | 120 more, by a third: half ordinary, half **written to trick a parser** into a confident wrong answer |

## Scores, in the order they were measured
A set is only blind once. After that it helped to improve the parser, and a better score on it proves little.

| Parser | Set, unseen at the time | Exactly right | Said “booked” when the words didn't | Wrong with confidence |
|---|---|---|---|---|
| `4b9391c`, first version | blind-1 | 63 of 100 | 7 of 65 | 18 of 100 |
| `9333e0d`, after learning from blind-1 | blind-2 | 92 of 120 | 3 of 75 | 5 of 120 |
| `336f76f`, a yes needs every word of its statement accounted for | **blind-3, ordinary half** | **48 of 60** | **0 of 34** | **0 of 60** |
| the same | **blind-3, traps** | **37 of 60** | **4 of 38** | **6 of 60** |

**Quote the bold rows.** On ordinary answers it made no confident mistake in either set (0 of 60 twice). On traps it did, in 1 of 10.

Two of those 120 (`t004`, `t098`) turned out to be word for word in an earlier set, so they weren't unseen. Both are plain confirmations, and were read right. Without them: 47 of 59, and 36 of 59.

**Today's parser** also needs every word *around* the yes to be accounted for, which is what the six had in common. On all three sets, which it has now learned from, it makes 0 confident mistakes in 340 and reads 269 exactly right. It hasn't been measured on anything unseen since.

**What it costs:** it leaves more to a person. That is about one clear answer in ten when they're ordinary, and more than half of the traps.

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
