# LostAck design

## The idea
**The pixels are the signal.** A message is a flock of small squares on its way somewhere. When a reply is lost, it comes apart and drifts into the dark, and the row it was about stays exactly where it is. The logo, the opening scene, a lost answer in a timeline and the edge between two sections are all this one idea.

**Dark is where the signal travels. Light is where the evidence is read.** The page changes ground when it changes from showing to proving, and the change itself is made of pixels (`Halftone`).

It should feel like a well-made publication about one hard problem. Not a dashboard, and not an advert.

## Colour
Components use roles, never raw colours, so each works on either ground. A section picks one with the class `light` or `dark`. All are in `app/globals.css`.

| Role | On light | On dark | Means |
|---|---|---|---|
| `--ground`, `--raised` | `#F7F6F2`, white | `#191A19`, `#242623` | Page, and things lying on it |
| `--text`, `--muted` | `#1B1C1A`, `#555A54` | `#F7F6F2`, `#B8BBB5` | |
| `--saved` | `#1C6B4D` | `#79C7A4` | Committed, passed, true |
| `--lost` | `#AB3324` | `#F07768` | Lost, duplicated, failed, false |
| `--request` | `#64529F` | `#B9ABDE` | A question on its way |
| `--doubt` | `#6F5A00` | `#F7D84C` | Not known, not tried, can't say |
| `--signal` | `#F7D84C` | `#F7D84C` | The signal itself, and the one main action of a dark section |

- Yellow is an accent. It never fills a section.
- The first four meanings never change, and are never used for decoration.
- Colour is never the only sign. A pass is a filled square, a fail is a cross, luck is a hollow square, and each has its word next to it.
- Text is at least 4.5:1 on its ground. Checked by axe in every browser test.

## Type
| Face | Use |
|---|---|
| **Newsreader** Light | Headlines, verdicts, and words people really said |
| **Geist** | Everything else |
| **Geist Mono** | IDs, times, code, and the labels in the scene |

Headlines are large and tight, up to 5.75rem at -0.03em. Text is 17 px and at most 68 characters wide. Figures are tabular. Newsreader is cut down to one weight: see `app/fonts/README.md`.

## Layout
- Hairlines and space separate things. A box means “this can be picked” or “this is a document”, and boxes are never nested.
- Long pages use `Part`: what it's about on the left, the substance on the right.
- No small label above a heading, no numbered sections, no row of same-sized cards.
- Controls are at least 44 px high. On a phone the timeline turns, so that time runs down the page.

## The scene
`components/scene/`. A caller (a voice), an AI agent (a turned, translucent body with contour lines) and a database (layers, with a drawer for each saved row).

- It acts out **recorded runs**, step by step, from the events in `lib/visual.ts`. It never invents one, and says that it's a recording.
- The agent's surface is calm while it knows, and restless while it doesn't.
- Two drawers mean two bookings. That has to be readable from across a room.
- It loads after the page can be read. Until then, and wherever 3D can't run, an SVG with the same steps is there (`Poster.tsx`).
- It stops when nobody can see it, draws fewer pixels if the machine can't keep up, and takes nothing from the page if it fails.
- It is an illustration. The timeline is the view to trust.

## The timeline
`components/Timeline.tsx`. Three tracks, and time across them. A request is a line down, an answer is a line up, a lost answer breaks into pixels, an open transaction is a dashed bar, and a saved row is a solid one.

- Order and overlap are exact. Long waits are drawn shorter, and the page says so.
- Everything is visible before anybody presses play.
- Every event is also in a list, with what is known about it and how. The list is the text version.
- The same component is in the demo, the report, the study and the live test.

## Motion
160 ms for a control, 360 for a part of a page, 700 for a scene, all with one exponential ease-out. Things move to show an order or a change of state, and for nothing else. Scrolling is never taken over. With reduced motion, everything is there at once.

## Words
Say what happened: “Booked twice. The caller asked once.” Buttons name their action. A recording says it's a recording, a live run says it's live. No hype, and nothing about ourselves that isn't true today.
