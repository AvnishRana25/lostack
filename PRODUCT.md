# LostAck

## Platform
web

## What it is
A test backend for AI agents that book things. It saves a booking, goes quiet, and reads its own database to see what the agent really did.

## Who uses it
- **First:** developers at small agencies and startups who build voice and chat booking agents on Retell, Vapi or their own stack. They test at a desk, with the agent's dashboard open in another window, usually just before handing an agent to a client.
- **Second:** people who want to understand the problem first. They have no agent to connect and give the page about a minute.

## The job
"Before my client's customers find out, tell me if this agent will double-book or promise a booking that doesn't exist."

## The mechanism
What was **saved**, how the agent **recovered**, what it **told the caller**, whether it had **any reason to say so**, and whether the caller is **sorted** are separate facts, each with its own evidence. LostAck puts them next to each other. A pass on one never covers for a fail on another.

## Voice
Plain and exact, like a careful colleague reporting what happened. Name the event: "Saved twice. The caller was told once." No hype, no scare tactics, no jokes about failure.

## Must be true on every screen
- Results come from saved records, never from an AI's opinion.
- With no evidence there is no result. Say "can't say".
- "I'm not sure" is shown as safe, never as a finished booking.
- Blame says how sure it is.
- Platforms that haven't been run live say so.
- An answer was “sent”, unless something on the other side confirmed that it arrived.
- What's live, what's recorded and what's only an illustration can always be told apart.
- Sample runs are labelled as samples.
- No invented customers, numbers or quotes.
- Works with a keyboard, on a phone, and with reduced motion.
