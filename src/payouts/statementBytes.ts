// The bytes of a bank statement file, before any format is read: its refusal, its caps, and its text. Pure and without
// imports, so Purser Cloud's Worker decodes an uploaded file with the same rules as the engine (cloud/src/engine/routes.ts).

/** A bank statement file of any format that is refused whole, with a code and a plain reason: nothing is recorded. */
export class StatementRefused extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = "StatementRefused";
  }
}
/** The largest file read, of any format: far above a day's statement of a company's own account. Past it a file is refused, never cut. */
export const STATEMENT_MAX_BYTES = 4 * 1024 * 1024;
/** The most lines (and transactions in them) a file may hold; past these it is refused, never cut. */
export const STATEMENT_MAX_LINES = 5_000;

// windows-1252, bytes 0x80 to 0x9F; "" is a byte that code page does not have. Written out: not every runtime's
// TextDecoder knows it.
const CP1252 = ["€", "", "‚", "ƒ", "„", "…", "†", "‡", "ˆ", "‰", "Š", "‹", "Œ", "", "Ž", "", "", "‘", "’", "“", "”", "•", "–", "—", "˜", "™", "š", "›", "œ", "", "ž", "Ÿ"];

/**
 * The text of an MT940 or CSV file: UTF-8 (one byte order mark dropped), or else windows-1252, which older exports use.
 * Refused: a file past the cap, UTF-16, a NUL or another control character, a character already lost (U+FFFD), and bytes
 * that are partly UTF-8 and partly not.
 */
export function decodeStatement(input: Uint8Array | string): string {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
  if (bytes.byteLength > STATEMENT_MAX_BYTES) throw new StatementRefused("too_large", `the file is ${bytes.byteLength} bytes; at most ${STATEMENT_MAX_BYTES} are read`);
  if ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff)) throw new StatementRefused("encoding", "the file is UTF-16; save it as the bank gave it (UTF-8 or windows-1252)");
  if (bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) throw new StatementRefused("zip", "this is a zip file: open it and add the statement that is in it");
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    const out: string[] = [];
    for (let i = 0; i < bytes.length; i++) {
      const b = bytes[i]!, next = bytes[i + 1] ?? 0;
      if ((b === 0xc2 || b === 0xc3) && next >= 0x80 && next <= 0xbf) throw new StatementRefused("encoding", "the file mixes two character encodings; download it from the bank again");
      const ch = b >= 0x80 && b <= 0x9f ? CP1252[b - 0x80]! : String.fromCharCode(b);
      if (ch === "") throw new StatementRefused("encoding", "the file holds bytes that are no text in UTF-8 or windows-1252");
      out.push(ch);
    }
    text = out.join("");
  }
  if (text.startsWith("\uFEFF")) text = text.slice(1);
  // eslint-disable-next-line no-control-regex -- control characters are exactly what is refused here
  const bad = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\ufeff\ufffd]/.exec(text);
  if (bad) throw new StatementRefused("encoding", `the file holds a character no bank statement has (U+${bad[0].charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}); download it from the bank again`);
  if (/\r(?!\n)/.test(text)) throw new StatementRefused("encoding", "the file holds a line break no bank writes; download it from the bank again");
  return text.replace(/\r\n/g, "\n");
}

/** Whether a file is XML: its first character, after a byte order mark and white space, is "<". */
export function isXml(input: Uint8Array | string): boolean {
  const head = typeof input === "string" ? input.slice(0, 200) : new TextDecoder().decode(input.subarray(0, 200));
  return /^\uFEFF?\s*</.test(head);
}
/** An uploaded file as text for the engine: XML as UTF-8 (its own reader judges it), MT940 and CSV by decodeStatement. */
export const uploadedText = (bytes: Uint8Array): string => (isXml(bytes) ? new TextDecoder().decode(bytes) : decodeStatement(bytes));
