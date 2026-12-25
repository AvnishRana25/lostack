# LostAck

A test backend for AI agents that book things. It saves a booking, goes quiet, and then reads its own database to see what the agent really did.

Read `docs/PLAN.md` before building, and `docs/DEPLOY.md` before touching anything about hosting. `docs/RESEARCH.md` has the evidence and platform facts. `PRODUCT.md` and `DESIGN.md` guide anything visual.

## Status
See "Milestones" and "Platform status" in `docs/PLAN.md`. Never call a platform supported because example requests pass. Only a live run counts.

## Commands
| Command | What it does |
|---|---|
| `pnpm db:up` | Start local Postgres in Docker (port 55432) |
| `pnpm db:migrate` | Bring the database up to date. After changing the schema, run `pnpm prisma migrate dev --name what-changed` first |
| `pnpm dev` | Run the app at http://localhost:3100 |
| `pnpm test` | Unit and database tests |
| `pnpm test:e2e` | Browser tests |
| `pnpm check` | Types, unit tests with coverage, production build |
| `pnpm record` | Rerun both sample agents through all 32 cases, and save the results the landing page shows |
| `pnpm evidence:break` | Break copies of the code on purpose, and check the tests notice |
| `pnpm evidence:stress` | 200 runs against written predictions, plus speed. Start the app with `LOSTACK_NO_LIMITS=1` |
| `pnpm smoke https://lostack-production.up.railway.app` | Check the live site from outside. Use it after every deploy |
| `pnpm retell` | Run a real Retell agent. Costs money, so ask first |

## How the code is laid out
- `lib/backend.ts` is the booking system under test. Its races and refusals must come from Postgres, never from our own code.
- `lib/store.ts` handles sessions and requests. `lib/verify.ts` decides results, and is pure.
- `Booking` rows are the truth about what was saved. `Attempt` rows are only the trace. The "what was saved" finding must never read the trace.
- `lib/agents.ts` holds the two sample agents. They use real HTTP and must not know which failure they'll meet.
- `recorded/runs.json` is written by `pnpm record`. Never edit it by hand. The two `recorded/retell-*.json` files are the evidence from 40 live chats. Don't change them.

## Rules
- Store the action, its arguments, the platform's IDs, and the agent's last words if someone sends them. Never store access tokens, raw request bodies or full transcripts. Callers are always made up.
- Don't add locks around a session. They would hide the races this exists to test.
- Every test of a protected backend needs an unprotected one beside it that must duplicate.
- If LostAck was too slow for the failure it promised, the run is "not tested". Never judge an agent for our delay.
- No evidence means "can't say". Never fill the gap with a guess.
- Vapi ignores any reply that isn't HTTP 200, so normal refusals go back as 200 with an `error` string. Only a deliberate failure returns 504, and it must look identical whether or not the booking was saved.
- Never invent usage numbers, customers or testimonials. Label sample data as sample data.
- Ask before committing, pushing, deploying, opening a public tunnel, messaging anyone or spending money.
- `docs/BUSINESS.md` is private and must stay out of Git.

## Design skills
Both live in `.claude/skills/` and are not committed.
- **Impeccable** (`/impeccable`), from https://github.com/pbakaus/impeccable. Its automatic edit hook is not installed, and telemetry is off in `.impeccable/config.json`. To reinstall, copy `.claude/skills/impeccable` from that repo.
- **Taste** (`design-taste-frontend`), the v2.6.0 small build from https://github.com/Leonxlnx/taste-skill/releases. Check it against the published SHA-256 before unpacking.

Where they disagree: `PRODUCT.md` and `DESIGN.md` win, then Impeccable for app screens, then Taste for the landing page.
