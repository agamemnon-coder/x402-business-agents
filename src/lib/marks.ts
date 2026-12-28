// Letters with accents: at most eight combining marks in a row are read (25 Dec 2026). No language stacks more, and
// putting a long run in its fixed order (String.normalize) takes the square of its length, so a file of a few kilobytes
// kept the reader busy for minutes. Every door a document's words come in by passes here: a PDF, an e-invoice, an e-mail.
export const MARKS_IN_A_ROW = 8;
const RUN = new RegExp(`(\\p{M}{${MARKS_IN_A_ROW}})\\p{M}+`, "gu");
export const fewMarks = (text: string): string => text.replace(RUN, "$1");
