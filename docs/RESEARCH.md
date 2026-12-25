# LostAck: research

Checked on 25 December 2026, from vendors' docs and project READMEs. No product was tried by hand.

## Is the problem real?
- An agent [confirmed an appointment without calling the booking tool](https://community.retellai.com/t/3496).
- An agent [sent five identical bookings in one turn](https://community.retellai.com/t/3301). Retell's staff explained that each had its own tool-call ID, and that all five "already booked" checks ran before any booking was written.
- **That exact cause is now fixed at Retell.** Its [changelog](https://www.retellai.com/changelog) for 3 August 2026 says agents could fire the same tool call twice in one response, and that each action now fires once per call.
- A timeout followed by a retry can still reach the same gap. Retell's docs warn that [each retry repeats the request](https://docs.retellai.com/build/single-multi-prompt/custom-function.md), and Vapi's say a [timed-out request may still have created the order](https://docs.vapi.ai/tools/api-request/reliability.md).
- A [November 2026 study](https://arxiv.org/abs/2611.23353) found simpler setups repeated the action in 117 of 200 crash-and-replay cases, against 0 of 200 with full safeguards.

**Not found:** how often this happens in real use, or anyone who has paid to have it tested.

## What already exists
**Documented** means its own docs or README describe it. **Not mentioned** means only that the pages read don't mention it. It may still exist.

| | [Cekura](https://docs.cekura.ai/documentation/key-concepts/evaluators/mock-tools) | [Vapi](https://docs.vapi.ai/observability/simulations-advanced) mocks | [Retell](https://docs.retellai.com/test/text-and-audio-tests.md) mocks | [OpsReplay](https://github.com/surendra902/opsreplay) | [IdemProbe](https://github.com/24yash/idemprobe), [IdemCheck](https://github.com/hyukvoid/idemcheck) | LostAck |
|---|---|---|---|---|---|---|
| Error after a "saved" state | Documented | Not mentioned | Not mentioned | Documented | Not mentioned | Built |
| Silence past the agent's timeout | Possible: delays up to 5 s | Not mentioned | Not mentioned | Not mentioned | Not mentioned | Built |
| Retry racing an open transaction | Not mentioned | Not mentioned | Not mentioned | Not mentioned | Simultaneous duplicates | Built |
| Real rows to inspect | Prepared answers | Fixed text | Fixed output | Documented, SQLite | In its demo | Built |
| Result from saved records | Tool check reads the transcript | Not mentioned | Not mentioned | Documented | From HTTP evidence | Built |
| Customer's own agent | Documented | Documented | Documented | Its own agents | No agent involved | Built. **43 live Retell chats.** Not run on Vapi |
| Different backend rules | Not mentioned | Not mentioned | Not mentioned | One | Tests yours | Built, four |
| Repeatable regression runs | Documented | Documented | Documented | Documented | Documented | Built, new. Only used with scripted agents |

**Also relevant**
- [FaultLine](https://github.com/geo-sunil-555/FaultLine): a proxy that loses replies in payment flows.
- [agent-reliability-bench](https://github.com/kishorhange111/agent-reliability-bench): grades an agent on the final database state, with injected 503 errors.
- [Saybooked](https://saybooked.com/), $15 per client a month, and [TurnTune](https://turntune.kzahiri.workers.dev/), $99 a review: both check calls after they happen.
- [Tensile](https://community.retellai.com/t/3699): offered free audits comparing what an agent said with what was saved. Its product site wasn't assessed.
- **Coval and Hamming: not assessed.** Only their docs indexes and pricing pages were seen.

**Correction.** Earlier notes here said no tool described a write that succeeds while its reply is lost. That was wrong. Cekura's stateful mocks can move a call to a "booked" state while returning an error.

## So what is different?
Nothing here is new by itself. The combination is: a customer's own deployed agent, against real transactions, under a declared backend rule, judged by the saved rows, with the blame assigned to the agent or the backend.

Cekura could add most of this. As a subscription the difference is **weak**. As evidence inside a fixed-price audit it is more useful, because the buyer wants an answer and not another tool.

## Platform facts
**Retell**
- Timeout 1 to 600 seconds, default 120. `max_retry` 0 to 5, default 0. Any failure is retried, with backoff, and only the last result reaches the agent.
- The normal body has `name`, `args` and `call`, including the call ID, and `transcript_with_tool_calls`, whose last entry is the current call with its `tool_call_id`.
- "Payload: args only" removes all of those IDs, so we ask for it to be off.
- Requests are signed (HMAC-SHA256 of the raw body and a timestamp) with the customer's own API key, so a hosted LostAck can't verify them without holding that key. Long random links are used instead, plus an optional secret header, which Retell lets you set on each function.
- It won't call localhost. A live run needs a public address.

**Vapi**
- Requests arrive as `message.toolCallList[]`, each with an ID. Several can come in one request.
- [Any reply that isn't HTTP 200 is ignored](https://docs.vapi.ai/tools/custom-tools.md), so refusals are sent as a 200 with an error string.
- [Each call in a message](https://docs.vapi.ai/tools/custom-tools.md) has its own `function.name` and ID, and every ID needs a result. LostAck handles each by its name. Whether Vapi ever puts functions with *different addresses* into one message isn't documented, and hasn't been seen.
- Default timeout is 20 seconds, from 1 to 300. With static IP addresses on, it is [never more than 10](https://docs.vapi.ai/server-url/events.md).
- Function tools don't retry by default. A `backoffPlan` turns retries on, also after a timeout. API Request tools never retry.
- Other events, such as status updates, can arrive at the same address. They get an empty 200 and aren't counted.
- The dashboard's **Test** button sends the bare arguments from your browser, not the real message. So it proves little about a real call.
- Fixed headers can be set on a tool's server, so the optional secret header works here too.

## Seen in 43 live Retell chats, 25 December 2026
- Every request carried a tool-call ID and a chat ID, where the code expected them.
- After 5 seconds of silence Retell hung up, and told its agent `ECONNABORTED ... timeout of 5000ms exceeded`. LostAck saw it 4.4 to 5.0 seconds after the request arrived, so up to half a second went on the way there.
- With `max_retry: 0` Retell sent nothing by itself. When a booking was tried again, the agent chose to.
- Each second try had a **new** tool-call ID. A backend can't use that ID to spot repeats.

## Not checked
- How Vapi behaves in a live run, or Retell on a voice call.
- Reddit, which blocked access.
