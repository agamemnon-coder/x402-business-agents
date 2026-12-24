// Data loss prevention on what leaves Purser (P15-011). One rule per kind of channel, applied where the text leaves:
//
//   model    a model's prompt: ./modelMinimise.ts minimiseForModel (credentials, IBANs to their last four, card
//            numbers, e-mail addresses, phone numbers); every call site is held to it by test/model-minimise.test.ts.
//   alert    a message to a third party's service (Slack, Teams, ntfy, WhatsApp, e-mail; cloud/src/alerts.ts): the
//            same as a model's prompt. An alert says that a payment waits; it never needs an account or an address.
//   export   the company's own data, handed to its owner (cloud/src/exports.ts, cloud/src/privacy.ts exportTenant).
//            An export is also the backup cloud/src/restore.ts restores, and it re-checks the audit and ledger hash
//            chains: so the rule touches ONLY the free-text columns no hash, chain or book record covers
//            (EXPORT_DLP_COLUMNS), and every other column leaves byte for byte. There, no credential of a known form
//            and no card number (PCI DSS: a full card number is never kept, so it never leaves either).
//
// Pure (no Node module): the Worker, the runner and Purser OS share it. Strings are rewritten, never dropped: a field
// keeps its place with [redacted], [card] or a masked account, so what was withheld is visible.
import { minimiseForModel } from "./modelMinimise.js";
import { withoutSecretForms } from "./secretForms.js";

export type DlpChannel = "model" | "alert" | "export";

/**
 * 13 to 19 digits, spaces or dashes between them, standing alone: not inside a longer number, a word, a hex hash or an
 * unformatted IBAN (no letter, digit, underscore, dot or comma touching either end).
 */
const CARD = /(?<![\w.,])\d(?:[ -]?\d){12,18}(?![\w])/g;
function luhn(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = digits.charCodeAt(digits.length - 1 - i) - 48;
    if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  }
  return sum % 10 === 0;
}
/**
 * A card number as an export finds it: 15 or 16 digits with a card scheme's prefix (Visa 4, Mastercard 51-55 and
 * 2221-2720, American Express 34 and 37, Discover 6011 and 65) and a valid Luhn check. Narrower than a model's rule, so
 * a company's own long reference (an EAN, an invoice number) is not taken for one.
 */
const SCHEME = /^(?:4\d{15}|5[1-5]\d{14}|2(?:22[1-9]|2[3-9]\d|[3-6]\d\d|7[01]\d|720)\d{12}|3[47]\d{13}|6011\d{12}|65\d{14})$/;
const withoutCards = (s: string): string => s.replace(CARD, (m) => { const d = m.replace(/\D/g, ""); return SCHEME.test(d) && luhn(d) ? "[card]" : m; });

/** One text as it may leave on this kind of channel. */
export function dlpText(channel: DlpChannel, text: string): string {
  if (channel === "export") return withoutCards(withoutSecretForms(text));
  return minimiseForModel(text);
}

/**
 * The export columns the rule rewrites (table -> columns): free text that no hash, chain or book record covers. Not the
 * audit rows, the ledger entries, the documents, a body beside its SHA-256 or anything else a restore re-checks: those
 * leave exactly as stored, or a later backup would not restore.
 */
export const EXPORT_DLP_COLUMNS: Readonly<Record<string, readonly string[]>> = { security_events: ["detail_json"] };

/**
 * The evidence of a wrong payment's case (cloud/src/wrongCases.ts) for an export, which a key may ask for: a payment from the
 * company's own bank carries that account's full number, and no key reads that (cloud/src/auth.ts ownAccountGate). So such a
 * file, or one that cannot be read as another kind, stays out and the row says where a person gets it. The case itself, with
 * the file's SHA-256, is in the export.
 */
function evidenceRow(row: Record<string, unknown>): Record<string, unknown> {
  let kind: unknown;
  try { const f = JSON.parse(String(row.evidence_json)) as { payment?: { kind?: unknown }; terms?: { terms?: { kind?: unknown } } }; kind = f.payment?.kind === f.terms?.terms?.kind ? f.payment?.kind : undefined; } catch { /* not readable: it stays out */ }
  if (typeof kind === "string" && kind !== "bank_file_payment") return row;
  return { ...row, evidence_json: null, withheld: "it can hold the company's full bank account number: a signed-in person who approves payments, or an owner, downloads it from the case" };
}

/** One exported row: the rule on EXPORT_DLP_COLUMNS' columns of its table, every other column as it is. */
export function dlpExportRow(table: string, row: Record<string, unknown>): Record<string, unknown> {
  if (table === "wrong_case_evidence") return evidenceRow(row);
  const cols = EXPORT_DLP_COLUMNS[table];
  if (!cols) return row;
  const out = { ...row };
  for (const c of cols) if (typeof out[c] === "string") out[c] = dlpText("export", out[c] as string);
  return out;
}
