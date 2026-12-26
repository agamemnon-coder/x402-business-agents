// An e-invoice's words as lines a person could read, before Purser's checks look at them (24 Dec 2026). A note may hold
// 64 KB in one line or in 65,000 empty ones, and dozens of patterns look on from each letter to the line's end: one such
// file of 50 KB took half a minute. A PDF's text comes in short lines, and one that does not is cut in them as well
// (cutLines; it is then never paid alone); an e-invoice's is given them here:
//   - 200 or more blanks in a row are one, and four or more line breaks with nothing between them are two;
//   - a line past 1,000 characters goes on in the next one, and then the invoice goes to a person: the checks read line by
//     line, and a sentence cut in two ("our bank | details have changed") is read by none of them.
// No word is left out, and the document itself is kept as it came.
import type { Finding } from "./checkerCore.js";

const LINE = 1_000;
/** The finding for such a line. Far longer still (./textBounds.ts), its words are not read at all: the inbox says that instead (not_read_in_full). */
export const LONG_LINE = "einvoice_long_line";

const shorter = (text: string): string => text.replace(/[^\S\r\n]{200,}/g, " ").replace(/(?:\r?\n[^\S\r\n]{0,200}){4,}/g, "\n\n");

/** The text in lines of at most 1,000 characters, and how long the longest one was that had to be cut (0: none). A PDF's too (./pdfText.ts). */
export function cutLines(text: string): { text: string; longest: number } {
  let longest = 0;
  const lines = text.split("\n").map((line) => {
    if (line.length <= LINE) return line;
    longest = Math.max(longest, line.length);
    const out: string[] = [];
    let rest = line;
    while (rest.length > LINE) {
      const blank = Math.max(...[" ", "\t", "\u00A0"].map((b) => rest.lastIndexOf(b, LINE)));
      const at = blank > LINE / 2 ? blank : LINE / 2;
      out.push(rest.slice(0, at));
      rest = rest.slice(at);
    }
    return [...out, rest].join("\n");
  });
  return { text: longest ? lines.join("\n") : text, longest };
}

/**
 * An e-invoice's text in such lines, and the finding that holds it for a person when a longer one was cut. A text past
 * the bounds of what the checks read is left as it is: ./docText.ts gives the checks its own fields only, and says why.
 */
export function inLines(text: string): { text: string; findings: Finding[] } {
  const { text: lines, longest } = cutLines(shorter(text));
  return { text: lines, findings: longest ? [{ code: LONG_LINE, level: "review", detail: `the e-invoice holds a line of ${longest} characters, too long for Purser's checks to read as one: a person reads all its notes, for a changed account or a request about the payment, before it is paid` }] : [] };
}
