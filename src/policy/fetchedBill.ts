// A bill Purser fetched itself from a folder or mailbox the company connected (cloud/src/sources/, src/workplace/). Anyone
// who may write in that folder, a supplier included, can put a file there, so nobody at the company chose to hand this
// bill in. Code therefore never approves its payment within the limit to pay alone: the CFO signs the exact terms with
// the passkey, whatever the amount (24 Dec 2026). Where it came from stands with the document (ap_documents.meta_json,
// src/lib/billOrigin.ts), so a recheck or a person's correction does not change it. Asked twice, like the other holds:
// before code decides (src/ap/pay.ts payAlone) and on the filed terms (./approvals.ts approveWithinLimit), there for every
// copy of the bill, by supplier and number. This only holds: nothing here approves, pays or rejects.

import type { DB } from "../db/open.js";
import { BILL_SOURCES, SOURCE_NAMES, type BillSource } from "../lib/billOrigin.js";
import { paidInvoices } from "./paidInvoices.js";

export interface FetchedFrom { via: BillSource; name: string; folder: string }
type Kept = FetchedFrom | "unreadable" | null;

function originIn(metaJson: string | null | undefined): Kept {
  let meta: Record<string, unknown>;
  try { meta = JSON.parse(metaJson || "{}") as Record<string, unknown>; } catch { return "unreadable"; }
  const via = BILL_SOURCES.find((s) => s === meta?.via);
  return via ? { via, name: SOURCE_NAMES[via], folder: typeof meta.folder === "string" ? meta.folder.slice(0, 200) : "" } : null;
}
const keptWith = (db: DB, docSha: string): Kept => originIn((db.prepare("SELECT meta_json FROM ap_documents WHERE sha256 = ?").get(docSha) as { meta_json: string | null } | undefined)?.meta_json);

/** The folder or mailbox a document was fetched from, for the invoice's page; null: a person or an e-mail brought it in. */
export function fetchedFrom(db: DB, docSha: string): FetchedFrom | null {
  const o = keptWith(db, docSha);
  return o === "unreadable" ? null : o;
}

/** Said where the payment is signed: which service and which folder. */
export function fetchedSaid(o: FetchedFrom, lang: "en" | "nl"): string {
  const at = o.folder ? `${o.name}, ${lang === "nl" ? "map" : "folder"} "${o.folder}"` : o.name;
  return lang === "nl" ? `Purser haalde deze factuur op uit ${at}. Anderen kunnen daar ook bestanden neerzetten` : `Purser fetched this bill from ${at}. Others can put files there too`;
}

const words = (o: Exclude<Kept, null>): string => (o === "unreadable"
  ? "where this bill came from cannot be read, so the CFO signs it"
  : `Purser fetched this bill from ${o.name}, where others can add files too, so the CFO signs it, whatever the amount`);

/** Why code pays this invoice never alone, by the document it was read from; null when nothing says so. */
export function fetchedStop(db: DB, docSha: string): string | null {
  const o = keptWith(db, docSha);
  return o ? words(o) : null;
}

/** The same on a filed proposal: any bill it pays, by its link or by supplier and number. Fails closed. */
export function fetchedRefusal(db: DB, proposalId: string): string | null {
  // A ledger without an inbox (a runner that only pays) has no bills.
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'ap_invoices'").get()) return null;
  const rows = db.prepare(`SELECT a.invoice_no, a.vendor, a.proposal_id AS linked, d.meta_json AS meta FROM ap_invoices a JOIN ap_documents d ON d.sha256 = a.doc_sha256
    WHERE json_valid(d.meta_json) = 0 OR json_extract(d.meta_json, '$.via') IS NOT NULL ORDER BY a.id`).all() as { invoice_no: string | null; vendor: string | null; linked: string | null; meta: string | null }[];
  const fetched = rows.flatMap((r) => { const o = originIn(r.meta); return o ? [{ ...r, o }] : []; });
  if (!fetched.length) return null;
  const paid = paidInvoices(db, proposalId);
  const hit = fetched.find((r) => (r.linked !== null && paid.ids.has(r.linked)) || paid.names(r.invoice_no, r.vendor));
  return hit ? words(hit.o) : null;
}
