# Purser Office

Documents, sheets and slides made on the Workstation and kept in `~/Purser/Office`, inside the TPM-sealed home. Office
has no network call: nothing is sent, fetched or synced. Test money only, like the rest of Purser OS.

| Part | What it does | Code |
| --- | --- | --- |
| Docs | Markdown on the left, the page on the right as you type, built element by element (nothing parsed as HTML). Headings, lists, quotes, code, tables, bold, italic. Word count and reading time | `ui/office.js` |
| Sheets | A grid (A–L × 40 shown, up to Z200 stored) with a formula bar. Formulas are parsed by Purser's own engine, a tokenizer and a recursive-descent parser, never run as code: `+ - * / ^ &`, comparisons, `A1`, `$A$1`, `A1:B3`, `SUM AVERAGE MIN MAX COUNT COUNTA ROUND ABS IF AND OR NOT CONCAT LEN UPPER LOWER`. Errors are values: `#DIV/0! #REF! #NAME? #VALUE! #CYCLE! #PARSE!` | `src/office/sheet.ts` |
| Slides | The deck beside the slide in 16:9 with its notes, three themes, reorder, Present (full screen, arrows to step; no motion under reduced motion) | `ui/office.js` |
| Store | One JSON file per document, mode 0600, written whole then renamed. Parsed with zod on the way in and out; ids fixed in form so no path leaves the folder; a file keeps its kind; sizes capped; unknown fields refused (no macro field can exist) | `src/office/store.ts` |
| Export | A sheet as CSV of its values, every cell that would start a formula elsewhere (`= + - @`, tab, return) defused with an apostrophe; any file as a standalone page with its own CSP `default-src 'none'`: every text escaped, no script, no link to click (a link is written as its text and address), no image fetched | `src/office/store.ts`, `src/office/md.ts` |

Actions (`src/actions.ts`): `office.list`, `office.open`, `office.compute`, `office.export` for every role;
`office.new` and `office.save` for the operator and the approver (an auditor reads). Tests:
`test/office-sheet.test.ts` (formulas, errors, nothing run as code, CSV defused), `test/office-store.test.ts` (ids,
kinds, sizes, 0600, exports that load and run nothing).

## Not done yet

- **Word, Excel and PowerPoint files.** Export is CSV, a page and Markdown; `.docx`, `.xlsx` and `.pptx` are not
  written or read yet.
- **Editing together.** One person edits a file at a time; there is no merge of two people's changes.
- **Signing a document.** Files are kept sealed but not signed; a signature like the notes' (`noteSig.ts`) would show a
  file changed outside Purser.
