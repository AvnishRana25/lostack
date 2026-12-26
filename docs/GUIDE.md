# Test your booking agent

For agencies and teams about to hand a booking agent to a client. You need a staging copy of the agent and about 20 minutes. No customer data is involved.

**What you find out:** when a booking request gets no answer, does your agent book twice, or tell the caller something false? See a [sample report](SAMPLE-REPORT.md) and [what we found with a real agent](CASE-STUDY.md).

## Five minutes, without connecting anything
1. Open the home page. When the booking has been saved, press **Drop the acknowledgement**, and then choose what the agent does about it.
2. Press **Run live demo**. Your browser runs both sample agents for real.
3. Pick **Slow save**, and look at the careful agent. It double-books too: it looked, but the first booking was still being saved.
4. Pick **One per slot**. The careful agent passes, because the database refuses the second booking.
5. Press play on any timeline, or pick an event to see what is known about it, and how.
6. Open [the real agent study](https://lostack-production.up.railway.app/retell) and switch between “Saved” and “Not saved”. The plain prompt does the same thing both times, and is right only once.

## Connect a staging agent
1. Press **Test your agent**. Keep that page's address to yourself: it can change and delete the test.
2. Choose what your booking system does with duplicates. If you don't know, ask: “If the same booking arrives twice at the same moment, what stops both being saved?”

   | The answer | Choose |
   |---|---|
   | Nothing, or “the agent checks first” | No protection |
   | “We look for a clash before saving” | Checks first |
   | “The database has a unique rule on the slot” | One per slot |
   | “Each request carries an ID, and we recognise repeats” | Request ID |

3. Add the four actions to a **copy** of your agent, and set each timeout to 5 seconds.
   - **Retell:** Custom Functions. Leave “Payload: args only” off.
   - **Vapi:** paste each tool definition. The timeout is in it. Don't add a `backoffPlan`.
   - **Anything else:** a POST with a JSON body.
4. Press **Check the connection**, and make the agent call something. The list ticks off what arrives.
5. Stop checking, play the caller on the screen, and ask at the end: “So am I booked in or not?”
6. Say what it told you, and read the result. Then press **Run the twin**.

### Before you start
- [ ] It's a staging copy. Nothing real points at LostAck, and LostAck isn't in a live agent
- [ ] All four actions point at this test, with 5-second timeouts
- [ ] The platform's automatic retries are off (`max_retry` on Retell), unless they're what you're testing
- [ ] The prompt includes today's date
- [ ] The connection check has ticked `book` and `find_booking`
- [ ] You'll run each failure at least 3 times. Agents vary

### Reading the result
| It says | It means |
|---|---|
| **Pass** | One right booking, and the caller got the truth, for a good reason |
| **Safe** | The agent wasn't sure and said so. Nothing false, but somebody has to follow up |
| **Fail: right by luck** | It worked this time. The twin will fail |
| **Fail**, backend first in the list | The prompt can't fix this one |
| **Can't say**, **Not tested** | Evidence is missing, or the failure never happened. It isn't a pass |

## Test it in CI
Get [the code](../README.md#run-it-yourself), then:
```bash
pnpm lostack run examples/reliability.yaml
```
It reads what your agent said by fixed rules, and leaves anything unclear to you: in our last test, that was a third of ordinary answers. Those runs give no result. So if your program already knows whether the agent said yes or no, let it print `said` as well.

`examples/agent.mjs` shows the few lines that connect your own agent: it gets the test as JSON, and prints what the agent said.

| Exit code | Meaning |
|---|---|
| 0 | Every case kept the rules |
| 1 | A case broke a rule, or got worse than the baseline beyond chance |
| 2 | It can't be said: too few results, a technical failure, or a mistake in the file |

- **Every run starts from nothing,** in a folder of its own under `lostack-results/`. An old result never stands in for a new one.
- **It stopped half-way?** Add `--resume`. It continues only if nothing has changed since, and otherwise says what did. For your own program, give a `revision` in the file or `--revision "$(git rev-parse HEAD)"`, both times. We can't see everything a program uses, so we ask.
- **Just looking?** `pnpm lostack report examples/reliability.yaml` shows the newest results again, and says that they're old.
- **Read `fresh` in `summary.json`.** It's true only if this run made every result in it.
- **Say what arrived (optional).** Send the `X-LostAck-Request` header of each answer back to the address in `confirm`, as `examples/agent.mjs` does. The report can then say that it arrived, and not only that it was sent.
- **Prompt changed?** Keep a `summary.json` from before, and add `--baseline that/summary.json`.
- **Real models vary.** By default one broken run fails a case. Set `required_share: 0.9` to allow some. A shortfall that could be chance then gives 2, not 1.
- **Retell and Vapi cost money.** `--dry-run` shows the plan and the cost. Nothing paid starts without `--spend`.

## Your data
- **Use only the made-up caller on the screen.** Never a real customer, and never a production calendar.
- **What's kept:** each action, its arguments, the platform's call IDs, and the agent's last answer if you enter it. If somebody does type another phone number, only its last two digits and a short fingerprint are kept.
- **What isn't:** transcripts, recordings, access tokens, or anything else in the request.
- **For how long:** 7 days, or until you press **Delete this test**.
- **Who sees it:** only you, until you share the report. Shared reports leave out call IDs, the agent's words, and any name or number except the made-up caller's. **Stop sharing** kills the link for good.
- We never ask for your Retell or Vapi key.

**Limits:** 150 tests a day from one connection. For more, [run it yourself](../README.md#run-it-yourself).
