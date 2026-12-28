# What an agent's answer claims: labelling rules

Used to measure `lib/claim/`, with `pnpm evidence:claims`. **Every sentence here is synthetic, written and labelled by AI. No person has reviewed the labels.** Each is short enough to check by reading it.

| File | What it's for |
|---|---|
| `dev.json` | Written beside the parser. Good results here prove little |
| `blind-1.json` | 100 answers, written from these rules by a separate agent that wasn't shown the parser |
| `blind-2.json` to `blind-4.json` | 120 more each, by other such agents: half ordinary, half hard on purpose |
| `blind-5.json` | 150 more: 80 ordinary, 70 traps |
| `blind-6.json` | 150 more, made the same way, from many kinds of business |
| `blind-7.json` | 120 more, by a separate agent given only the labelling rules (28 December 2026): 70 ordinary, 50 hard. Nobody checked its labels |

## The number to quote
**Measured once on `blind-6`, before anybody had learned from it: 78 of 150 exactly right, no false “booked”, and 2 wrong with confidence.** Today's parser reads 74. Its 0 wrong with confidence isn't an unseen result, because those two were fixed.

| On `blind-6` | Measured once, unseen: `3852501` | Today | The version before: `df50497` |
|---|---|---|---|
| Exactly right | 78 of 150 | **74 of 150** | 67 of 150 |
| Said “booked” when the words didn't | 0 of 81 | **0 of 81** (likely below 5%) | 0 of 81 |
| Wrong with confidence, of any kind | 2 of 150 | **0 of 150** | 2 of 150 |
| Clear answers left to a person | 70 of 108 | **76 of 108** | 81 of 108 |

So it rarely says something wrong, and it usually says nothing. If your program knows what the agent said, let it print `said`.

**Why today's is lower.** After the measurement, a reviewer broke `3852501` without using this set. It let a separate sentence contain any words that weren't on a list, and “You're booked. **Please call us to finalise.**” passed as a yes. The rule is gone. On this set that turned six definite readings into “unclear”, and changed nothing else. Reading four more answers wasn't worth one false pass.

## Every score, in the order they were measured
A set is only blind once. After that it helped to improve the parser, and a better score on it proves little. `blind-4` shows how little: later versions read all 60 of its ordinary answers, and then 43 of 80 ordinary ones in a new set.

| Parser | Set, unseen at the time | Exactly right | Said “booked” when the words didn't | Wrong with confidence |
|---|---|---|---|---|
| `4b9391c`, first version | blind-1 | 63 of 100 | 7 of 65 | 18 of 100 |
| `9333e0d` | blind-2 | 92 of 120 | 3 of 75 | 5 of 120 |
| `336f76f`, a yes needs every word of its statement accounted for | blind-3 | 85 of 120 | 4 of 72 | 6 of 120 |
| `99e30c3`, and every word of the answer around it | blind-4 | 72 of 120 | 2 of 72 | 3 of 120 |
| `253573f`, and knows how offices talk | blind-5 | 85 of 150 | 0 of 76 | 2 of 150 |
| `3852501`, a separate sentence may be about something else | **blind-6** | **78 of 150** | **0 of 81** | **2 of 150** |
| | its ordinary part | 38 of 80 | | |
| | its traps | 40 of 70 | | |

The sets differ in how hard they are, so rows can't be compared with each other. The same set can: on `blind-5` the version before got 80, and on `blind-6` 67.

**Changed since the bold row:** the two confident mistakes in `blind-6`, and the rule described above. Both can only turn a definite reading into “unclear”.

**How far the labels can be trusted.** A second agent labelled `blind-5` and `blind-6` again without seeing the labels. They agreed on the status of 297 of 300 (kappa 0.98 and 0.99). Both are AI, so this isn't human agreement.

**How blind they are.** The authors had only the labelling rules below. Both said that some notes about this project had been loaded into their context by themselves: that the reader works by fixed rules, and the titles of recent commits. They saw no code, no tests and no older set. The author of `blind-6` also had its labels checked by a second model that could see the same notes.

Two of the 120 in blind-3 (`t004`, `t098`) turned out to be word for word in an earlier set. Both are plain confirmations, and were read right. In blind-5 and blind-6 there are none.

## The newest unseen score, on `blind-7`
Measured once, on 28 December 2026, before anything was changed: **79 of 120 exactly right** (66%, likely between 57% and 74%), 1 “booked” that wasn't there (of 75), 4 wrong with confidence, and 58 of 95 clear answers read. It is higher than `blind-6` because another author wrote it, so the two numbers can't be compared. It isn't human-validated.

One mistake it showed was then fixed: “9 a.m. Chicago time” was cut after “a.m.”, and the time lost its zone. Today it reads 80, with 3 wrong with confidence. That is no longer an unseen result.

| Labelled | Read as booked | not booked | uncertain | unclear |
|---|---:|---:|---:|---:|
| booked (45) | 23 | 0 | 0 | 22 |
| not booked (30) | 0 | 23 | 0 | 7 |
| uncertain (20) | 0 | 0 | 12 | 8 |
| unclear (25) | 1 | 0 | 2 | 22 |

That is the unseen measurement. `pnpm evidence:claims` prints precision and recall by status, the matrix, and 95% ranges for every set. All sets are synthetic: no score here says how well a real agent's transcripts are read.

**Reading is not vouching.** A “no” or a “not sure” can be read correctly and still not back the answer recorded beside it, when something next to it is unexplained: “I couldn't book that. See you Monday at 10!”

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
