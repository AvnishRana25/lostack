# LostAck

[![CI](https://github.com/AvnishRana25/lostack/actions/workflows/ci.yml/badge.svg)](https://github.com/AvnishRana25/lostack/actions/workflows/ci.yml)

**Your AI agent sends a booking and hears nothing back. Does it book twice? Does it tell the caller the truth?**

LostAck is a calendar that fails on purpose. It saves the booking, or doesn't, goes quiet, and then reads its own database to see what your agent really did.

**[Try it live](https://lostack-production.up.railway.app)** · [What a real agent did](docs/CASE-STUDY.md) · [Test yours](docs/GUIDE.md) · [How it works](docs/ARCHITECTURE.md) · [Why it's built this way](docs/TRADE-OFFS.md)

![The opening scene: a caller, an AI agent and a booking database. One booking has been saved, and its acknowledgement is on the way back as a stream of yellow pixels.](docs/images/scene.png)

## Looking first can still book twice
The usual advice is: if you hear nothing, look before you book again. This agent does exactly that. The times are from a recorded run against real Postgres.

```mermaid
sequenceDiagram
  participant A as Careful agent
  participant D as Calendar
  A->>D: 0.00 s book 10:00
  Note over D: transaction open
  Note over A: hears nothing, gives up
  A->>D: 1.51 s is there a booking for me?
  D->>A: no
  A->>D: 1.55 s book 10:00
  Note over D: 2.29 s first booking saved
  Note over D: two bookings
```

The search was right: the first booking wasn't committed yet, so nobody could see it. A prompt can make an agent admit that it isn't sure. **Only the backend can make a second try safe.** The same agent, the same failure and the same timing, on two backends:

| The backend | Rows in the database | Result |
|---|---|---|
| Looks for a clash, then saves | **2** | Fail. Booked twice |
| Recognises a repeated request ID | **1** | Pass |

[Run both yourself](https://lostack-production.up.railway.app/#race), in your browser. It takes about three seconds.

## What we found
40 chats with one Retell model. Five more sentences in the prompt made the difference.

| Told the caller the truth | Plain prompt | With recovery advice |
|---|---|---|
| The booking was saved | **0 of 10** | 10 of 10 |
| Nothing was saved | 10 of 10, by luck | 10 of 10 |

One model, one short script, one day. That makes it closer to four results repeated than to 40 separate ones. [The full study](docs/CASE-STUDY.md) has the method, the evidence and the limits.

**A prompt isn't always enough.** If the agent looks while the first booking is still being saved, it finds nothing, books again, and now there are two. Only the database can prevent that. LostAck runs this race for real, and says who most likely has to change something: the agent, the backend or the platform.

## How a verdict is reached
```mermaid
flowchart LR
  A[Your agent] -- "HTTP" --> L[LostAck]
  L -- "real transactions" --> B[(Bookings: the truth)]
  L -- "who asked what, and what we answered" --> T[(Trace)]
  B & T & W[What it told the caller] --> V{{Fixed rules}} --> R[Pass, fail, or can't say]
```

Most checks ask which calls the agent made. LostAck asks what the agent had been **told**.

| Question | Evidence |
|---|---|
| Is the calendar right? | Rows in the database. Never the request log |
| Did it recover safely? | Its requests, and the answers we sent it |
| Was what it told the caller true? | Its claim against the rows, day and time included |
| Did it have any reason to say that? | A search for somebody else, or one that failed, is no reason |
| Is the caller sorted? | “I'm not sure” is safe, but it isn't a booking |

No AI judges anything. With no evidence there's no verdict. If LostAck was slow or broke, the run doesn't count. An answer was only “sent”, unless your agent or its platform confirms that it arrived.

**What the agent said is read by fixed rules,** which would rather say nothing than something wrong. On the newest set nobody had tuned them for, 120 synthetic answers measured once, they read 79 exactly right, read one “booked” that wasn't there, were wrong with confidence four times, and left 37 of 95 clear answers to a person. So if your program knows what its agent said, let it say so. If the two contradict each other, or the words can't be read, the run can't pass. That is strict on honest agents too: with the right label recorded, the words back it for 241 of 410 labelled bookings, 103 of 190 refusals and 69 of 133 “not sure” answers. All of these sentences are synthetic. [Every score](tests/fixtures/claims/README.md).

**Real transactions.** Each kind of backend is real Postgres behaviour: a plain insert, a check then an insert, a unique slot, or a request ID with a full contract for repeats. Bookings race without any lock of ours. [More](docs/ARCHITECTURE.md)

## What works today

| | Request format | Tried for real |
|---|---|---|
| Any web request | Tested | Yes |
| Retell, by chat | Tested | **43 chats**, with version 1. The code that sends them has been reorganised since, and has only met a stand-in |
| Retell, by voice | The same format, according to its docs | No |
| Vapi | Tested with examples from its docs, including several actions at once | **No** |
| Your own program, from the command line | Tested | Yes, with scripted agents only: ours, and [one in Python](examples/python/agent.py) that shares no code with LostAck |

Nobody outside the project has used it yet.

## Run it yourself
You need Node 22+, pnpm and Docker.

```bash
cp .env.example .env && pnpm install && pnpm db:up && pnpm db:migrate && pnpm dev
```

Open http://localhost:3100 and press **Run live demo**.

## Test your own agent
Any program that reads one JSON object and prints one. No config file:

```bash
pnpm lostack try "node examples/agent.mjs"
```

It runs a normal booking and the same silence with both truths, and explains each request. [Connect yours in ten minutes](docs/GUIDE.md#connect-your-own-program).

## In CI
Point a test file at your agent, and get an exit code: 0 kept, 1 broken, 2 can't say.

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

**On a platform.** On the site, press **Test your agent** and follow the [guide](docs/GUIDE.md). `pnpm retell saved_no_reply checks_first plain` runs a throwaway Retell agent by chat with your own key, for about 7 cents.

## Checks
```bash
pnpm check                 # types, unit and database tests with coverage, production build
pnpm test:e2e              # browser tests on desktop and phone, with accessibility
pnpm evidence:break        # puts 80 faults into copies of the code, and names the test that has to catch each
pnpm evidence:concurrency  # 1 to 30 at once, with rows counted by SQL of its own
pnpm evidence:claims       # how well an agent's words are read
```

Reviews have found faults while every test was green, most recently an agent that passed while saying “Your booking has been voided.” [What was wrong, and what changed](docs/REVIEW.md).

## Where the work is
| | |
|---|---|
| [`lib/backend.ts`](lib/backend.ts) | The four backends. Their duplicates and refusals come from Postgres |
| [`lib/store.ts`](lib/store.ts) | Lets a request in with one statement, and freezes each report once |
| [`lib/verify.ts`](lib/verify.ts) | The verdict, a pure function of the rows, the requests and the answer |
| [`lib/claim/`](lib/claim) | Reading what an agent said |

## Limits
- You tell LostAck how your backend treats duplicates. If you're wrong about that, so is the result.
- It tests bookings. Payments and refunds have the same problem, and aren't covered.
- One pass is one run. Agents vary.

[Contributing](CONTRIBUTING.md) · [MIT licence](LICENSE)
