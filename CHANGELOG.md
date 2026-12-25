# Changes

## 0.3.0, not deployed yet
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
