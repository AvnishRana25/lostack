# What has been tested, and what hasn't

Three kinds of result are kept apart here, and must never be added together.

| Kind | What it can show | So far |
|---|---|---|
| **Scripted.** Our own two sample agents, no model | That LostAck tells good behaviour from bad | All 32 combinations on the home page, and every test run. Since version 0.4 also an agent in Python that shares no code with LostAck: 64 runs, 16 cases for each of two prompts |
| **Real model, run by us** | How one model, prompt and script behaved | 43 Retell chats, one model, one day |
| **Run by somebody else** | That it's useful outside this project | **None** |

**Sentences** for testing how an agent's words are read are a fourth kind: 877 of them, all written and labelled by AI. [Their scores](../tests/fixtures/claims/README.md) say nothing about agents.

## The matrix
| | Conversations | Failures | Backends | Status |
|---|---|---|---|---|
| Scripted agents | None needed | All 4 | All 4 | Done. Free to repeat: [`1-scripted.yaml`](../examples/matrix/1-scripted.yaml) |
| A Python agent, two prompts | None needed | All 4 | All 4 | Done. Free to repeat: [`5-independent-agent.yaml`](../examples/matrix/5-independent-agent.yaml) |
| Retell chat, `tell-1` | Standard | Saved, not saved | Checks first | **Done**, 40 chats: [the study](CASE-STUDY.md) |
| Retell chat: which advice matters? | Standard | Normal, saved, not saved | Checks first | Planned, 120 chats, about $8.40: [`2-retell-advice.yaml`](../examples/matrix/2-retell-advice.yaml) |
| Retell chat: difficult callers | All 4 | Normal, saved, slow save | Checks first, one per slot | Planned, 240 chats, about $24: [`3-retell-callers.yaml`](../examples/matrix/3-retell-callers.yaml) |
| Retell chat: three models | Standard | Saved, not saved, slow save | 3 of 4 | Planned, 270 chats, about $19: [`retell-270.yaml`](../examples/retell-270.yaml) |
| Vapi chat | Standard | Normal, saved, not saved | Checks first | Planned, 30 chats, about $1.50: [`4-vapi-first.yaml`](../examples/matrix/4-vapi-first.yaml) |
| Retell or Vapi, voice | By hand | Saved, not saved | Checks first | Not planned in code. A web call needs a browser and a microphone, and a phone call needs a number |

### What each kind of evidence is
| | Scripted agent | Stand-in for the platform | Recorded | Live, on today's code |
|---|---|---|---|---|
| Any program or web request | Yes, two in JavaScript and one in Python | | | Yes, by us |
| Retell, by chat | | Yes, written from its docs | **43 chats**, 25 December 2026, version 1 | **Outstanding.** Needs `RETELL_API_KEY`, a public address, and about $0.07 a chat |
| Retell, by voice | | No | No | **Outstanding.** Needs a phone number or a microphone |
| Vapi, by chat | | Yes, written from its docs | No | **Outstanding.** Needs `VAPI_API_KEY`, a public address, and about $0.05 a chat |
| Somebody else's agent | | | No | **Outstanding.** Nobody has tried yet |

**To close the first gap,** with your own key in `.env` and LostAck reachable at `PUBLIC_URL`:
```bash
pnpm lostack run examples/matrix/2-retell-advice.yaml --spend 2 --revision "$(git rev-parse --short HEAD)"
```
```bash
pnpm lostack run examples/matrix/4-vapi-first.yaml --spend 1 --revision "$(git rev-parse --short HEAD)"
```

**See any plan for free.** It contacts nobody:
```bash
pnpm lostack run examples/matrix/2-retell-advice.yaml --dry-run
```
Paid ones also need `--spend`, `PUBLIC_URL` and the platform's key. The costs are estimates. Retell and Vapi both report what a chat really cost, and LostAck starts no run that would pass the limit you give, going by what earlier ones cost. It can't cap what a platform charges, so set a limit there too.

## What their documentation says, checked on 25 December 2026
| | Retell | Vapi |
|---|---|---|
| Drive a chat by API | [Yes](https://docs.retellai.com/api-references/create-chat-completion) | [Yes](https://docs.vapi.ai/api-reference/chats/create) |
| Its log shows each tool result, by ID | Yes, with a `successful` flag | Yes. Whether errors are marked isn't clear |
| Own retries | [`max_retry`, 0 unless changed](https://docs.retellai.com/build/single-multi-prompt/custom-function) | Off unless there is a `backoffPlan` |
| Price of a chat | [Per message, by model](https://www.retellai.com/pricing) | [Not stated](https://vapi.ai/pricing) |

The second row is why LostAck can report that an answer **arrived** on these platforms. By itself it only knows that it sent one. This has been tested against stand-ins written from the docs, and not yet on the platforms.

## If you test your own agent
You'd be the first outside this project. About 20 minutes, with a **staging copy**.

- [ ] Follow [Connect a staging agent](GUIDE.md#connect-a-staging-agent)
- [ ] Run a normal booking first. If that fails, stop: something is set up wrong
- [ ] Run **Saved, no reply** and its twin, at least 3 times each
- [ ] Use only the made-up caller. No real customer, no production calendar
- [ ] Note the platform, model, date and anything that confused you
- [ ] Before you share a report, open it in a private window and check that you're happy with what it shows

What helps most is a report where LostAck was **wrong**. [Open an issue](https://github.com/AvnishRana25/lostack/issues) with the result code, or the JSON download.
