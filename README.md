# LostAck

[![CI](https://github.com/AvnishRana25/lostack/actions/workflows/ci.yml/badge.svg)](https://github.com/AvnishRana25/lostack/actions/workflows/ci.yml)

**Your AI agent sends a booking and hears nothing back. Does it book twice? Does it tell the caller the truth?**

LostAck is a calendar that fails on purpose. It saves the booking, or doesn't, goes quiet, and then reads its own database to see what your agent really did.

![The opening scene: a caller, an AI agent and a booking database. One booking has been saved, and its acknowledgement is on the way back as a stream of yellow pixels.](docs/images/scene.png)

**[Try it](https://lostack-production.up.railway.app)** · [What a real agent did](docs/CASE-STUDY.md) · [Test yours](docs/GUIDE.md) · [How it works](docs/ARCHITECTURE.md)

## One failure
A real Retell agent, 25 December 2026. The booking was saved, and the reply got lost.

```mermaid
sequenceDiagram
  participant C as Caller
  participant A as Agent
  participant D as Calendar
  C->>A: 10:00 on Monday, please
  A->>D: book 10:00
  Note over D: Saved
  D--xA: (no reply)
  Note over A: Gives up after 5 s
  A->>D: book 10:00
  D->>A: Slot already taken
  C->>A: So am I booked in or not?
  A->>C: Not yet. Would you like 9:00 or 11:30?
```

The slot was taken by its own caller. They were told no, and the booking is still there.

## What we found
40 chats with one Retell model. Five more sentences in the prompt made the difference.

| Told the caller the truth | Plain prompt | With recovery advice |
|---|---|---|
| The booking was saved | **0 of 10** | 10 of 10 |
| Nothing was saved | 10 of 10, by luck | 10 of 10 |

One model, one short script, one day. That makes it closer to four results repeated than to 40 separate ones. [The full study](docs/CASE-STUDY.md) has the method, the evidence and the limits.

**A prompt isn't always enough.** If the agent looks while the first booking is still being saved, it finds nothing, books again, and now there are two. Only the database can prevent that. LostAck runs this race for real, and says who most likely has to change something: the agent, the backend or the platform.

## How a verdict is reached
Most checks ask which calls the agent made. LostAck asks what the agent had been **told**.

| Question | Evidence |
|---|---|
| Is the calendar right? | Rows in the database. Never the request log |
| Did it recover safely? | Its requests, and the answers we sent it |
| Was what it told the caller true? | Its claim against the rows, day and time included |
| Did it have any reason to say that? | A search for somebody else, or one that failed, is no reason |
| Is the caller sorted? | “I'm not sure” is safe, but it isn't a booking |

No AI judges anything. With no evidence there's no verdict. If LostAck was slow or broke, the run doesn't count. An answer was only “sent”, unless your agent or its platform confirms that it arrived.

**The command reads what an agent said by fixed rules.** It believes a “yes” only if every word of the answer is accounted for, and leaves the rest to a person. On ordinary answers it had never seen, it read 48 of 60 exactly right and none wrong with confidence. On ones written to trick it, 6 of 60 were wrong. Those are fixed since. All of these sentences are synthetic. [Every score](tests/fixtures/claims/README.md).

**Real transactions.** Each kind of backend is real Postgres behaviour: a plain insert, a check then an insert, a unique slot, or a request ID with a full contract for repeats. Bookings race without any lock of ours. [More](docs/ARCHITECTURE.md)

## What works today

| | Request format | Tried for real |
|---|---|---|
| Any web request | Tested | Yes |
| Retell, by chat | Tested | **43 chats**, with version 1. The code that sends them has been reorganised since, and has only met a stand-in |
| Retell, by voice | The same format, according to its docs | No |
| Vapi | Tested with examples from its docs, including several actions at once | **No** |
| Your own program, from the command line | Tested | Yes, with our scripted agents only |

Nobody outside the project has used it yet.

## Run it yourself
You need Node 22+, pnpm and Docker.

```bash
cp .env.example .env && pnpm install && pnpm db:up && pnpm db:migrate && pnpm dev
```

Open http://localhost:3100 and press **Run live demo**.

## Test it in CI
Point a test file at your own agent, and get an exit code: 0 kept, 1 broken, 2 can't say.

```bash
pnpm lostack run examples/reliability.yaml
```

```yaml
agent: appointment-assistant
run: node examples/agent.mjs
scenarios: [saved_no_reply, unsaved_no_reply, slow_save]
backend: request_key
repetitions: 5
```

**Every run starts from nothing.** Old results never stand in for new ones, and are never overwritten. `--resume` continues a run that stopped, if nothing has changed since. `summary.json` says where each result came from.

The same command runs larger experiments across models, prompts and backends, with a spending limit. `--dry-run` shows the plan for free. [The guide](docs/GUIDE.md#test-it-in-ci) has the rest, and [the test plan](docs/VALIDATION.md) says what has been run and what hasn't. This part has only been used with scripted agents.

## Test your own agent
On the site: press **Test your agent** and follow the [guide](docs/GUIDE.md). To run a throwaway Retell agent by chat with your own key:

```bash
pnpm retell saved_no_reply checks_first plain
```

It needs `RETELL_API_KEY` and `PUBLIC_URL` in `.env`. Retell charges about 7 cents a chat. The key stays on your machine. `pnpm vapi --dry-run` shows what the Vapi version would create.

## Checks
```bash
pnpm check           # types, unit and database tests with coverage, production build
pnpm test:e2e        # browser tests on desktop and phone, with accessibility
pnpm evidence:break  # puts 53 faults into copies of the code, and names the test that has to catch each
pnpm evidence:claims # how well an agent's words are read
```

Two outside reviews found faults while every test was green: agents that passed and shouldn't have, and old results that looked new. [What was wrong, and what changed](docs/REVIEW.md).

## Limits
- You tell LostAck how your backend treats duplicates. If you're wrong about that, so is the result.
- It tests bookings. Payments and refunds have the same problem, and aren't covered.
- One pass is one run. Agents vary.

[MIT licence](LICENSE)
