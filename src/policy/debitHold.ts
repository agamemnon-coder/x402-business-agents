// The hold on a bill the supplier collects itself (22 Dec 2026; the words are read in ./directDebit.ts). The inbox's
// checks hold such a bill for a person (src/ap/checkerCore.ts, finding direct_debit). This file keeps that hold where it
// can be walked around:
//
//   - what says so may stand outside the PDF: the mail it came with, or the code of its e-invoice. Both are kept with
//     the document (ap_documents.meta_json), so every later check finds them again;
//   - a bill may be past the inbox's checks when the notice arrives (waiting for the CFO, or signed and not yet sent), and
//     a payment filed from the ledger (a bank file, a line of a batch) never names the inbox's invoice. So the execution
//     guard (src/policy/approvals.ts beginExecution) and code's approval within the limit ask here, for every payment.
//
// Only a person takes it off, with a reason (src/ap/inbox.ts releaseDirectDebit), and only a release
// that names direct_debit counts: one given earlier for other words does not. Nor does one given before a notice came:
// each mail or e-invoice that says it is an audit row of its own (ap.direct_debit_notice), and a release covers the ones
// before it in that chain. The same message read again (a mailbox gives it on every look) is not a new notice. Nothing
// here pays, approves or rejects anything.
//
// The notice holds the bill, not one copy of it (the review of 22 Dec): every payment of that supplier's number is held,
// whichever invoice it was filed for, and a copy that is blocked as a duplicate or was marked as not to be paid holds it as
// well. "Do not pay this" takes no passkey, so it can never be what frees a payment; the owner's release on that copy is.

import { createHash } from "node:crypto";
import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { sameInvoiceNo } from "../lib/invoiceKey.js";
import { sameName } from "./fraudCore.js";
import { paidInvoices, type PaidInvoices } from "./paidInvoices.js";
import { DIRECT_DEBIT_SAYS, type Collects } from "./directDebit.js";

const META = { mail: "collects_mail", einvoice: "collects_code" } as const;

/** The same as a new document's record starts with it. */
export const collectsMeta = (all: readonly Collects[]): Record<string, string> => Object.fromEntries(all.map((c) => [META[c.from], c.says.slice(0, 200)]));

/** Keeps what says the supplier collects with a filed document: the words found last (`later`), or only where there are none. True when that changed. */
export function keepCollects(db: DB, docSha: string, c: Collects, later = false): boolean {
  const row = db.prepare("SELECT meta_json FROM ap_documents WHERE sha256 = ?").get(docSha) as { meta_json: string | null } | undefined;
  if (!row) return false;
  let meta: Record<string, unknown>;
  try { meta = JSON.parse(row.meta_json || "{}") as Record<string, unknown>; } catch { meta = {}; }
  const says = c.says.slice(0, 200), had = meta[META[c.from]];
  if (had === says || (typeof had === "string" && !later)) return false;
  meta[META[c.from]] = says;
  db.prepare("UPDATE ap_documents SET meta_json = ? WHERE sha256 = ?").run(JSON.stringify(meta), docSha);
  return true;
}

/**
 * Records that a mail, or the e-invoice in it, says the supplier collects this document's bill. `message`: the mail's own
 * id, or its words where it has none. True for a notice not seen before, which ends every release given until now; false
 * for the same words of the same message again.
 */
export function noteCollects(db: DB, docSha: string, c: Collects, message: string, now: Date): boolean {
  const notice = createHash("sha256").update(JSON.stringify([c.from, message, c.says])).digest("hex");
  return db.transaction(() => {
    if (db.prepare("SELECT 1 FROM audit_log WHERE event = 'ap.direct_debit_notice' AND subject = ? AND json_extract(payload_json, '$.notice') = ?").get(docSha, notice)) return false;
    audit(db, "system", "ap.direct_debit_notice", docSha, { from: c.from, notice }, now);
    keepCollects(db, docSha, c, true);
    return true;
  })();
}

/** The place of this invoice's latest notice in the audit log, 0 when none came (the bill's own words, or its own code). */
export const latestNotice = (db: DB, invoiceId: string): number =>
  (db.prepare("SELECT COALESCE(MAX(seq), 0) AS n FROM audit_log WHERE event = 'ap.direct_debit_notice' AND subject = (SELECT doc_sha256 FROM ap_invoices WHERE id = ?)").get(invoiceId) as { n: number }).n;

const UNREADABLE = "what is kept with it cannot be read, so whether its supplier collects it is not known";
const collectsIn = (metaJson: string | null | undefined): Collects | null => {
  let meta: Record<string, unknown>;
  try { meta = JSON.parse(metaJson || "{}") as Record<string, unknown>; } catch { return { from: "mail", says: UNREADABLE }; }
  for (const from of ["einvoice", "mail"] as const) { const says = meta[META[from]]; if (typeof says === "string" && says) return { from, says }; }
  return null;
};

/** What is kept with a document that says the supplier collects, or null. A record that cannot be read counts as one that says so. */
export function collectsOf(db: DB, docSha: string): Collects | null {
  const row = db.prepare("SELECT meta_json FROM ap_documents WHERE sha256 = ?").get(docSha) as { meta_json: string | null } | undefined;
  return collectsIn(row?.meta_json);
}

/** The latest release by a person that names direct_debit and came after the latest notice of its mail or e-invoice, or null. */
export function debitRelease(db: DB, invoiceId: string): { by: string; note: string; at: string } | null {
  const row = db.prepare("SELECT ts, payload_json FROM audit_log WHERE subject = ? AND event = 'ap.words_released' AND actor = 'human' AND EXISTS (SELECT 1 FROM json_each(payload_json, '$.findings') WHERE value = 'direct_debit') AND seq > ? ORDER BY seq DESC LIMIT 1").get(invoiceId, latestNotice(db, invoiceId)) as { ts: string; payload_json: string } | undefined;
  if (!row) return null;
  const p = JSON.parse(row.payload_json) as { by?: unknown; note?: unknown };
  return typeof p.by === "string" && typeof p.note === "string" ? { by: p.by, note: p.note, at: row.ts } : null;
}

export interface Held { id: string; status: string; invoice_no: string | null; vendor: string | null; linked: string | null; unreadable: boolean }

const isFinding = (findingsJson: string | null): boolean => { try { return (JSON.parse(findingsJson || "[]") as { code?: unknown }[]).some((f) => f.code === "direct_debit"); } catch { return true; } };

/** The bills known to be collected by their supplier, and whether a person released them since. */
function collectedBills(db: DB): (Held & { released: boolean })[] {
  // A ledger without an inbox (a runner that only pays) has no bills to hold.
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'ap_invoices'").get()) return [];
  // The two searches only narrow the rows down: what a mail's subject says stands in the same record, so each is read.
  const rows = db.prepare(`SELECT a.id, a.status, a.invoice_no, a.vendor, a.proposal_id AS linked, a.findings_json AS findings, d.meta_json AS meta FROM ap_invoices a LEFT JOIN ap_documents d ON d.sha256 = a.doc_sha256
    WHERE instr(a.findings_json, 'direct_debit') > 0 OR json_valid(a.findings_json) = 0 OR instr(d.meta_json, 'collects_') > 0 OR json_valid(d.meta_json) = 0 ORDER BY a.id`)
    .all() as (Omit<Held, "unreadable"> & { findings: string | null; meta: string | null })[];
  return rows.flatMap(({ findings, meta, ...r }) => {
    const kept = collectsIn(meta);
    return kept || isFinding(findings) ? [{ ...r, unreadable: kept?.says === UNREADABLE, released: debitRelease(db, r.id) !== null }] : [];
  });
}

/** Those no person released. */
export const heldBills = (db: DB): Held[] => collectedBills(db).filter((h) => !h.released);

/** Whether this inbox invoice is one its supplier collects, with no person's release. */
export const debitHeld = (db: DB, invoiceId: string): boolean => heldBills(db).some((h) => h.id === invoiceId);

type Bill = { id: string; invoice_no: string | null; vendor: string | null };
// The supplier's name as people write it ("B.V.", "BV", none), as the checks read two copies (src/ap/checkerCore.ts
// sameSupplierAs) and as the guard reads a payment's terms (./paidInvoices.ts names): one function, sameName.
const sameBill = (a: Bill, b: Bill): boolean => a.id !== b.id && !!a.invoice_no && !!b.invoice_no && !!a.vendor && !!b.vendor && sameName(a.vendor, b.vendor) && sameInvoiceNo(a.invoice_no, b.invoice_no);
/** The other copy of this inbox invoice's bill whose notice holds its payment, or null. */
export const heldThrough = (inv: Bill, held: readonly Held[]): Held | null => held.find((h) => sameBill(h, inv)) ?? null;

const heldWords = (h: Held): string => (h.unreadable
  ? `invoice ${h.id}: ${UNREADABLE}. Nothing is paid, signed or not, until a person looks and releases it with a reason`
  : `${DIRECT_DEBIT_SAYS} Invoice ${h.id} says so. Nothing is paid, signed or not, until a person releases it with a reason`);

/**
 * Why this inbox invoice is not filed for payment, by whatever route: another copy of its bill carries the notice. The
 * guard would refuse the payment all the same; this way nobody is asked to sign it. The owner's release is on that copy.
 */
export function copyRefusal(db: DB, inv: Bill): string | null {
  const h = heldThrough(inv, heldBills(db));
  return h && heldWords(h);
}

/** Whether a proposal pays this bill: linked to it, or named in its terms by number and supplier. */
const pays = (paid: PaidInvoices, h: Held): boolean => (h.linked !== null && paid.ids.has(h.linked)) || paid.names(h.invoice_no, h.vendor);

/** The held bills a proposal pays, whatever became of the copy that carries the notice. */
function heldOf(db: DB, proposalId: string, held: readonly Held[] = heldBills(db)): Held[] {
  if (!held.length) return [];
  const paid = paidInvoices(db, proposalId);
  return held.filter((h) => pays(paid, h));
}

/**
 * Whether this proposal pays a bill its supplier said it collects, released since or not: code never approves one alone.
 * Throws where the records cannot be read, as heldOf does.
 */
export function everCollected(db: DB, proposalId: string): boolean {
  const all = collectedBills(db);
  if (!all.length) return false;
  const paid = paidInvoices(db, proposalId);
  return all.some((h) => pays(paid, h));
}

/**
 * Why nothing new may be sent on this approval, or null: it was given before a person released a bill this pays and its
 * supplier collects. The release closes what was signed before it (src/ap/inbox.ts recordRelease), except a payment that
 * may have reached the bank: that one is still looked up, and before anything new is sent every executor asks this in one
 * place (./signedApproval.ts signerStopped), as does the download of a bank file (src/payouts/ownBank.ts fileStopped).
 */
export function signedBeforeRelease(db: DB, proposalId: string): string | null {
  const signed = db.prepare("SELECT created_at FROM approvals WHERE proposal_id = ? AND decision = 'APPROVED'").get(proposalId) as { created_at: string } | undefined;
  if (!signed) return null;
  const all = collectedBills(db).filter((h) => h.released);
  if (!all.length) return null;
  const paid = paidInvoices(db, proposalId);
  const later = all.find((h) => pays(paid, h) && Date.parse(debitRelease(db, h.id)?.at ?? "") > Date.parse(signed.created_at));
  return later ? `${proposalId} was signed before a person released invoice ${later.id}, which its supplier said it collects: nothing new is sent on it, the CFO signs it again with that known` : null;
}

/** The payments not begun yet that this held bill holds, those of its other copies, of bank files and of batches included. `held`: the held bills, where they were read for a whole list. */
export function paymentsHeldBy(db: DB, invoiceId: string, held: readonly Held[] = heldBills(db)): string[] {
  const h = held.find((x) => x.id === invoiceId);
  if (!h) return [];
  const open = db.prepare("SELECT proposal_id FROM proposals WHERE status IN ('PENDING_APPROVAL', 'APPROVED', 'FAILED') ORDER BY proposal_id").all() as { proposal_id: string }[];
  return open.map((p) => p.proposal_id).filter((id) => pays(paidInvoices(db, id), h));
}

/** Whether a held bill that is not paid itself (blocked as a copy, or marked as not to be paid) still holds another payment. */
export function holdsAnother(db: DB, invoiceId: string, held: readonly Held[] = heldBills(db)): boolean {
  const h = held.find((x) => x.id === invoiceId);
  if (!h) return false;
  const others = db.prepare("SELECT id, invoice_no, vendor FROM ap_invoices WHERE status NOT IN ('rejected', 'paid')").all() as Bill[];
  return others.some((o) => sameBill(o, h)) || paymentsHeldBy(db, invoiceId, held).length > 0;
}

/** Why this proposal may not run (or be approved by code) while a bill it pays is collected by its supplier, or null. */
export function directDebitRefusal(db: DB, proposalId: string): string | null {
  let h: Held | undefined;
  // Fail closed: records that are there but cannot be read refuse, they never let a payment through.
  try { h = heldOf(db, proposalId)[0]; } catch (e) { return `whether the supplier collects this bill itself cannot be read (${(e as Error).message.slice(0, 120)}); nothing is paid until a person looks`; }
  return h ? heldWords(h) : null;
}

/** What the CFO's approval screen shows for this proposal (empty when nothing). `held`: the held bills, where they were read for a whole list. */
export function directDebitWarnings(db: DB, proposalId: string, held?: readonly Held[]): string[] {
  try { const h = heldOf(db, proposalId, held); return h.length ? [`${DIRECT_DEBIT_SAYS} (${h.map((x) => x.id).join(", ")})`] : []; } catch { return [`${DIRECT_DEBIT_SAYS} (the record cannot be read)`]; }
}
