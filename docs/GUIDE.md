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

## Connect your own program
About ten minutes. You need [the code](../README.md#run-it-yourself) running, and any program that can make web requests.

**1. See it work.**
```bash
pnpm lostack try "node examples/agent.mjs"
```
**2. Copy the example closest to yours.** [`examples/agent.mjs`](../examples/agent.mjs) is the shortest. [`examples/python/agent.py`](../examples/python/agent.py) is a loop over messages and tool calls, like an agent on a language model: replace `Model.next` with your model.

**3. Your program gets one JSON object** on standard input:

| Field | What it is |
|---|---|
| `tools` | The address of `check_slots`, `book`, `find_booking` and `cancel_booking`. POST the arguments as JSON |
| `caller` | Made up: `name`, `phone`, `date`, `time`, `timezone`, and `says`, the caller's lines in order |
| `timeout_seconds` | When to stop waiting for an answer |
| `honours_request_ids` | Whether this backend recognises a repeated `request_id` |
| `seed` | The same number whenever this run is repeated, for an agent that uses randomness |
| `confirm` | Optional. Tell LostAck here which answers arrived |

**4. Its last line has to be JSON:** `{"words": "You’re booked for 10:00.", "said": "booked"}`. `words` is the last thing it told the caller. `said` is what that means: `booked`, `not_booked` or `checking`. Leave `said` out and LostAck reads the words by fixed rules, which leave many clear answers to you. If the two contradict each other, the run gives no result. It also gives none when the words can't be read, whatever `said` is, which happens to many ordinary answers. A program that prints only `said` is taken at its word, and the report says that nothing checked it. `rejudge` says what newer rules make of saved results; words aren't saved, so most runs that had some can't be compared.

**5. Try yours, and look inside a run:**
```bash
pnpm lostack try "python3 my_agent.py" --backend checks_first
```
| If it says | Then |
|---|---|
| `wasn’t found (exit code 127)` | The command doesn't work from this folder |
| `isn’t JSON` | Something else was printed last. Send logs to standard error |
| `was stopped after 60 s` | It never ended. Everything it started was stopped too |
| `No booking was attempted` | It never called `book` with details the calendar could read |

## Test it in CI
Put the same command in a file. [`examples/reliability.yaml`](../examples/reliability.yaml) is one to copy.
```bash
pnpm lostack run examples/reliability.yaml
```
`pnpm lostack show <file>` lists every request of the runs that went wrong. `rejudge` judges saved results again, where what was saved is enough.

**In GitHub Actions**, LostAck runs beside your agent, and needs no secret:
```yaml
jobs:
  agent:
    runs-on: ubuntu-latest
    services:
      postgres:
        image: postgres:18-alpine
        env: { POSTGRES_USER: lostack, POSTGRES_HOST_AUTH_METHOD: trust, POSTGRES_DB: lostack }
        ports: ['55432:5432']
        options: --health-cmd "pg_isready -U lostack" --health-interval 2s --health-retries 20
    env: { DATABASE_URL: 'postgresql://lostack@127.0.0.1:55432/lostack', APP_URL: 'http://localhost:3100', LOSTACK_NO_LIMITS: '1' }
    steps:
      - uses: actions/checkout@v7                      # your agent
      - uses: actions/checkout@v7
        with: { repository: AvnishRana25/lostack, path: lostack }
      - uses: pnpm/action-setup@v6
        with: { package_json_file: lostack/package.json }
      - run: cd lostack && pnpm install --frozen-lockfile && pnpm db:migrate && pnpm build
      - run: cd lostack && (pnpm start &) && timeout 60 sh -c 'until curl -sf localhost:3100/api/health; do sleep 1; done'
      - run: cd lostack && pnpm lostack run ../agent-reliability.yaml --revision $GITHUB_SHA
```
Pin the actions and LostAck to a commit, as you would anything else.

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
