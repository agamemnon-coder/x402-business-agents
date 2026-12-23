// The note of a signed payment (21 Dec 2026, owner-directed): what a payment's page draws once a person signed it. Read
// from the signed terms and the stored signatures only, and only while the terms still hash to the hash the approval
// records (confirmationOf): it can say nothing that the signature does not cover, except when it was signed and by which
// kinds of key. Never the account in full, never a name of who signed, never a key id.
//
// An approval by code within the limit to pay alone has no signature, so it has no note.

import type { DB } from "../db/open.js";
import { confirmationOf } from "./cooldown.js";

/** passkey: the CFO's WebAuthn signature. post_quantum: its ML-DSA leg. security_key: a second key. second_person: four eyes. */
export type NoteSignature = "passkey" | "post_quantum" | "security_key" | "second_person";

export interface SignedNote {
  proposal_id: string;
  /** A decimal string, as signed. */
  amount: string;
  currency: string;
  payee: string;
  invoice_no: string | null;
  /** The invoice's due date, when the signed terms name one. */
  due: string | null;
  /** The last four characters of the payee's account, as the signed terms show it; null when they show none. */
  account_ending: string | null;
  /** Which signatures over exactly these terms are stored, each checked before it was stored. */
  signatures: NoteSignature[];
  signed_at: string;
  terms_sha256: string;
  /** The signed terms say it is test money. */
  test_money: boolean;
}

/** Rows of a table that only exists once its feature was used: 0 when it does not. */
function count(db: DB, table: string, where: string, ...args: string[]): number {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table)) return 0;
  return (db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).get(...args) as { n: number }).n;
}

/** The note of one payment, or null: not a payment, not approved, changed since, or approved without a person's signature. */
export function signedNote(db: DB, proposalId: string): SignedNote | null {
  const c = confirmationOf(db, proposalId);
  if (!c || !/^\d+\.\d{2}$/.test(c.amount)) return null;
  const ids = [proposalId, c.terms_sha256];
  if (!count(db, "passkey_assertions", "proposal_id = ? AND terms_sha256 = ? AND outcome = 'APPROVED'", ...ids)) return null;
  const signatures: NoteSignature[] = ["passkey"];
  if (count(db, "pq_leg_assertions", "proposal_id = ? AND terms_sha256 = ?", ...ids)) signatures.push("post_quantum");
  if (count(db, "second_factors", "proposal_id = ? AND terms_sha256 = ? AND factor = 'security_key'", ...ids)) signatures.push("security_key");
  if (count(db, "cosignatures", "proposal_id = ? AND terms_sha256 = ?", ...ids) > 1) signatures.push("second_person");
  const row = db.prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(proposalId) as { terms_json: string };
  const due = (JSON.parse(row.terms_json) as { due_date?: unknown }).due_date;
  return { proposal_id: proposalId, amount: c.amount, currency: c.currency, payee: c.payee, invoice_no: c.invoice_no, due: typeof due === "string" && /^\d{4}-\d{2}-\d{2}$/.test(due) ? due : null,
    account_ending: c.account_last4, signatures, signed_at: c.approved_at, terms_sha256: c.terms_sha256, test_money: c.test_money };
}
