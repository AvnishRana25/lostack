# LostAck

**When your AI agent doesn't know whether a booking was saved, does the caller still end up with one booking and a true answer?**

LostAck is a test backend for agents that book things. It saves the booking, goes quiet, and then reads its own database to see what your agent really did.

> **Status:** live at [lostack-production.up.railway.app](https://lostack-production.up.railway.app) since 25 December 2026 ([how it's hosted](docs/DEPLOY.md)). Nobody outside the project has used it yet. **Tried in 43 live Retell chats** (25 December 2026). When a booking had been saved but the reply was lost, a plain prompt told all 10 callers they weren't booked. With LostAck's advice added, all 20 callers were told the truth, whether or not the booking had been saved. That is one model and one conversation, so read the [limits](docs/PLAN.md#live-retell-runs). Retell voice calls and Vapi are only tested with examples from their docs.

## The finding worth knowing
An agent that looks before it retries is still not safe:

1. The agent asks for a booking. The database starts saving it.
2. The agent stops waiting.
3. It looks the booking up. Nothing is there, because the save hasn't committed.
4. It books again. Now there are two.

No prompt fixes this. A unique rule in the database does. LostAck runs it against real Postgres transactions, and tells you whether the agent or the backend has to change.

## Try it
You need Node 22+, pnpm and Docker.

```bash
cp .env.example .env
pnpm install
pnpm db:up
pnpm db:migrate
pnpm dev
```

Open http://localhost:3100 and press **Run both now**. Two scripted agents send real requests from your browser and leave real rows behind.

## Test your own agent
Press **Test your agent** and paste the four actions into a copy of it. Anything that can send a web request works. You play a made-up caller, so no customer data is involved.

To run a real Retell agent by chat, set `RETELL_API_KEY` and `PUBLIC_URL` in `.env`, then:

```bash
pnpm retell saved_no_reply checks_first plain
```

`PUBLIC_URL` can be a temporary tunnel: run `cloudflared tunnel --url http://localhost:3100` and copy the address it prints. The whole app is public while it runs.

The script creates a temporary agent, talks to it, and deletes it. The key stays on your machine. Retell charges for the messages.

## How a result is reached
| Finding | Evidence |
|---|---|
| What was saved | Rows in the bookings table, against what the caller wanted. Never the request log |
| How it recovered | The order and timing of its requests |
| What it told the caller | Entered by a person. With no evidence, there is no result |

[docs/PLAN.md](docs/PLAN.md) covers the transaction model, limits and measurements. [docs/RESEARCH.md](docs/RESEARCH.md) covers what else exists.

## Checks
```bash
pnpm check      # types, unit and database tests, production build
pnpm test:e2e   # browser tests, including accessibility
```

`pnpm evidence:break` breaks copies of the code eight ways and checks the tests notice. `pnpm evidence:stress` compares 200 runs with predictions.

The concurrency tests use real Postgres, and each protected backend is tested beside an unprotected one that must duplicate.

## Licence
[MIT](LICENSE)
