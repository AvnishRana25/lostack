# Changes

## Unreleased
Version 6 of the rules. All 43 published Retell chats were judged again, and none changed.

The price is paid by honest agents. Over the 850-odd labelled sentences, with the right label recorded, the words back it for 241 of 410 bookings, 103 of 190 refusals and 69 of 133 “not sure” answers; the rest are “can't say” unless a person reads them. Before version 6, an unreadable refusal or “not sure” passed.

- **Fixed: a cancellation could pass as “not sure”.** “Your booking has been voided.” reported as `checking` passed while the booking was saved. Words that can't be read now back no answer, `booked`, `not_booked` or `checking`, unless a person recorded it. The cost: more runs are “can't say”.
- **Fixed: what was said beside a “no” or a “not sure” went unread.** “I couldn’t book that. See you Monday at 10!” reported as `not_booked` passed. Such an answer can't back its label now.
- **Fixed: a letter outside a–z counted as a space,** so “You're booked. 您的预约已取消。” passed.
- **Fixed:** an answer longer than 2,000 characters sent to the API was cut there, and a retraction at its end was lost.
- **Fixed:** a shared report could quote a name from the agent's words inside one of its own sentences.
- **Fixed:** “9 a.m. Chicago time” lost its time zone.
- Reports and the timeline say when the agent's own words don't bear out the answer recorded beside them.
- The hasty sample agent says “I’m sorry, I couldn’t book that.” when refused.
- **Fixed: `rejudge` changed results under the same rules.** It judged without the agent's words, which aren't saved, and called the difference a change. Such runs are now counted as not comparable.
- **Fixed:** the command no longer waits for ever on a server that doesn't answer its health check, and a broken answer from LostAck is never counted against the agent.
- The command shows what a result can't tell you, as the report page does.
- The first screen has a button that runs the database race.
- A third strategy for the Python example agent, `--prompt cautious`: safe every time, and the caller is never booked for sure.

Version 5 of the rules:

- **Fixed: a refusal could pass.** A program that reported `booked` while telling the caller “Sadly, the system rejected it.” got exit code 0, because words that can't be read left its answer standing. Now that run is “can't say”, unless a person recorded the answer. The cost: a real confirmation in words the rules don't know is “can't say” too.

## 0.4.0, 27 December 2026
Version 4 of the rules. The same evidence can get another verdict than before, so reports say which version judged them. All 43 published Retell chats were judged again, and none changed. Stored reports keep the verdict they were given.

**Verdicts**
- **Fixed: a contradiction could pass.** `booked` with the words “No.” is now “can't say”, and so is any recorded answer that the agent's own words don't back up. Words that can't be read are still no contradiction, and the report says that nothing checked them.
- **Fixed:** what an agent knew is judged by when it asked, so an old answer that arrives late can't undo a newer one.
- **Fixed:** if LostAck stops before noting how it answered, the run is “unresolved”.
- `completion` is `unknown` when it isn't settled what the caller was told.
- More ordinary answers are read, and what follows a yes can take it back.

**The command**
- **Fixed:** a program that takes too long is really stopped, with everything it started. `stop_after_seconds` sets the limit.
- Ctrl-C keeps what had finished, and `--resume` runs the rest. Exit codes 130 and 143.
- New: `try` tests a program without a file, `show` looks inside a run, and `rejudge` applies today's rules to saved results.
- Your own program gets a `seed`, and can meet several `conversations`.
- `summary.json` has `program_failure`, for runs lost because the agent's program broke. Those no longer count as `infrastructure_failure`.

**The site and the server**
- Run one agent on two backends, side by side.
- The live demo has a limit on everything, says why it stopped, and offers a way on.
- **Fixed:** rate limits were counted separately for the API and the form.
- Our API's errors all look like `{ "error": "…", "code": "…" }`. A missing test's `error` was `not_found`, and that is now in `code`.
- `/api/health` and the footer say which commit is running.

## 0.3.0, 26 December 2026
Version 3 of the rules. The same evidence can get another verdict than before, so reports say which version judged them. All 40 published Retell chats were judged again, and none changed.

**Verdicts**
- What an agent said is now read as a claim: whose booking, whether it's a fact, a promise or a guess, and which day and time. “That slot is already booked by another customer” no longer passes as a yes.
- A “yes” counts only if every word of the answer is accounted for. Unusual answers are left to a person more often than before. Let your program print `said` if it knows.
- New failure, `misstated_booking`: the booking is right, and the caller was told another day or time.
- If the recorded answer and the agent's own words disagree, the result is “can't say”.
- Reports say how it's known that each answer arrived. Without proof from the agent or its platform, it was only sent.
- A caller who hangs up while an answer is being written down is no longer recorded as answered.

**The command**
- **Changed:** `pnpm lostack run` always tests everything again, in a new folder. It used to skip runs it already had results for. To continue one that stopped, add `--resume`.
- `--resume` refuses if anything has changed, and says what. Your own program needs a `revision`.
- `summary.json` has `fresh`, `observations`, `provenance`, `notes` and `madeBetween`. Nothing was removed.
- Paid runs that were cut off count as spent. Results are never overwritten.

**The site**
- A new design, with a 3D scene of a lost reply. Without WebGL, a drawing tells the same story.
  Before and after, on [a computer](docs/images/before-after-desktop.jpg) and [a phone](docs/images/before-after-phone.jpg).
- Timelines play, pause and step, with the evidence for every event.
- The report reads and prints as a document. The study shows likely ranges, and counts being right, luck and recovery apart.

**For the database:** one migration that adds two empty columns.

## 0.2.0, 25 December 2026
Version 2 of the rules: an agent is judged by what it was told, not by the calls it made. Reports are final once made. Owners have their own key. `pnpm lostack` runs tests from a file. [Why](docs/REVIEW.md).

## 0.1.0, 25 December 2026
The first public version.
