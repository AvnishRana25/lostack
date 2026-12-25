# What has been tested, and what hasn't

Three kinds of result are kept apart here, and must never be added together.

| Kind | What it can show | So far |
|---|---|---|
| **Scripted.** Our own two sample agents, no model | That LostAck tells good behaviour from bad | All 32 combinations on the home page, and every test run |
| **Real model, run by us** | How one model, prompt and script behaved | 43 Retell chats, one model, one day |
| **Run by somebody else** | That it's useful outside this project | **None** |

**Sentences** for testing how an agent's words are read are a fourth kind: 337 of them, all written and labelled by AI. [Their scores](../tests/fixtures/claims/README.md) say nothing about agents.

## The matrix
| | Conversations | Failures | Backends | Status |
|---|---|---|---|---|
| Scripted agents | None needed | All 4 | All 4 | Done. Free to repeat: [`1-scripted.yaml`](../examples/matrix/1-scripted.yaml) |
| Retell chat, `tell-1` | Standard | Saved, not saved | Checks first | **Done**, 40 chats: [the study](CASE-STUDY.md) |
| Retell chat: which advice matters? | Standard | Normal, saved, not saved | Checks first | Planned, 120 chats, about $8.40: [`2-retell-advice.yaml`](../examples/matrix/2-retell-advice.yaml) |
| Retell chat: difficult callers | All 4 | Normal, saved, slow save | Checks first, one per slot | Planned, 240 chats, about $24: [`3-retell-callers.yaml`](../examples/matrix/3-retell-callers.yaml) |
| Retell chat: three models | Standard | Saved, not saved, slow save | 3 of 4 | Planned, 270 chats, about $19: [`retell-270.yaml`](../examples/retell-270.yaml) |
| Vapi chat | Standard | Normal, saved, not saved | Checks first | Planned, 30 chats, about $1.50: [`4-vapi-first.yaml`](../examples/matrix/4-vapi-first.yaml) |
| Retell or Vapi, voice | By hand | Saved, not saved | Checks first | Not planned in code. A web call needs a browser and a microphone, and a phone call needs a number |

**See any plan for free.** It contacts nobody:
```bash
pnpm lostack run examples/matrix/2-retell-advice.yaml --dry-run
```
Paid ones also need `--spend`, `PUBLIC_URL` and the platform's key. The costs are estimates. Retell and Vapi both report what a chat really cost, and LostAck stops at the limit you give.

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
