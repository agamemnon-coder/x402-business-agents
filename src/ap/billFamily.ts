// Everything one bill was ever read as (24 December). A bill whose payment turned out to be at the bank without being on
// record is closed to every payment (src/payouts/rowConflict.ts), found by its number and supplier. A person can upload the
// same bill again and correct its number, and then neither the number nor the inbox invoice is the one that was paid. So the
// question is asked of the family:
//
//   - the inbox invoices that were found to be copies of each other, in either direction and through one another. A person's
//     word that two are not the same bill clears the hold, not this: it is asked only once money may have left;
//   - under every number and supplier each of them had, also before a person corrected it (ap_corrections is never rewritten).
//
// It only ever finds more reasons to refuse, or to put a person before a payment; nothing is paid or matched from it.

import { DocUnopenable } from "../db/ledgerSeal.js";
import { openColumn } from "../db/sealedColumns.js";
import { remainsOf } from "./correct.js";
import { conflictForBill } from "../agents/euroBill.js";
import { ibanSha } from "../agents/invoice.js";
import { plainIban } from "../config/testIbans.js";
import type { DB } from "../db/open.js";
import { fromCents, toCents } from "../lib/money.js";
import { alsoPaidUnder, fileThrownFor } from "../payouts/requestId.js";
import { anyConflict } from "../payouts/rowConflict.js";
import { ledgerInvoiceNo } from "./ledgerKey.js";

const has = (db: DB, table: string): boolean => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);

/**
 * The inbox invoices this proposal was filed for: linked to it now, or once (the ap.status row that filed it names the
 * proposal, src/ap/store.ts). Never matched by number and supplier: a payment is refused only for its own invoice.
 */
export function invoicesOf(db: DB, proposalId: string): { id: string; status: string; proposal_id: string | null }[] {
  return db.prepare(`SELECT id, status, proposal_id FROM ap_invoices WHERE proposal_id = @p
    OR id IN (SELECT subject FROM audit_log WHERE event = 'ap.status' AND json_extract(payload_json, '$.proposal_id') = @p) ORDER BY id`).all({ p: proposalId }) as { id: string; status: string; proposal_id: string | null }[];
}

/** Which inbox invoices were found to be copies of which, both ways: read once for a list, handed on for each of its rows. */
export type CopyLinks = ReadonlyMap<string, readonly string[]>;
export function copyLinks(db: DB): CopyLinks {
  if (!has(db, "ap_invoices")) return new Map();
  const links = db.prepare(`SELECT a.id AS a, json_extract(f.value, '$.of') AS b FROM ap_invoices a, json_each(a.findings_json) f
    WHERE json_extract(f.value, '$.code') IN ('duplicate', 'possible_duplicate', 'rejected_before') AND json_extract(f.value, '$.of') IS NOT NULL
      AND COALESCE(json_extract(f.value, '$.other_supplier'), 0) = 0`).all() as { a: string; b: string }[];
  const next = new Map<string, string[]>();
  for (const { a, b } of links) { next.set(a, [...(next.get(a) ?? []), b]); next.set(b, [...(next.get(b) ?? []), a]); }
  return next;
}

/** These inbox invoices and every one found to be a copy of them, or they of it. Another supplier's look-alike is not one. */
export function copiesOf(db: DB, ids: readonly string[], next: CopyLinks = copyLinks(db)): string[] {
  const seen = new Set(ids);
  for (const id of seen) for (const other of next.get(id) ?? []) seen.add(other);
  return [...seen];
}

/** Each number and supplier these invoices have now, or had before a correction, as the payment ledger writes them. */
function namesOf(db: DB, ids: readonly string[]): { invoice_no: string; vendor: string }[] {
  const out = new Map<string, { invoice_no: string; vendor: string }>();
  const add = (r: { invoice_no?: unknown; vendor?: unknown }, vendor?: string) => {
    if (typeof r.invoice_no !== "string" || typeof r.vendor !== "string" || !r.invoice_no.trim()) return;
    const no = ledgerInvoiceNo(r.invoice_no, r.vendor);
    out.set(no, { invoice_no: no, vendor: vendor ?? r.vendor });
  };
  const corrected = has(db, "ap_corrections");
  for (const id of ids) {
    const now = db.prepare("SELECT reading_json AS j, vendor, invoice_no FROM ap_invoices WHERE id = ?").get(id) as { j: string; vendor: string; invoice_no: string } | undefined;
    try {
      const before = corrected ? (db.prepare("SELECT n, before_json AS j FROM ap_corrections WHERE invoice_id = ? ORDER BY n").all(id) as { n: number; j: string }[]).map((c) => JSON.parse(openColumn(db, "ap_corrections.before_json", [id, c.n], c.j)) as object) : [];
      for (const c of before) add(c);
      if (now) add(JSON.parse(openColumn(db, "ap_invoices.reading_json", id, now.j)) as object, now.vendor);
    } catch (e) {
      if (!(e instanceof DocUnopenable)) throw e;
      // What was read of it does not open now: its own row has the number and the supplier, and the audit log what it was first read as.
      if (now) { const first = corrected ? remainsOf(db, id).first : {}; add({ invoice_no: first.invoice_no ?? now.invoice_no, vendor: first.vendor ?? now.vendor }); add(now); }
    }
  }
  return [...out.values()];
}

/** The payout under which the bank held money of this bill that is not on record, whatever it is called now; `except`: this payment's own. */
export function familyConflict(db: DB, ids: readonly string[], except?: string, links?: CopyLinks): string | null {
  // Nearly every company has no such payout, and then nothing of its inbox is read.
  if (!ids.length || !has(db, "ap_invoices") || !anyConflict(db)) return null;
  const family = copiesOf(db, ids, links);
  for (const n of namesOf(db, family)) { const hit = conflictForBill(db, n.invoice_no, n.vendor, except); if (hit) return hit; }
  return null;
}

/** Whether a file was ever thrown away, or given back because it may never go out again (src/payouts/ownBank.ts givesBack), in this ledger; without one nothing below reads the inbox. */
export const anyThrown = (db: DB): boolean => !!db.prepare("SELECT 1 FROM transfers WHERE status = 'CANCELLED' AND failure_type IN ('file_thrown_away', 'bank_file_given_back') LIMIT 1").get();

/** Whether a file of this bill, whatever it is called now, was thrown away as never uploaded: a person pays it after that. */
export const familyFileThrown = (db: DB, id: string, links?: CopyLinks): boolean => anyThrown(db) && namesOf(db, copiesOf(db, [id], links)).some((n) => fileThrownFor(db, n));

/**
 * The thrown-away file that would have paid the same amount to the same account as this bill, or null; `named`: the bank's
 * statement names it since, so that money left (the first audit row that says so; a pending line and then the booked one are one payment). The bill may be the same one, read under a number that links the two to
 * nothing; or next month's. Code cannot tell, so it never refuses: a person signs, and is told.
 */
export function thrownFileLike(db: DB, inv: { currency: string; total: string; /** Undefined: not known now, so every such file of the amount may be its own. */ iban: string | null | undefined }): { proposal_id: string; named: number | null } | null {
  if ((inv.iban !== undefined && !inv.iban?.trim()) || !anyThrown(db)) return null;
  const like = db.prepare(`SELECT p.proposal_id, (SELECT MIN(a.seq) FROM audit_log a WHERE a.event = 'bank_statement.after_thrown_away' AND json_extract(a.payload_json, '$.request_id') = t.request_id) AS named
    FROM transfers t JOIN bank_files b ON b.request_id = t.request_id JOIN proposals p ON p.proposal_id = b.proposal_id
    WHERE t.status = 'CANCELLED' AND t.failure_type IN ('file_thrown_away', 'bank_file_given_back') AND t.currency = ? AND t.amount = ? AND (? IS NULL OR json_extract(p.terms_json, '$.creditor.iban_sha256') = ?) ORDER BY named DESC, t.rowid DESC LIMIT 1`)
    .get(inv.currency, fromCents(toCents(inv.total)), ...((sha) => [sha, sha])(inv.iban ? ibanSha(plainIban(inv.iban)) : null)) as { proposal_id: string; named: number | null } | undefined;
  return like ?? null;
}

const THROWN_WORDS = {
  en: { same: "A file for your own bank with this same amount to this same account was made before ({p}) and thrown away as never uploaded", not_named: "If your bank did get that file, this may pay the same bill a second time", named: "Your bank's statement shows since that it WAS paid. Sign only if this is another bill" },
  nl: { same: "Er is eerder een bestand voor je eigen bank gemaakt met ditzelfde bedrag naar dezelfde rekening ({p}), en weggegooid omdat het nooit was geüpload", not_named: "Heeft je bank dat bestand toch gekregen, dan betaalt dit misschien dezelfde rekening nog een keer", named: "Op het afschrift van je bank staat sindsdien dat het WEL is betaald. Teken alleen als dit een andere rekening is" },
};
/** The same, as said where a payment is signed. */
export function thrownFileWarnings(db: DB, inv: { currency: string; total: string; iban: string | null | undefined }, lang: "en" | "nl"): string[] {
  const like = thrownFileLike(db, inv), w = THROWN_WORDS[lang];
  return like ? [`${w.same.replace("{p}", like.proposal_id)}. ${like.named !== null ? w.named : w.not_named}.`] : [];
}

/** Another payout of the bill this payment was for, whatever it is called now, that was sent or is on its way: then it may have been paid twice. */
export function familyAlsoPaid(db: DB, r: { request_id: string; proposal_id: string; invoice_no: string }): { request_id: string; status: string } | undefined {
  const names = has(db, "ap_invoices") ? namesOf(db, copiesOf(db, invoicesOf(db, r.proposal_id).map((i) => i.id))).map((n) => n.invoice_no) : [];
  for (const invoice_no of [r.invoice_no, ...names]) { const other = alsoPaidUnder(db, { request_id: r.request_id, invoice_no }); if (other) return other; }
  return undefined;
}
