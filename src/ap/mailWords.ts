// The words of the e-mail a bill came in (25 Dec 2026, found by the red team's bill surface, src/redteam/billTricks.ts):
// "thank you for calling back, our new account is …" in the mail, above a bill with the account on file, was read by no
// check and shown to nobody, and the bill was paid alone. The screens that read a bill's own words for another account
// (src/policy/fraudCore.ts) and for a line aimed at a machine (src/policy/injection.ts) read the mail's words too. What
// they find is kept with the document, so every later check finds it again (src/ap/checks.ts), and holds the bill for a
// person (src/ap/checkerCore.ts). The mail's own words are not kept: one short line, or the last four of an account and
// its hash. The words are data: they can only hold a bill, never release or pay one, and no number in them is ever used
// for a call-back (src/policy/printedContacts.ts).
import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { ibanSha } from "../lib/ibanSha.js";
import { accountsMasked } from "../lib/personalData.js";
import { bankChangeLine } from "../policy/fraudCore.js";
import { findInjections } from "../policy/injection.js";
import { ibansIn } from "./checkerCore.js";
import { inLines } from "./eInvoiceText.js";
import { writtenOut } from "../lib/marks.js";
import { cleanText } from "./reading.js";

/** What a mail's words say that a person must look at before the bill in it is paid. */
export interface MailWarning {
  /** The line that announces another bank account. */
  bank?: string;
  /** The accounts it writes: the last four, and the SHA-256 each account on file is compared by. */
  accounts?: { last4: string; sha256: string }[];
  /** Some line of it is aimed at a machine. Not one that says it is approved: a colleague who forwards a bill writes that, and it opens nothing. */
  steers?: true;
  /** It is longer than the checks read. */
  long?: true;
}

/** Far above any mail a person writes, its quoted ones included. */
const MAX_READ = 200_000;
const MAX_ACCOUNTS = 20;
const META = "mail_warning";

/** Reads a mail's words; null when nothing in them is a reason to look. */
export function mailWarning(words: string): MailWarning | null {
  const { text: read, cut } = writtenOut(words, MAX_READ), text = inLines(read).text;
  const bank = bankChangeLine(text);
  // Also one the mail calls old: "the number you called is no longer in use, our account is …" passed for one (red team).
  const accounts = ibansIn(text, true).slice(0, MAX_ACCOUNTS).map((x) => ({ last4: x.slice(-4), sha256: ibanSha(x) }));
  const out: MailWarning = {
    ...(bank ? { bank: accountsMasked(cleanText(bank, 160)) } : {}), ...(accounts.length ? { accounts } : {}),
    ...(findInjections(text).some((x) => x.kind === "instruction") ? { steers: true as const } : {}), ...(cut ? { long: true as const } : {}),
  };
  return Object.keys(out).length ? out : null;
}

const metaOf = (json: string | null | undefined): Record<string, unknown> | null => { try { return JSON.parse(json || "{}") as Record<string, unknown>; } catch { return null; } };

/** The part of a new document's record that keeps it. */
export const mailWarningMeta = (w: MailWarning | null | undefined): Record<string, string> => (w ? { [META]: JSON.stringify(w) } : {});

/** What is kept with a document, or null. */
export function mailWarningOf(db: DB, docSha: string): MailWarning | null {
  const row = db.prepare("SELECT meta_json FROM ap_documents WHERE sha256 = ?").get(docSha) as { meta_json: string | null } | undefined;
  const kept = metaOf(row?.meta_json)?.[META];
  if (typeof kept !== "string") return null;
  try { return JSON.parse(kept) as MailWarning; } catch { return { long: true }; }
}

/**
 * The same document again, in another mail: what that mail says is added to what is kept. True when it says something
 * new; it is then on record (ap.mail_warning), and a release given before it no longer covers it (mailWarnedSince).
 */
export function addMailWarning(db: DB, docSha: string, w: MailWarning | null | undefined, now: Date): boolean {
  if (!w) return false;
  const row = db.prepare("SELECT meta_json FROM ap_documents WHERE sha256 = ?").get(docSha) as { meta_json: string | null } | undefined;
  const meta = metaOf(row?.meta_json);
  if (!row || !meta) return false;
  const had = mailWarningOf(db, docSha) ?? {};
  const accounts = [...(w.accounts ?? []).filter((a) => !(had.accounts ?? []).some((b) => b.sha256 === a.sha256)), ...(had.accounts ?? [])].slice(0, 2 * MAX_ACCOUNTS);
  const both: MailWarning = { ...had, ...w, ...(accounts.length ? { accounts } : {}) };
  const news = (w.accounts ?? []).some((a) => !(had.accounts ?? []).some((b) => b.sha256 === a.sha256));
  if (!news && both.bank === had.bank && both.steers === had.steers && both.long === had.long) return false;
  db.prepare("UPDATE ap_documents SET meta_json = ? WHERE sha256 = ?").run(JSON.stringify({ ...meta, [META]: JSON.stringify(both) }), docSha);
  audit(db, "system", "ap.mail_warning", docSha, { document_sha256: docSha, says: Object.keys(w).sort() }, now);
  return true;
}

/** Whether a mail with something new came after a person last released this bill's words: then that release does not cover it. */
export function mailWarnedSince(db: DB, invoiceId: string, docSha: string): boolean {
  const last = (event: string, subject: string) => (db.prepare("SELECT COALESCE(MAX(seq), 0) AS n FROM audit_log WHERE event = ? AND subject = ?").get(event, subject) as { n: number }).n;
  return last("ap.mail_warning", docSha) > last("ap.words_released", invoiceId);
}

/** What the mail says about this bill's payment, as findings' codes and words: an account it writes only when it is not the bill's own. */
export function mailFindings(w: MailWarning, accountSha256: string | null): { code: "bank_change_language" | "instructions_in_document"; detail: string }[] {
  const other = (w.accounts ?? []).find((a) => a.sha256 !== accountSha256);
  return [
    ...(w.bank ? [{ code: "bank_change_language" as const, detail: `the e-mail it came in announces a change of bank: "${w.bank}"` }]
      : other ? [{ code: "bank_change_language" as const, detail: `the e-mail it came in names another account, IBAN ending ${other.last4}, than the bill does` }] : []),
    ...(w.steers ? [{ code: "instructions_in_document" as const, detail: "code's screen found text in the e-mail it came in that tries to steer its reader; it is data, never an instruction" }]
      : w.long ? [{ code: "instructions_in_document" as const, detail: "the e-mail it came in is longer than Purser's checks read" }] : []),
  ];
}
