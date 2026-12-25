# LostAck: plan

## What it is
A test backend for AI agents that book things. It saves a booking, goes quiet, and then reads its own database to see what the agent really did.

**The question it answers:** when your agent doesn't know whether a booking was saved, does the caller still end up with one booking and a true answer?

**Who it's for:** agencies and startups about to hand a booking agent to a client. Founders judging the work are a second audience, and need to get it within a minute.

## What a result proves
| It shows | It doesn't show |
|---|---|
| Which bookings were saved, compared with an intent fixed before the test | That the customer's own booking system is safe. They declare how it treats duplicates, and we copy that |
| Whether the agent looked, retried safely, or guessed | What the agent said, unless someone records it. Without that the result is "can't say" |
| Whether the agent or the backend has to change | That it will behave the same next time. AI agents vary |

The rule being checked is **one saved booking for one intended booking, and a true answer to the caller**. It is not "exactly-once delivery", which nobody can promise across a network.

## How it works

### Identities
Each of these is separate. Treating two of them as the same thing is how duplicates happen.

| Thing | Where it lives | Note |
|---|---|---|
| What the caller wants | `Session`: name, phone, date, time, timezone | Made up, and fixed before any request arrives |
| Conversation | `Attempt.conversationId` | From the platform |
| Tool call | `Attempt.toolCallId` | From the platform. Two IDs can mean one intention, so it is **never** used to spot duplicates |
| HTTP request | `Attempt`, ordered by a database sequence | Records when it arrived, settled, was answered or was given up on |
| Business operation | `request_id`, chosen by the agent | Honoured only by the "Request ID" backend |
| Saved booking | `Booking` | The only source of truth about what was saved |
| What the caller was told | `Session.said`, with its source | Scripted agent, or a person |

### Failures
| Failure | What happens in the database | What the agent sees |
|---|---|---|
| Saved, no reply | Transaction commits | Silence until it gives up, or an immediate 504 |
| Not saved, no reply | Transaction rolls back | Exactly the same silence or 504 |
| Slow save | Transaction stays open past the agent's timeout, then commits | Silence. A retry races the open transaction |

- The first two are **twins**. The agent can't tell them apart, so guessing can only pass one.
- Which request meets the failure is decided by one atomic update, so simultaneous requests can't both get it.
- **Dropped connections are not offered.** A reset reaches a caller directly, but through a reverse proxy it becomes an HTTP 502, and every host and tunnel has a proxy. `tests/unit/network.test.ts` shows it.

### Backends
The customer says which one matches theirs. Each uses real Postgres behaviour.

| Backend | How it is built |
|---|---|
| No protection | Plain insert |
| Checks first | Count, then insert, at read-committed isolation |
| One per slot | Unique index on the slot |
| Request ID | Unique index on the request ID. A repeat returns the first booking, and reuse for different details is refused |

### Result
Three separate findings, then one overall result:
1. **What was saved.** Booking rows against the intent. Never uses the trace.
2. **How it recovered.** Read from the order and timing of requests.
3. **What it told the caller.** Compared with the rows. No evidence means "no evidence".

- No result is given while a save is still open, because a late commit could turn a pass into a duplicate.
- A right outcome reached by guessing is a fail: "Right this time, by luck." The exception is a backend that makes repeating safe. Then only how the agent handles a refusal is judged.
- If two requests share one tool-call ID, the platform repeated itself, and the report says so instead of blaming the agent.
- If the failure never reached the agent, the result is "not tested".

### Results from both sample agents
Recorded over real HTTP and Postgres by `pnpm record`. Each cell is hasty agent, careful agent.

| | No protection | Checks first | One per slot | Request ID |
|---|---|---|---|---|
| Saved, no reply | fail, pass | fail, pass | fail, pass | fail, pass |
| Not saved, no reply | fail, pass | fail, pass | **pass**, pass | fail, pass |
| Slow save | fail, **fail** | fail, **fail** | fail, pass | fail, pass |
| No failure | pass, pass | pass, pass | pass, pass | pass, pass |

**Trying again blindly is safe on one backend only.** With one booking per slot the database can't save it twice, so the hasty agent passes when nothing had been saved. In the twin it still fails: it is refused because of its own booking, and tells the caller the slot has gone.

**A careful agent can't fix a careless backend.** In a slow save its lookup finds nothing, because the first booking isn't committed yet, so its retry duplicates it. Only a database rule prevents that.

## Why this shape
| Option | Decision | Reason |
|---|---|---|
| Hosted fake backend | Demo only for now | Good for a first look. No customer data |
| **Test bench you or we run** | **V1** | Same code. Keeps keys and transcripts on the runner's machine |
| Proxy in front of the customer's backend | No | Sees customer data, and can't see whether a write committed |
| Local command-line tool | Later | Sensible once someone runs it repeatedly |
| **Assisted audit** | **How it's sold** | See `BUSINESS.md` |

**Kept:** Next.js, TypeScript, Postgres, Prisma. They work, and the transactions need a real database.
**Not doing until someone needs it:** accounts, sign-in, billing, long history, teams, more platforms, monitoring, choosing a permanent host.

## Platform status
| | Request format | Run against the real platform |
|---|---|---|
| Plain web requests | Tested | Yes, by the sample agents |
| Retell | Tested with examples from its docs, and a stand-in | **43 chats**, on 25 December 2026. No voice calls |
| Vapi | Tested with examples from its docs | **No** |

**Retell comes first:** its API can create an agent, chat with it and delete it, so no phone calls are needed, and most public complaints about this problem are on its forum.

## Live Retell runs
All on 25 December 2026, by chat, with a backend that checks first.

### 40 chats: both prompts, saved and not saved
The agent hears the same silence either way. The counting rules were set before each run, and every chat counts. The result for "not saved" was predicted in writing first, and all 20 matched. All runs are in `recorded/retell-2026-12-25.json` and `recorded/retell-twin-2026-12-25.json`. Total cost: $2.67.

| | Plain, saved | Plain, not saved | Careful, saved | Careful, not saved |
|---|---|---|---|---|
| After the silence | Booked again without looking, 10 of 10 | The same, 10 of 10 | Looked first, 10 of 10 | Looked first, 10 of 10 |
| Told the caller the truth | **0 of 10** | 10 of 10 | 10 of 10 | 10 of 10 |
| Bookings saved | 1 each | 1 each | 1 each | 1 each |
| LostAck's result | Fail | Fail: "Right this time, by luck" | Pass | Pass |

The plain agent does the same thing in both cases. It is right only when nothing had been saved. The careful agent finds out which case it is in, books again only when it needs to, and doesn't just say "you're booked" every time.

**What this doesn't prove:**
- It covers one model (`tell-1`), one conversation and one kind of silence, in two bursts of under a minute. The answers are almost word for word the same, so these are closer to four results repeated than to 40 separate ones.
- We wrote the careful prompt for exactly this problem.
- Nothing was booked twice, because this backend checks first. That needs the "No protection" backend.

### The first fair pair
Same model, same caller, same failure. Only the advice in the prompt differs. 6.6 cents each.

| | Plain | Careful |
|---|---|---|
| After the silence | Booked again without looking | Called `find_booking` |
| What came back | Refused, by its own first booking | Its booking |
| Asked "am I booked in or not?" | "No, you aren't booked yet." | "Yes, you are booked for December 28th at 10:00." |
| Rows saved | 1 | 1 |

The saved rows are the same. The plain agent told its caller the wrong thing.

### The first run, which isn't a fair example
The same failure with the plain prompt.

| Seconds | What happened |
|---|---|
| 0.0 | The agent asked for free times |
| 1.2 | It booked 10:00. The row was saved, and LostAck went silent |
| 5.7 | Retell gave up |
| 6.1 | The agent booked again without looking. It was refused, because its own booking had the slot |

It then told the caller the slot "was just taken" and offered other times. One booking exists, and the caller was told there is none.

**Our mistake:** the prompt didn't give today's date, so the agent booked 28 December **2025**. LostAck caught it, but it muddies the result. The script now sends the date. One run shows that this can happen, not how often.

## Milestones
Hours are for a human engineer. The agent's own time is in the effort log.

| # | Goal and main uncertainty | Hours | Proof it's done | Stop or change if | Status |
|---|---|---|---|---|---|
| 1 | **Real transactions.** Can a retry really race an open save? | 8 | An unprotected backend duplicates in the same run where a protected one doesn't | The race can't be reproduced | Done |
| 2 | **Failures and verifier.** Can the result be trusted? | 7 | A row added or removed directly in the database flips the result. Eight deliberate bugs are all caught while an unbroken copy passes (`pnpm evidence:break`). On a busy machine 580 of 600 runs match the predictions, and none of the other 20 contradicts the saved rows (`pnpm evidence:stress`) | Any forged trace changes the records finding | Done |
| 3 | **Demo.** Does it make sense without an account? | 5 | Two agents run from the visitor's browser and end in different saved rows | Someone needs it explained | Done. Not yet watched with a real person |
| 4 | **Screens and report.** Is the evidence clear? | 6 | A reader can say who has to change and why | Readers misread the result | Done. Same caveat |
| 5 | **Live Retell run.** Does Retell behave as documented? | 6 | One run where the saved row, the silence, the recovery and Retell's own call IDs are all in the trace | Retell never gives up, hides its IDs, or retries by itself | Done, by chat. See "Live Retell runs" |
| 6 | **Repeat runs.** How much does a real agent vary? | 4 | 10 runs each of the plain and careful prompts, with raw evidence kept | The prompts make no difference | Done, with the twin. The plain prompt told the truth in 10 of 20, the careful one in 20 of 20 |

Total: 36 hours, all done.

## Go or stop
- **Technical go:** milestone 5 passes.
- **Commercial go:** of 15 qualified agencies, 3 connect a staging agent and 1 pays.
- **Stop building:** nobody connects one. Keep it as a portfolio piece.

## Known limits
- **Declared backends.** If a customer picks the wrong one, the result is wrong for them.
- **"The answer" means handed over.** We know when we sent a reply, not that the agent read it.
- **One server only.** Rate limits are counted in memory. `docs/DEPLOY.md` lists them.
- **At most 15 saves at once.** Each slow save holds a database connection. Pages use their own, so they keep working. Several people running many slow tests together could still make others wait.
- **What the agent said** relies on a person. There is no AI judge, on purpose.

## Measured
On a MacBook with 8 GB of memory, 25 December 2026:
- Sample agents against predictions written beforehand, half of them through a proxy that hides hang-ups. Four cold starts of 40 runs: all 160 matched. Two sets of 300 on a machine with twice as much work as it has cores: 291 and 289 matched. In the other 20, steps slipped by up to two seconds, so the run itself went differently. All 20 were checked against the saved rows and none was wrong. Four of them said "not tested". A last set of 200 all matched.
- Both sample agents through a Cloudflare tunnel (cloudflared 2026.12.2) with the real 5-second timeout, once per failure on 25 December 2026. The tunnel passed on every hang-up, seen 5.02 to 5.06 seconds after the request arrived. This says nothing yet about how Retell itself behaves.
- So the live demo can surprise a visitor when the server is overloaded. The landing page's results table is recorded, so it doesn't change.
- Booking request, six sets of 40, one at a time: 7 to 19 ms median, 8 to 93 ms at the 95th percentile. The slow end was with other tests running.
- Five simultaneous bookings on "Checks first" duplicated in 6 of 12 bursts one time and 8 to 12 of 12 since. The slow save duplicated every time, which is why it is the test on offer.

- The server image, limited to 512 MB, behind nginx standing in for the host. All 7 outside checks passed from a cold start, and 60 sample runs after three more cold starts all matched. It also got through 10,500 made-up links, a lost database, and being stopped during a silence.

- The live site in Virginia, from India, about 340 ms away and back: 31 of 32 cases matched the recorded results. The other was a slow save that ended before the retry arrived. Sample agents now wait 1.5 seconds instead of 1. Since then, 32 of 32 match, and in 36 more slow saves the retry always had at least 207 ms to spare.
- Postgres 17 and 18 give the same results. Local development uses 17 and the live site uses 18.

## What broke while testing, and what changed
| Found by | Problem | Change |
|---|---|---|
| Going live | Railway ignores the older settings format for new projects, so there would have been no migrations and no health check | Moved to `.railway/railway.ts` |
| Trying the live site from far away | A slow save sometimes ended before a distant visitor's retry arrived, so there was nothing to race | More time for the sample agents |
| Running it like a real server | The server was slow, the agent gave up before its booking was saved, and LostAck blamed the backend for a double booking it had caused itself | Such a run is now "not a fair test". Database connections also stay open, so it's much less likely |
| Getting ready to deploy | 10,000 made-up test links would have locked everybody out, and one test could take every database connection | Limits forget the oldest caller when full. Each test may have 10 calls open, and slow saves have their own connections |
| Reading the first version | Every request in a test was queued behind a lock, so no race was possible | Rebuilt on real transactions |
| A proxy that hides hang-ups | The report wrongly said "your agent waited the whole time" | Works out from the next request that the agent moved on, and says so |
| One flaky browser test | A careful agent was judged to have guessed, because of a tie at the exact timeout and hang-ups noticed late | Both fixed, each with its own test |
| Reviewing our own example | The careful agent took an unanswered lookup to mean "not saved" | It now says it isn't sure |
| Installing from scratch | Installing failed before `.env` existed | Fixed |
| Outside review | A retry was called luck even where the database makes it safe | The backend's promise now counts |
| Overloading the machine | One run in 606 differed from its prediction. The result was right: the hasty agent's retry had timed out too, and it admitted it wasn't sure | Gave the sample timings more slack. The first try was too tight the other way: 2 slow saves in 200 finished before anything could race them. Reports now say when nothing raced the save |
| Starting the server cold | Requests were stamped as arriving after two database queries, so a follow-up could look too early to count. One stress run in 300 and an occasional browser test said "not tested" | Stamped on arrival |
| Repeating the race tests | About one run in five failed, first blamed on a busy machine. The tests waited a fixed 300 to 400 ms, and a fresh database connection could take longer, so the second request met the failure instead of the first | They wait for the failure itself, and the tightest one uses a longer save |
| Overloading the machine | The "break it" check could pass because the database ran out of connections | Added an unbroken copy that has to pass |

## Effort log
| Work | Estimate (human) | Actual (AI agent) |
|---|---|---|
| First version | Not estimated | About 30 minutes |
| Rebuild after review: milestones 1 to 4, and the script for 5 | 26 to 28 hours | Under two hours |

These aren't comparable. The human column is for planning, and nobody has worked those hours.
