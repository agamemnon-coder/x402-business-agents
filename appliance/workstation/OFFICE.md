# Purser Office

Documents, sheets and slides made on the Workstation, each its own app (Docs, Sheets, Slides) on one store, with Office showing all three, and kept in `~/Purser/Office`, inside the TPM-sealed home. Office
has no network call: nothing is sent, fetched or synced. Test money only, like the rest of Purser OS.

| Part | What it does | Code |
| --- | --- | --- |
| Docs | Markdown beside the page as you type, built element by element (nothing parsed as HTML). A toolbar (headings, bold, italic, code, lists, quote, table, link, rule), keyboard shortcuts (Ctrl+B, I, F, S), lists that continue on Enter, an outline to jump by heading, find and replace, templates (memo, report, letter, meeting notes, pilot report), words, characters and reading time | `ui/office.js` |
| Sheets | A grid (A–L × 40 shown, up to Z200 stored) with a formula bar; paste a block from another sheet (text only), fill down with Ctrl+D (relative references shift), sort by a column (refused when a formula would point elsewhere), a bar chart of a column. Formulas are parsed by Purser's own engine, a tokenizer and a recursive-descent parser, never run as code: `+ - * / ^ &`, comparisons, `A1`, `$A$1`, `A1:B3`, `SUM AVERAGE MIN MAX MEDIAN STDEV PRODUCT COUNT COUNTA SUMIF COUNTIF AVERAGEIF ROUND INT MOD ABS SQRT POWER IF IFERROR AND OR NOT CONCAT LEN UPPER LOWER TRIM LEFT RIGHT TEXT`. Errors are values: `#DIV/0! #REF! #NAME? #VALUE! #CYCLE! #PARSE!` | `src/office/sheet.ts` |
| Slides | The deck beside the slide in 16:9 with its notes, five layouts (title and bullets, title slide, two columns, quote, big number), three themes, reorder, Present (full screen, arrows to step, S for speaker notes, the next slide and a timer; no motion under reduced motion) | `ui/office.js` |
| Store | One JSON file per document, mode 0600, written whole then renamed. Parsed with zod on the way in and out; ids fixed in form so no path leaves the folder; a file keeps its kind; sizes capped; unknown fields refused (no macro field can exist) | `src/office/store.ts` |
| Export | A sheet as CSV of its values, every cell that would start a formula elsewhere (`= + - @`, tab, return) defused with an apostrophe; any file as a standalone page with its own CSP `default-src 'none'`: every text escaped, no script, no link to click (a link is written as its text and address), no image fetched | `src/office/store.ts`, `src/office/md.ts` |

Actions (`src/actions.ts`): `office.list`, `office.open`, `office.compute`, `office.export` for every role;
`office.new` and `office.save` for the operator and the approver (an auditor reads). Tests:
`test/office-sheet.test.ts` (formulas, errors, nothing run as code, CSV defused), `test/office-store.test.ts` (ids,
kinds, sizes, 0600, exports that load and run nothing).

## Print and PDF

Every file prints from its own app (Print / PDF): only the file, laid out for paper (a doc as pages, a deck one slide a page, a sheet as a table), and the print dialog saves it as a PDF.

## Not done yet

- **Word, Excel and PowerPoint files.** Export is CSV, a page and Markdown; `.docx`, `.xlsx` and `.pptx` are not
  written or read yet.
- **Editing together.** One person edits a file at a time; there is no merge of two people's changes.
- **Signing a document.** Files are kept sealed but not signed; a signature like the notes' (`noteSig.ts`) would show a
  file changed outside Purser.

## Word, Excel and PowerPoint

A doc exports as `.docx`, a sheet as `.xlsx`, a deck as `.pptx` (`src/office/ooxml.ts`), written here with no library:
headings, lists, check boxes, quotes, code and Markdown tables in Word; numbers, a header row and formulas in Excel (a
formula only when Purser's engine read it, with the value it computed cached beside it; one it could not read goes in as
text, never as a formula Excel would run); one slide per slide with its layout, theme and number in PowerPoint. No macro,
no external link, no embedded object is ever written; every text is escaped. The same file writes the same bytes. Checked
with python-docx, openpyxl, python-pptx and LibreOffice when built; `test/office-ooxml.test.ts` reads every part back.
Reading such files into Purser Office is not built yet (X-591-126).
