# LostAck design

## The idea
A **graphic railway timetable**. Each track is a station (caller, agent, calendar) and each message is a line crossing time between them. A lost reply is a line that sets off and never arrives. A booking is a bar on the calendar's track, so two bars means double-booked. A dashed bar is a save still in progress.

Order and overlap are exact. Long waits are shortened, and the page says so.

The same chart is the landing page demo, the live test, the report and the Retell study. In a report its requests carry the numbers the tables use. It always draws recorded events. Never use it as decoration.

## Colour
German stations print departures on yellow and arrivals on white. Yellow is for what was sent. White is for what is known.

| Token | Value | Use |
|---|---|---|
| `--yellow` | `#FFD21F` | The chart's ground, and the opening and closing of the landing page |
| `--white`, `--sheet` | `#FFFFFF`, `#F4F7F9` | Results, reading and controls |
| `--ink`, `--ink-2` | `#14171F`, `#4A505C` | Text, main buttons, what was said |
| `--blue` | `#1A3FD0` | Requests, focus, hover, selection |
| `--green` | `#05603F` | Saved, pass |
| `--red` | `#B3112A` | Lost, late, refused, fail |

- Blue, green and red always carry those meanings. Never use them for decoration.
- Colour is never the only signal. Lines have labels, and results start with a word: "Pass.", "Safe.", "Fail.", "Can't say." or "Not tested."
- Every text pair is at least 4.5:1, including on yellow.

## Type
Atkinson Hyperlegible Next, for everything. It was drawn so similar characters can't be confused, which matters for times and IDs, and its zero is slashed. System monospace is only for real code.

- Landing and report headlines are large and tight (up to 6rem, -0.035em).
- App headings use fixed sizes.
- Figures are tabular.

## Layout
- The chart runs off the right edge, because time does.
- Rules and space separate things. Avoid cards.
- On phones the chart turns so time runs down the page.

## Motion
One moment: on the landing page and report, the messages draw in order. In a live test, each new message draws once as it arrives. With reduced motion, everything appears at once.

## Words
Say what happened: "Booked twice. The caller asked once." Buttons name their action. Label samples as samples. No small label above headings, no numbered sections.
