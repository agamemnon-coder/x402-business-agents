# The Finder's lab

Made-up Dutch firms, each with twelve months of supplier invoices and a list of what is truly in them, written by
someone who never saw the Finder's code. Every company, address, account (`NL00TEST...`) and amount is invented.
`test/finder-lab.test.ts` runs the Finder ([docs/finder.md](../../docs/finder.md)) over all of them. **Lab figures only:
never for the website, and no promise about a real company's invoices.**

"First run" is the honest column: the Finder had never met those suppliers' layouts. "Now" is after its reading was
improved with that same firm in view, so it says that nothing broke, not how good it is.

| Firms | What is in them | First run: found, missed, wrong | Now: found, missed, wrong |
|---|---|---|---|
| a, b, c | 30 | 20, 10, 22 | 30, 0, 0 |
| d, e | 26 | 8, 18, 2 | 23, 3, 0 |
| f, g | 27 | 10, 17, 3 | 24, 3, 0 |
| h, i | 27 | 15, 12, 3 | 22, 5, 0 |

The last row's first run is the figure to go by: of what is truly there, a little over half is found at the first
meeting, and few of the findings are wrong. The Finder misses more than it finds wrong, on purpose.

A finding counts as found when its kind, supplier and an invoice match the list, and its amount is checked to 1%. The
fields come from Purser's rule-based reader, without a model.
