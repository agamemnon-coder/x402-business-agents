// Letters with accents: at most eight combining marks in a row are read (25 Dec 2026). No language stacks more, and
// putting a long run in its fixed order (String.normalize) takes the square of its length, so a file of a few kilobytes
// kept the reader busy for minutes. Every door a document's words come in by passes here: a PDF, an e-invoice, an e-mail.
export const MARKS_IN_A_ROW = 8;
const RUN = new RegExp(`(\\p{M}{${MARKS_IN_A_ROW}})\\p{M}+`, "gu");
export const fewMarks = (text: string): string => text.replace(RUN, "$1");

// One sign can stand for many letters: NFKC, which the checks read a text in, writes some out as up to eighteen (1 Jan 2027). A
// text is therefore as long as it is written out, and every bound on a text's length counts it so (../ap/textBounds.ts, ../ap/mailWords.ts).
const SIZES = new Map<number, number>();
/** How many characters the sign at `i` is once it is written out; `units`: how many it takes here. */
function sizeAt(text: string, i: number): { size: number; units: number } {
  const c = text.charCodeAt(i);
  if (c < 0xa0) return { size: 1, units: 1 };
  const p = text.codePointAt(i)!, units = p > 0xffff ? 2 : 1;
  let size = SIZES.get(p);
  if (size === undefined) { size = String.fromCodePoint(p).normalize("NFKC").length; if (SIZES.size < 5_000) SIZES.set(p, size); }
  return { size: Math.max(size, units), units };
}
/** A text's length as it is written out. */
export function writtenLength(text: string): number {
  let n = 0;
  for (let i = 0; i < text.length;) { const s = sizeAt(text, i); n += s.size; i += s.units; }
  return n;
}
/** At most `most` characters of a text as it is written out, and whether that is not all of it. A sign that stands for more than three letters is written out here, so that a line is as long as it looks to the checks. */
export function writtenOut(text: string, most: number): { text: string; cut: boolean } {
  let out = "", from = 0, n = 0;
  for (let i = 0; i < text.length;) {
    const { size, units } = sizeAt(text, i);
    if (n + size > most) return { text: out + text.slice(from, i), cut: true };
    if (size > 3) { out += text.slice(from, i) + text.slice(i, i + units).normalize("NFKC"); from = i + units; }
    n += size; i += units;
  }
  return { text: out + text.slice(from), cut: false };
}
