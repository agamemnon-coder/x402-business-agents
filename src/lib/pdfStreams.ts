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

/** For the word "stream" at `i`: where its data begins, and where the dictionary before it ends (behind its ">>"); null when it is only a word. */
export function streamAt(b: Uint8Array, i: number): { start: number; dictEnd: number } | null {
  if (!DELIMITER.has(b[i + 6] ?? 32) || (i > 0 && !BLANK.has(b[i - 1]!) && b[i - 1] !== 62)) return null;
  let j = i - 1;
  for (let lines = 0; ; lines++) {
    while (j >= 0 && BLANK.has(b[j]!)) j--;
    if (j < 1 || i - j > LONGEST_DICT) return null;
    if (b[j] === 62 && b[j - 1] === 62) break;
    // A comment, to the end of its line: what stands before its "%" counts.
    let c = j;
    while (c > 0 && b[c] !== 37 && b[c] !== LF && b[c] !== CR && i - c <= LONGEST_DICT) c--;
    if (b[c] !== 37 || lines > 1000) return null;
    j = c - 1;
  }
  let start = i + 6;
  while (start < b.length && b[start] !== LF && b[start] !== CR) start++;
  if (b[start] === CR && b[start + 1] === LF) start++;
  return { start: start + 1, dictEnd: j + 1 };
}
