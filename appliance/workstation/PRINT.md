# Purser Print

Reports of the OS, made from its own reads, laid out as a briefing: a dark cover with the posture and four facts,
then numbered sections of figures (a threat gauge, a radar of the weak spots, a donut, bars, an area chart over 28
days, the money path's gates as a chain, the agents in their lanes, a payment walked through every gate and the
one-cent change refused), with the detail in tables after. Printed, or saved as an A4 PDF from the print dialog
(`ui/print.js`, app `print`). On screen the figures move (the sweep, the bars, the lines); in print and under reduced
motion they stand still.

| Report | Made from |
| --- | --- |
| Brain report | `brain.command` and `brain.health`: the posture and its reasons, the counts, the weak spots by sector and worst first, the dead zones, the money path's gates, the notes' pulse, the feed |
| Agents report | `brain.flow`: every agent, its lane and what it thinks with, the hand-offs and their gates, a payment step by step and the one-cent-changed refusal (the design, no figure), the events |
| Servers report | `vps.list` and `vps.snapshots`: the Contabo servers and their snapshots ([VPS.md](VPS.md)) |
| Files inventory | `files.list`: each sealed file's name, folder, size, type and hash ([FILES.md](FILES.md)) |
| Documents list | `office.list`: the docs, sheets and decks ([OFFICE.md](OFFICE.md)) |

| What | How |
| --- | --- |
| Nothing new is read | A report asks only calls the desk already answers, with the role's own rights; a call the role may not make shows as not answered |
| Nothing leaves | Printing is the browser's own print dialog; "Save as PDF" writes the file on this machine |
| Nothing runs | Every figure is SVG built element by element, styles through the CSSOM (the desk's CSP loads no image and no inline style); every text is set as text |
| Says what it is | Each page carries when it was made and a foot: test money only, no figure here is a payment |

The Brain's panel has "Print / PDF: brain report", the same report at once.
