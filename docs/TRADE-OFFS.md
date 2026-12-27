# Why it's built this way, and what it can't do

| Decision | Why | What it costs |
|---|---|---|
| **Real PostgreSQL**, not a simulation | The bugs LostAck looks for live in the gap between two transactions. A simulated race only shows what its author expected | Every test needs a database, and timings depend on the machine |
| **Failures really happen.** A slow save holds its transaction open, and “not saved” is a real rollback | An agent can't be tested on something that only looks like a failure | A slow save holds one connection for up to 9 seconds |
| **The rows are the truth, never the request log** | The log says what was attempted. A row can be missing although its request succeeded in the log, and a second one can come from elsewhere. Tests forge both | Two sources to read, in one snapshot |
| **“Sent” is kept apart from “received”** | We see an answer leave. Only the other side knows that it came. An agent mustn't be blamed or praised for something it may never have seen | Most reports say “unconfirmed”, which reads as less sure than people expect |
| **Judged by what the agent was told**, by when it asked | Making the right call isn't enough: a search for somebody else proves nothing, and an old answer can arrive after a newer one | The hardest code in the project. Two independent models check it |
| **Fixed rules read the agent's words, and may say “can't tell”** | The same words always get the same reading, for free, and nobody has to trust a second model | On unseen answers it leaves two thirds of the clear ones to a person. Let your program print `said` |
| **If the words and the recorded answer clash, neither is used** | Picking one would turn a contradiction into a verdict | Some honest runs give no result |
| **One server and one database** | Limits are counted in memory, and one is plenty for now. `/api/health` says how many there are | A second server would double every limit until the counts move to Postgres |
| **No queue, cache, Redis or tracing service** | Nothing here needs them yet. Numbers about the server go to the log every five minutes | Graphs need something that reads the log |

## Outside its scope
- **Exactly-once delivery.** Nobody can promise that across a network. The rule checked is: one saved booking for one intended booking, and a true answer the agent had reason to give.
- **Your own backend.** You say how it treats duplicates, and LostAck copies that. If you're wrong about it, so is the result.
- **How often agents fail.** A run shows that something can happen. Rates need many runs, more than one model and more than one script.
- **Voice.** Only chat has been tried for real. What speech recognition does to a booking isn't tested.
- **Languages other than English**, for reading what the agent said. `said` works in any.
- **Payments and refunds.** The same problem, and not covered.
- **A spending cap.** LostAck starts no run that would pass your limit, going by what earlier runs cost. It can't stop a platform from charging. Set a limit there as well.
- **Windows**, for running your own program from the command line. It needs process groups, so macOS or Linux.
