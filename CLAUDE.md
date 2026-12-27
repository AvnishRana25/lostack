# LostAck

A test backend for AI agents that book things. It saves a booking, goes quiet, and then reads its own database to see what the agent really did.

Read `docs/ARCHITECTURE.md` before building, and `docs/DEPLOY.md` before touching anything about hosting. `docs/RESEARCH.md` has the evidence and platform facts. `docs/REVIEW.md` lists faults that must not come back. `PRODUCT.md` and `DESIGN.md` guide anything visual.

## Status
See "What works today" in `README.md`. Never call a platform supported because example requests pass. Only a live run counts.

## Commands
| Command | What it does |
|---|---|
| `pnpm db:up` | Start local Postgres in Docker (port 55432) |
| `pnpm db:migrate` | Bring the database up to date. After changing the schema, run `pnpm prisma migrate dev --name what-changed` first |
| `pnpm dev` | Run the app at http://localhost:3100 |
| `pnpm test` | Unit and database tests |
| `pnpm test:e2e` | Browser tests |
| `pnpm check` | Types, unit tests with coverage, production build |
| `pnpm lostack run <file.yaml>` | Test an agent repeatedly, with an exit code. Always starts from nothing. `--resume` continues. `--dry-run` first. Paid platforms need `--spend`, so ask first |
| `pnpm evidence:claims` | How well an agent's words are read. `--errors` lists the mistakes |
| `pnpm record` | Rerun both sample agents through all 32 cases, and save the results the landing page shows |
| `pnpm evidence:break` | Break copies of the code on purpose, and check the tests notice |
| `pnpm evidence:stress` | 200 runs against written predictions, plus speed. Start the app with `LOSTACK_NO_LIMITS=1` |
| `pnpm evidence:concurrency` | 1 to 30 at once, with rows counted by its own SQL. Only for a LostAck on this computer |
| `pnpm lostack try "<command>"` | Test one program three times, without a file. `show` and `rejudge` look at saved results |
| `pnpm smoke https://lostack-production.up.railway.app` | Check the live site from outside, with `--commit`. Use it after every deploy. It deletes what it makes |
| `pnpm retell`, `pnpm vapi` | Run a real Retell or Vapi agent. Costs money, so ask first. `pnpm vapi --dry-run` is free |

## How the code is laid out
- `lib/backend.ts` is the booking system under test. Its races and refusals must come from Postgres, never from our own code.
- `lib/store.ts` handles sessions, requests and reports. `admit` is one SQL statement on purpose: don't split it, and don't hold the session's row during a booking.
- `lib/evidence.ts` works out what the agent had been told. `lib/verify.ts` decides results from that. Both are pure and also run in the browser. `lib/wording.ts` holds the sentences and decides nothing.
- `lib/verdict.ts` holds the result codes. Programs rely on them, so never change what one means. Raise `VERIFIER_VERSION` when the same evidence could get another result.
- `lib/claim/reconcile.ts` compares the recorded answer with the words. A clash is “can't say”, whoever recorded it.
- `lib/claim/` reads what an agent said, by fixed rules. Anything it can't read has to make the whole answer unclear. After changing it, run `pnpm evidence:claims`. The blind sets are blind only once, so say so in their README if you learn from one.
- `lib/delivery.ts` says how far each answer got, and how we know. Never write that an agent “received” something without proof from its side.
- `lib/identity.ts` compares names, numbers and bookings. `lib/phone.ts` decides what is stored of a phone number.
- `Booking` rows are the truth about what was saved. `Attempt` rows are only the trace. The "what was saved" finding must never read the trace.
- `lib/agents.ts` holds the two sample agents. They use real HTTP and must not know which failure they'll meet.
- `lib/shared.ts` holds what may exist only once in the server. The built app loads modules twice, so never count anything in a plain top-level variable.
- `lib/live.ts` runs the demo's agents, with a limit on everything. `cli/command.ts` runs somebody's own program in a process group, and stops all of it.
- `cli/` is `pnpm lostack`. It uses the simulator and rules above, and must not have its own. `cli/provenance.ts` decides whether old and new results may be joined. Results are never overwritten.
- `lib/visual.ts` turns a run into events for the scene and the timelines. It decides nothing. Numbers on a page come from verdicts, never from a page's own counting.
- `components/scene/` is the 3D scene. `stage.ts` acts out steps and knows nothing about bookings. `Poster.tsx` is the same in SVG, and must always work by itself.
- `recorded/runs.json` is written by `pnpm record`. Never edit it by hand. The `recorded/retell-*.json` files are the evidence from 40 live chats. Don't change them. `docs/SAMPLE-REPORT.md` is written by `scripts/sample-report.ts`.

## Rules
- Store the action, its arguments, the platform's IDs, and the agent's last words if someone sends them. Never store access tokens, raw request bodies or full transcripts. Callers are always made up.
- Credit an agent only for what it was told, never for the calls it made.
- A report never changes once `finalisedAt` is set.
- Don't add locks around a booking. They would hide the races this exists to test.
- Every test of a protected backend needs an unprotected one beside it that must duplicate.
- If LostAck was too slow for the failure it promised, the run is "not tested". Never judge an agent for our delay.
- No evidence means "can't say". Never fill the gap with a guess.
- Vapi ignores any reply that isn't HTTP 200, so normal refusals go back as 200 with an `error` string. Only a deliberate failure returns 504, and it must look identical whether or not the booking was saved.
- Never invent usage numbers, customers or testimonials. Label sample data as sample data.
- Ask before committing, pushing, deploying, opening a public tunnel, messaging anyone or spending money.
- An agent only ever gets `token`. The owner's key must never reach an agent, a log or a shared report.
- What's live, recorded or only an illustration must be labelled as that.
- `docs/BUSINESS.md` and `.private/` are private and must stay out of Git.

## Design skills
Both live in `.claude/skills/` and are not committed.
- **Impeccable** (`/impeccable`), from https://github.com/pbakaus/impeccable. Its automatic edit hook is not installed, and telemetry is off in `.impeccable/config.json`. To reinstall, copy `.claude/skills/impeccable` from that repo.
- **Taste** (`design-taste-frontend`), the v2.6.0 small build from https://github.com/Leonxlnx/taste-skill/releases. Check it against the published SHA-256 before unpacking.

Where they disagree: `PRODUCT.md` and `DESIGN.md` win, then Impeccable for app screens, then Taste for the landing page.
