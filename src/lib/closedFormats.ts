// Office files, archives and programs (P11-026, 25 Dec 2026): Purser never opens one. An invoice comes as a PDF, a photo
// or an e-invoice; a Word file, a spreadsheet or a zip may hold a macro, a bomb or a hundred other files, so it is named
// from its first bytes (and, for a zip, the names in its directory, read without unpacking anything) and refused with what
// it is and what to send instead. By content, never by the file's name: a zip called invoice.pdf is a zip.
//
// Bounded: at most HEAD bytes at the start and TAIL at the end are looked at, and at most MAX_NAMES names. Pure: no Node module
// (the runner, the engine and the Worker share it).

export const CLOSED_FORMATS = {
  word: { en: "a Word file", nl: "een Word-bestand" },
  excel: { en: "a spreadsheet", nl: "een spreadsheet" },
  slides: { en: "a presentation", nl: "een presentatie" },
  office: { en: "an Office file", nl: "een Office-bestand" },
  macros: { en: "an Office file with macros (small programs)", nl: "een Office-bestand met macro's (kleine programma's)" },
  archive: { en: "an archive with other files in it (such as a ZIP)", nl: "een archief met andere bestanden erin (zoals een ZIP)" },
  program: { en: "a program", nl: "een programma" },
  html: { en: "a web page", nl: "een webpagina" },
} as const;
export type ClosedFormat = keyof typeof CLOSED_FORMATS;

const HEAD = 4_096, TAIL = 66_000, MAX_NAMES = 2_000;
const at = (b: Uint8Array, sig: readonly number[], i = 0): boolean => sig.every((v, k) => b[i + k] === v);
const text = (b: Uint8Array): string => { let s = ""; for (const x of b) s += String.fromCharCode(x); return s; };
const u16 = (b: Uint8Array, i: number): number => b[i]! | (b[i + 1]! << 8);
const u32 = (b: Uint8Array, i: number): number => (u16(b, i) | (u16(b, i + 2) << 16)) >>> 0;

/**
 * The names in a zip's own directory, or null when no such directory stands at the end of the bytes. Nothing is unpacked, so what the
 * files say about their size does not matter; a directory that points outside the bytes gives the names found until there.
 */
export function zipNames(b: Uint8Array): string[] | null {
  for (let i = b.length - 22; i >= Math.max(0, b.length - TAIL); i--) {
    if (!at(b, [0x50, 0x4b, 5, 6], i)) continue;
    // Its directory stands before it, or, for one with no files, its comment runs to the end: else these four bytes are
    // chance. What stands after a directory does not matter: programs that read zips pass it by too.
    const size = u32(b, i + 12), start = i - size;
    if (start < 0 || (u16(b, i + 10) > 0 ? !at(b, [0x50, 0x4b, 1, 2], start) : i + 22 + u16(b, i + 20) !== b.length)) continue;
    const names: string[] = [];
    for (let p = start; p + 46 <= i && at(b, [0x50, 0x4b, 1, 2], p) && names.length < MAX_NAMES; p += 46 + u16(b, p + 28) + u16(b, p + 30) + u16(b, p + 32)) names.push(text(b.subarray(p + 46, Math.min(i, p + 46 + u16(b, p + 28)))));
    return names;
  }
  return null;
}

function ofNames(names: readonly string[]): ClosedFormat {
  if (names.some((n) => /(^|\/)vbaProject\.bin$/i.test(n))) return "macros";
  if (names.some((n) => /^word\//i.test(n))) return "word";
  if (names.some((n) => /^xl\//i.test(n))) return "excel";
  if (names.some((n) => /^ppt\//i.test(n))) return "slides";
  // OpenDocument, and an Office file of a kind not named above.
  return names.some((n) => /^(\[Content_Types\]\.xml|META-INF\/manifest\.xml|content\.xml)$/i.test(n)) ? "office" : "archive";
}

/** Which format Purser never opens this is, by its content; null for anything else. */
export function closedFormat(b: Uint8Array): ClosedFormat | null {
  if (at(b, [0x50, 0x4b, 3, 4]) || at(b, [0x50, 0x4b, 5, 6]) || at(b, [0x50, 0x4b, 7, 8])) return ofNames(zipNames(b) ?? []);
  // Word, Excel and PowerPoint before 2007, an Outlook message, an installer: one container (OLE2).
  if (at(b, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) return "office";
  if (at(b, [0x52, 0x61, 0x72, 0x21, 0x1a, 7]) || at(b, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]) || at(b, [0x1f, 0x8b]) || at(b, [0x42, 0x5a, 0x68]) || at(b, [0xfd, 0x37, 0x7a, 0x58, 0x5a, 0]) || at(b, [0x28, 0xb5, 0x2f, 0xfd]) || at(b, [0x4d, 0x53, 0x43, 0x46]) || at(b, [0x75, 0x73, 0x74, 0x61, 0x72], 257)) return "archive";
  if (at(b, [0x4d, 0x5a]) || at(b, [0x7f, 0x45, 0x4c, 0x46]) || at(b, [0x23, 0x21, 0x2f])) return "program";
  const head = text(b.subarray(0, HEAD)).replace(/^\u00ef\u00bb\u00bf/, "").trimStart();
  if (/^\{\\rtf/.test(head)) return "word";
  return /^(<!doctype html|<html|<script|<head|<body)[\s>]/i.test(head) ? "html" : null;
}

/** What the inbox says of one: the format, in words, and what to send instead. */
export const closedWords = (f: ClosedFormat): string => `is ${CLOSED_FORMATS[f].en}. Purser does not open files like that; ask the supplier for a PDF`;
