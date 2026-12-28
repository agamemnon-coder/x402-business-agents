/**
 * Where a PDF's streams begin, as a PDF reader takes it (28 Dec 2026). After a dictionary's ">>" come blanks or comments,
 * then the word "stream", then whatever stands on the rest of that line, then the data. Two checks of ours looked for the
 * word with a line end right behind it: a space there was enough to walk past them, and every reader opened the stream.
 */
const LF = 10, CR = 13, BLANK = new Set([0, 9, 10, 12, 13, 32]), DELIMITER = new Set([...BLANK, 37, 40, 41, 47, 60, 62, 91, 93, 123, 125]);
/** The most streams one PDF may have: an invoice has some tens. */
export const MOST_STREAMS = 20_000;
/** How far back from a stream its dictionary may begin, and the most comment lines read between the two. */
export const LONGEST_DICT = 65_536;

/**
 * What reading one file may cost, in bytes looked at (28 Dec 2026): everything a loop or a decoder looks at is taken from here,
 * whatever comes of it, so the time stays in proportion to the file. An ordinary file stays far below: each of its bytes a few times.
 */
export interface Work { left: number }
export const workFor = (size: number): Work => ({ left: 8 * size + 64 * 1024 * 1024 });
export class TooMuchWork extends Error { constructor(why = "the PDF's streams lie inside each other, or cost far more to read than their size; it was not read") { super(why); } }
export function spend(w: Work, bytes: number): void { if ((w.left -= bytes) < 0) throw new TooMuchWork(); }
/** What a sign of a dictionary costs beside one that is only passed over: its names are taken out and compared. */
export const DICT_COST = 4;

/**
 * A dictionary's text with its comments out and each of its texts as "()": a "%" in a text begins no comment, and what stands
 * in a text or a comment is no name and no bracket. `sound`: false when it did not begin where a dictionary does (in the middle of
 * a text), or a text in it never ends: then nothing it says can be relied on.
 */
export function plainDict(t: string): { text: string; sound: boolean } {
  if (!/[%()\\]/.test(t)) return { text: t, sound: true };
  const out: string[] = [];
  let from = 0, sound = true;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (c === "%") {
      out.push(t.slice(from, i), " ");
      while (i < t.length && t[i] !== "\n" && t[i] !== "\r") i++;
      from = i;
    } else if (c === "(") {
      out.push(t.slice(from, i), "()");
      let depth = 1;
      for (i++; i < t.length && depth > 0; i++) { if (t[i] === "\\") i++; else if (t[i] === "(") depth++; else if (t[i] === ")") depth--; }
      if (depth > 0) sound = false;
      from = i--;
    } else if (c === ")" || c === "\\") sound = false;
  }
  out.push(t.slice(from));
  return { text: out.join(""), sound };
}

/**
 * The last place up to `j` with a "%" or the end of a line; `least` when there is none after it. Looked for in blocks that grow,
 * each by the machine's own search: sign by sign this was nearly all of the time a file of nothing but the word took.
 */
export function lineOrNote(b: Uint8Array, j: number, least: number): number {
  for (let to = j + 1, size = 64; to > least; size = Math.min(size * 2, 8192)) {
    const from = Math.max(least, to - size), block = b.subarray(from, to), at = Math.max(block.lastIndexOf(37), block.lastIndexOf(LF), block.lastIndexOf(CR));
    if (at >= 0) return from + at;
    to = from;
  }
  return least;
}

/** Past this distance nobody can say whether the word begins a stream: the file is refused, never read as if it did not. */
const TOO_FAR = "the PDF puts more between a stream and its dictionary than can be followed; it was not read";
/** For the word "stream" at `i`: where its data begins, and where the dictionary before it ends (behind its ">>"); null when it is only a word. */
export function streamAt(b: Uint8Array, i: number, work: Work): { start: number; dictEnd: number } | null {
  if (!DELIMITER.has(b[i + 6] ?? 32) || (i > 0 && !BLANK.has(b[i - 1]!) && b[i - 1] !== 62)) return null;
  let j = i - 1;
  for (let lines = 0; ; lines++) {
    const was = j;
    while (j >= 0 && i - j <= LONGEST_DICT && BLANK.has(b[j]!)) j--;
    spend(work, was - j);
    if (i - j > LONGEST_DICT) throw new TooMuchWork(TOO_FAR);
    if (j < 1) return null;
    if (b[j] === 62 && b[j - 1] === 62) break;
    // A comment, to the end of its line: what stands before its "%" counts.
    const c = lineOrNote(b, j, Math.max(0, i - LONGEST_DICT - 1));
    spend(work, j - c);
    if (i - c > LONGEST_DICT || lines > 1000) throw new TooMuchWork(TOO_FAR);
    if (b[c] !== 37) return null;
    j = c - 1;
  }
  let start = i + 6;
  while (start < b.length && b[start] !== LF && b[start] !== CR) start++;
  spend(work, start - i);
  if (b[start] === CR && b[start + 1] === LF) start++;
  return { start: start + 1, dictEnd: j + 1 };
}
