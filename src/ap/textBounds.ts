// How much text of a document the checks read (24 Dec 2026). Every check in src/ap and src/policy runs over the words of
// a document somebody else wrote. Their patterns cost no more than the text is long, or little more, but there is no such
// promise for text of any length: one line of 25,000 characters in a small PDF once took more than 30 seconds, and the
// invoice was lost with the request that read it. So a text far longer than an invoice's is not given to the checks at
// all. It is never cut: a part of an invoice read as if it were the whole hides what the rest says. The invoice is held
// for a person as not read in full (finding no_text), who types the amounts or asks for another PDF. Where the amounts were
// read all the same (an e-invoice's own fields, or a PDF filed before these bounds), they stand, and the finding is
// not_read_in_full: a person reads the rest and says so (src/lib/holdClear.ts).
//
// The bounds are far above an invoice: the longest line of every sample in this repository is under 400 characters, and
// 100,000 characters is some 35 full pages. test/hostile-long-lines.test.ts times the checks at the bounds.

import { writtenLength } from "../lib/marks.js";

/** The longest line the checks read. */
export const LINE_MAX = 4_000;
/** The most characters, and the most lines, the checks read of one document. */
export const TEXT_MAX = 100_000;
export const LINES_MAX = 5_000;
/** The longest run of white space, over lines, the checks read: a pattern may look past white space for what follows. */
export const BLANK_MAX = 1_000;

/** What a person reads on such an invoice, in the two languages of the pages (src/ap/notRead.ts, src/ui/i18n.ts). */
export const NOT_IN_FULL = "Purser did not read this in full: its text is far longer than an invoice's. Type the amounts yourself, or upload the PDF your supplier sent.";

/** The same where the amounts were read: from the e-invoice's own fields, or before the bounds were there. */
export const REST_NOT_READ = "Purser did not read this in full: its text is far longer than an invoice's. The amounts were read; a person reads the whole document before anything is paid.";
/** The finding that says so, and that no payment is filed over (src/ap/pay.ts): a person ends it, for that invoice as it is. */
export const NOT_READ_IN_FULL = "not_read_in_full";
/** `why`: how the text is past the bounds. The same words on every check, so that what a person said of them still holds. */
export const notReadInFull = (why: string) => ({ code: NOT_READ_IN_FULL, level: "review" as const, detail: `${REST_NOT_READ} (${why})` });

/** The document's text is past the bounds: nothing of it was read. */
export class TextNotInFull extends Error {
  constructor(readonly why: string) { super(`${NOT_IN_FULL} (${why})`); }
}

/** The words for a line past LINE_MAX. */
export const LINE_PAST = `a line of more than ${LINE_MAX} characters`;
/** Why this text is not read, in words, or null: it is within the bounds. One pass, whatever the text. */
export function pastBounds(text: string): string | null {
  if (text.length > TEXT_MAX) return `${text.length} characters, more than ${TEXT_MAX}`;
  // Counted as the checks read it: a sign that stands for many letters is as long as those.
  if (writtenLength(text) > TEXT_MAX) return `more than ${TEXT_MAX} characters written out`;
  let line = 0, lines = 1, blank = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 10) { line = 0; if (++lines > LINES_MAX) return `more than ${LINES_MAX} lines`; } else if (++line > LINE_MAX) return LINE_PAST;
    // White space as a pattern's \s has it: ASCII by its code, the rest by the pattern itself.
    blank = c === 32 || (c >= 9 && c <= 13) || (c > 127 && /\s/.test(text[i]!)) ? blank + 1 : 0;
    if (blank > BLANK_MAX) return `more than ${BLANK_MAX} blank characters in a row`;
  }
  return null;
}

/** The text, or TextNotInFull: for every place that reads a filed document again. */
export function withinBounds(text: string): string {
  const why = pastBounds(text);
  if (why) throw new TextNotInFull(why);
  return text;
}
