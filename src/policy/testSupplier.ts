// Who signs a test supplier (28 Dec 2026, the owner: "an own invoice is nearly always a new supplier, and the first time that
// is simply Face ID"). A new supplier needs two people at any amount (./fourEyes.ts). A pilot who is alone could therefore
// never see their own invoice through: the second person they lack would only sign an account that is on every bank's
// website as an example. So for this one kind of supplier, and for nobody else, one passkey is enough.
//
// All of it has to hold, and the engine writes it down once, for the exact terms, before anybody signs (ONE_SIGNS in the
// hash-chained audit log):
//   - a sandbox company, whose engine puts no real account on file;
//   - the account is one of the published test accounts;
//   - payments go to Purser's own made-up bank, where no transfer leaves;
//   - nobody else holds an approval key here: with two people who can sign, two people sign, as everywhere.
// Never a name, a text, a field of a request, an agent or a model. The passkey over the exact terms, the check of how the
// account was confirmed, the bank's answer on the name and every check of the execution guard stay as they are. One other
// byte in the terms, no such record, or two of them, and two people sign. A payment is not a supplier: its own rules hold.
import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { termsHash, type Terms } from "../lib/terms.js";
import type { ProposalRow } from "./approvals.js";
import { only } from "./practiceNow.js";

export const ONE_SIGNS = "payee.test_account_one_signs";

/** How many different people hold an approval key that still works: by account, and by name where the ledger knows no account. */
export function peopleWithKeys(db: DB): number {
  const keys = db.prepare("SELECT credential_id, label FROM passkeys WHERE status = 'ACTIVE'").all() as { credential_id: string; label: string }[], people = new Set<string>();
  for (const k of keys) {
    let person: string | undefined;
    try { person = (db.prepare("SELECT person FROM engine_passkey_people WHERE credential_id = ?").get(k.credential_id) as { person?: string } | undefined)?.person; } catch { /* a runner: no accounts */ }
    people.add(person ? `person ${person}` : `name ${k.label}`);
  }
  return people.size;
}

/** What the engine knows of the supplier: a published test account of a sandbox company, paid by the made-up bank. */
export interface TestSupplier { sandbox: boolean; testAccount: boolean; bank: string | null }
/** Whether one passkey would do for it now; what a person is told before they start. */
export const oneCouldSign = (db: DB, a: TestSupplier): boolean => a.sandbox && a.testAccount && a.bank === "simulated" && peopleWithKeys(db) <= 1;

/** Written by the engine right after it filed the supplier's proposal, and only then. True when one passkey is enough for it. */
export function recordOneSigns(db: DB, p: Pick<ProposalRow, "proposal_id" | "kind" | "terms_json">, a: TestSupplier, now: Date): boolean {
  if (p.kind !== "payee_add" || !oneCouldSign(db, a)) return false;
  if (db.prepare("SELECT 1 FROM audit_log WHERE event = ? AND subject = ? LIMIT 1").get(ONE_SIGNS, p.proposal_id)) return oneSigns(db, p);
  audit(db, "system", ONE_SIGNS, p.proposal_id, { terms_sha256: termsHash(JSON.parse(p.terms_json) as Terms), people_with_keys: peopleWithKeys(db) }, now);
  return true;
}

/** Asked by fourEyes(): the one record there is, about exactly these terms. Any doubt, and two people sign. */
export function oneSigns(db: DB, p: Pick<ProposalRow, "kind" | "terms_json">): boolean {
  if (p.kind !== "payee_add") return false;
  try {
    const terms = JSON.parse(p.terms_json) as Terms & { proposal_id?: unknown };
    if (typeof terms.proposal_id !== "string" || !terms.proposal_id) return false;
    return only(db, ONE_SIGNS, terms.proposal_id)?.terms_sha256 === termsHash(terms);
  } catch { return false; }
}
