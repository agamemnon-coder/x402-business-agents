// An invoice whose PDF a busy isolate did not get to (src/ap/pdfText.ts PdfNotRead: no place among the PDFs being read, or
// its time ran out). Nothing is known against the file, so an engine with an alarm reads it again by itself
// (src/engine/host.ts readAgain), and the invoice says when, or that it will not any more: someone who does not know could
// pay it by hand meanwhile. The runner has no such alarm, so there nothing is promised.
import type { DB } from "../db/open.js";
import type { Finding } from "./checkerCore.js";
import type { ApInvoiceRow } from "./store.js";
import { NOT_IN_FULL } from "./textBounds.js";

/** After its first try it is read again after 2 minutes, then 10, then an hour; then it waits for a person. */
export const READ_AGAIN_MS = [2 * 60_000, 10 * 60_000, 60 * 60_000] as const;
/** How often its time may run out: the first time and once more. One slow PDF would be slow a third time too, and holds a place all that while. */
const TIMED_OUT_MAX = 2;

/** When it is read again after `tries` tries, `timedOut` of its reads having run out of time; null: not by itself. */
export function nextRead(tries: number, timedOut: number, from: Date): string | null {
  const wait = timedOut < TIMED_OUT_MAX ? READ_AGAIN_MS[tries] : undefined;
  return wait === undefined ? null : new Date(from.getTime() + wait).toISOString();
}

/** What the finding keeps of it while the invoice waits for a person unread; null for every other invoice. */
export const notReadYet = (inv: ApInvoiceRow | null): NonNullable<Finding["not_read"]> | null =>
  inv?.status === "needs_review" && inv.doc_kind === "unread" && !inv.proposal_id ? inv.findings.find((f) => f.not_read)?.not_read ?? null : null;

/** Keeps how a try went, on the invoice's finding; `detail`: why it was not read this time. */
export function keepNotRead(db: DB, inv: ApInvoiceRow, not_read: NonNullable<Finding["not_read"]>, now: Date, detail?: string): void {
  const findings = inv.findings.map((f) => (f.not_read ? { ...f, ...(detail ? { detail } : {}), not_read } : f));
  db.prepare("UPDATE ap_invoices SET findings_json = ?, updated_at = ? WHERE id = ?").run(JSON.stringify(findings), now.toISOString(), inv.id);
}

/** What a person does with a document nobody could read, where Purser does not read it again by itself (the pilot walk, 22 Dec 2026). */
export const COULD_NOT_READ = "Purser could not read this. Type the amounts yourself, or upload the PDF your supplier sent.";
/** A finding's words as a person reads them: the page says already that it needs a person, so the words do not say it twice. */
export const findingTold = (f: Finding): Finding => (f.code === "no_text" && !f.not_read ? { ...f, detail: f.detail.includes(NOT_IN_FULL) ? NOT_IN_FULL : COULD_NOT_READ } : { ...f, detail: f.detail.replace(/^needs a person: /i, "") });

const HELD: ReadonlySet<string> = new Set(["needs_review", "blocked", "needs_vendor"]);

/** What a held invoice keeps of a check that could not read its document (joined review of 22 Dec, findings 29 and 49), or null. */
export const checkWaits = (inv: ApInvoiceRow | null): NonNullable<Finding["check_again"]> | null =>
  inv && HELD.has(inv.status) ? inv.findings.find((f) => f.check_again)?.check_again ?? null : null;

/** Keeps when a held invoice is checked again by itself, after `tries` such tries, on the first finding that holds it. */
export function keepCheckAgain(db: DB, inv: ApInvoiceRow, tries: number, now: Date): void {
  const at = inv.findings.findIndex((f) => f.level !== "warn");
  if (!HELD.has(inv.status) || at < 0) return;
  const findings = inv.findings.map(({ check_again: _was, ...f }, i): Finding => (i === at ? { ...f, check_again: { tries, at: nextRead(tries, 0, now) } } : f));
  db.prepare("UPDATE ap_invoices SET findings_json = ?, updated_at = ? WHERE id = ?").run(JSON.stringify(findings), now.toISOString(), inv.id);
}

/** The invoice's findings as a person reads them: an unread one says whether Purser reads it again by itself, only while that is so. */
export function findingsTold(inv: ApInvoiceRow): Finding[] {
  const waits = notReadYet(inv);
  return inv.findings.map(findingTold).map(({ not_read, check_again: _waits, compared: _compared, ...f }) => {
    if (!not_read || !waits || waits.again_at === undefined) return f;
    const at = waits.again_at;
    return { ...f, not_read, detail: `${f.detail}. ${at ? `Purser reads this again by itself at ${at.slice(0, 10)} ${at.slice(11, 16)} UTC` : "Purser will not read this again by itself: a person reads it"}` };
  });
}
