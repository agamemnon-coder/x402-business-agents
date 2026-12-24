// The one front door for a bank statement file: camt.053 (XML), MT940, or the CSV of a bank Purser has a profile for.
// The format is told from the content alone (the XML root, the SWIFT fields, the exact header or row of one bank's
// export), never from the file's name or the type it was sent with. A file that is none of these, or could be two, is
// refused with a plain reason. All three come out in one shape (./camt053.ts), so ./statementRecon.ts has one rule.
import { csvNotRead, csvProfilesOf, parseBankCsv } from "./bankCsv.js";
import { parseCamt053, type Camt053 } from "./camt053.js";
import { looksLikeMt940, parseMt940 } from "./mt940.js";
import { decodeStatement, isXml, StatementRefused } from "./statementBytes.js";

/** Reads a bank statement file of any format Purser knows; throws StatementRefused (Camt053Refused for XML) otherwise. */
export function parseStatementFile(input: Uint8Array | string): Camt053 {
  // XML has its own strict reader, which decodes for itself: a camt.053 is read exactly as before.
  if (isXml(input)) return parseCamt053(input);
  const text = decodeStatement(input);
  if (text.trim() === "") throw new StatementRefused("empty", "the file is empty");
  const csv = csvProfilesOf(text), mt = looksLikeMt940(text);
  if (csv.length + (mt ? 1 : 0) > 1) throw new StatementRefused("ambiguous", "the file could be of two formats, so Purser does not choose; download MT940 or CAMT.053 from your bank");
  if (mt) return parseMt940(text);
  if (csv.length === 1) return parseBankCsv(text, csv[0]!);
  throw csvNotRead(text) ?? new StatementRefused("unknown_format", "this is not a CAMT.053, an MT940 or a bank CSV that Purser knows");
}
