// Who signs a test supplier (28 Dec 2026, the owner: "an own invoice is nearly always a new supplier, and the first time that
// is simply Face ID"). A new supplier needs two people at any amount (./fourEyes.ts). A pilot who is alone could therefore
// never see their own invoice through: the second person they lack would only sign an account that is on every bank's
// website as an example. So for this one kind of supplier, and for nobody else, one passkey is enough.
//
// All of it has to hold, and the engine writes it down once, for the exact terms, before anybody signs (ONE_SIGNS in the
// hash-chained audit log):
//   - a sandbox company, whose engine puts no real account on file;
//   - the account that is put on file is one of the published test accounts, by its IBAN and by nothing beside it: terms
//     that also name an account number or a routing code are another account to a bank;
//   - payments go to Purser's own made-up bank, where no transfer leaves;
//   - nobody else holds an approval key here: with two people who can sign, two people sign, as everywhere.
// Asked again when the signature comes, by the bank it would go to then and the keys there are then (stillOne): when one of
// them is no longer so, that is written down too (ONE_ENDED), and from there on two people sign.
// Since 29 Dec 2026 (the owner: "one Face ID and done") such a supplier needs no signature of its own at all: a person's press
// puts it on file (src/ap/vendors.ts filePracticePayee, PRACTICE_ON_FILE in the same log), under the same four conditions,
// asked again at that moment. What is signed is the payment: its exact terms name the supplier, the account and the amount,
// and nothing is paid without that passkey. A proposal for one that was filed before still follows what is above.
// Never a name, a text, a field of a request, an agent or a model. The passkey over the exact terms, the check of how the
// account was confirmed, the bank's answer on the name and every check of the execution guard stay as they are. One other
// byte in the terms, no such record, or two of them, and two people sign. A payment is not a supplier: its own rules hold.
import { audit } from "../audit/log.js";
import { sameAccount } from "../db/accountMark.js";
import type { DB } from "../db/open.js";
import { openColumn } from "../db/sealedColumns.js";
import { ibanSha } from "../lib/ibanSha.js";
import { termsHash, type Terms } from "../lib/terms.js";
import { accountKey, type BankDetails } from "../payouts/routes.js";
import type { ProposalRow } from "./approvals.js";
import { only } from "./practiceNow.js";

export const ONE_SIGNS = "payee.test_account_one_signs", ONE_ENDED = "payee.test_account_one_ended";
/** A practice supplier put on file by a person's press, without a signature of its own. */
export const PRACTICE_ON_FILE = "payee.practice_on_file";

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

/** What the engine knows: which IBANs a sandbox company may use (null: no sandbox), and the bank an action would go to now. */
export interface TestSupplier { ibanAllowed: ((iban: string) => boolean) | null; bank: string | null }
/** The account as the terms, or a reading, name it. */
export interface NamedAccount { iban?: string | null | undefined; accountNumber?: string | null | undefined; routingValue?: string | null | undefined }
const bare = (s: string) => s.replace(/\s+/g, "").toUpperCase();
const published = (a: TestSupplier, x: NamedAccount): boolean => !!x.iban && !x.accountNumber && !x.routingValue && !!a.ibanAllowed?.(x.iban);
/** Whether one passkey would do for a supplier with this account now; what a person is told before they start. */
export const oneCouldSign = (db: DB, a: TestSupplier, x: NamedAccount): boolean => published(a, x) && a.bank === "simulated" && peopleWithKeys(db) <= 1;

/**
 * Whether this payee is a practice supplier as the engine put it on file: the one record there is about it, and the account
 * it was put on file with, unchanged since. There is nobody behind a published test account to call (./callbackVerify.ts).
 */
export function practicePayee(db: DB, beneficiaryId: string): boolean {
  try {
    const rows = db.prepare("SELECT subject, payload_json FROM audit_log WHERE event = ? AND json_extract(payload_json, '$.beneficiary_id') = ? LIMIT 2").all(PRACTICE_ON_FILE, beneficiaryId) as { subject: string; payload_json: string }[];
    if (rows.length !== 1) return false;
    const add = db.prepare("SELECT vendor, iban FROM payee_adds WHERE add_id = ? AND status = 'APPLIED'").get(rows[0]!.subject) as { vendor: string; iban: string } | undefined;
    const c = db.prepare("SELECT c.vendor, c.reason, c.source_proposal_id, c.account_sha256, b.iban_sha256 FROM payee_cooling c JOIN beneficiaries b ON b.beneficiary_id = c.beneficiary_id WHERE c.beneficiary_id = ?")
      .get(beneficiaryId) as { vendor: string; reason: string; source_proposal_id: string; account_sha256: string; iban_sha256: string } | undefined;
    if (!add || c?.reason !== "new_payee" || c.source_proposal_id !== rows[0]!.subject || c.vendor !== add.vendor || c.vendor !== (JSON.parse(rows[0]!.payload_json) as { vendor?: unknown }).vendor) return false;
    // The account as it was asked for, from its own encrypted column: the log carries no fingerprint of it.
    const sha = ibanSha(accountKey({ iban: openColumn(db, "payee_adds.iban", rows[0]!.subject, add.iban) } as BankDetails));
    return sameAccount(db, c.account_sha256, sha) && sameAccount(db, c.iban_sha256, sha);
  } catch { return false; }
}

/**
 * A supplier that was put on file without a signature, and that nobody signed a payment to yet: code never pays it alone,
 * whatever the limit (./approvals.ts approveWithinLimit). "Nothing is paid without that passkey" holds by this line. One
 * record is enough to refuse, also one that practicePayee would not take.
 */
export function awaitsFirstSignature(db: DB, beneficiaryId: unknown): boolean {
  if (typeof beneficiaryId !== "string" || !db.prepare("SELECT 1 FROM audit_log WHERE event = ? AND json_extract(payload_json, '$.beneficiary_id') = ? LIMIT 1").get(PRACTICE_ON_FILE, beneficiaryId)) return false;
  return !db.prepare(`SELECT 1 FROM proposals p JOIN approvals a ON a.proposal_id = p.proposal_id AND a.decision = 'APPROVED' AND a.method = 'passkey' AND a.approved_sha256 = p.terms_sha256
    WHERE p.status = 'EXECUTED' AND json_extract(p.terms_json, '$.beneficiary_id') = ? LIMIT 1`).get(beneficiaryId);
}

/** Whether every approval key there is belongs to this person (their account), or there is none yet: nobody else would have signed. */
export function onlyTheirKeys(db: DB, person: string | undefined): boolean {
  const keys = db.prepare("SELECT credential_id FROM passkeys WHERE status = 'ACTIVE'").all() as { credential_id: string }[];
  if (!keys.length) return true;
  try { return person !== undefined && keys.every((k) => (db.prepare("SELECT person FROM engine_passkey_people WHERE credential_id = ?").get(k.credential_id) as { person?: string } | undefined)?.person === person); } catch { return false; }
}

/** The account in a supplier's terms: the IBAN they state and the one in the bank's details are the same, or there is none. */
function accountIn(termsJson: string): NamedAccount {
  const t = JSON.parse(termsJson) as { iban?: unknown; bank?: { iban?: unknown; accountNumber?: string; routingValue?: string } };
  return typeof t.iban === "string" && typeof t.bank?.iban === "string" && bare(t.iban) === bare(t.bank.iban) ? { iban: t.iban, accountNumber: t.bank.accountNumber, routingValue: t.bank.routingValue } : {};
}

/** Written by the engine right after it filed the supplier's proposal, and only then. True when one passkey is enough for it. */
export function recordOneSigns(db: DB, p: Pick<ProposalRow, "proposal_id" | "kind" | "terms_json">, a: TestSupplier, now: Date): boolean {
  if (p.kind !== "payee_add" || !oneCouldSign(db, a, accountIn(p.terms_json))) return false;
  if (db.prepare("SELECT 1 FROM audit_log WHERE event = ? AND subject = ? LIMIT 1").get(ONE_SIGNS, p.proposal_id)) return oneSigns(db, p);
  audit(db, "system", ONE_SIGNS, p.proposal_id, { terms_sha256: termsHash(JSON.parse(p.terms_json) as Terms), people_with_keys: peopleWithKeys(db) }, now);
  return true;
}

/**
 * Asked by the engine as a signature comes in, before it is judged, while the proposal still waits: the bank it goes to and
 * the people with a key are looked at again. No longer so: written down, and two people sign it from then on.
 */
export function stillOne(db: DB, p: Pick<ProposalRow, "proposal_id" | "kind" | "terms_json"> & { status: string }, a: TestSupplier, now: Date): boolean {
  if (!oneSigns(db, p)) return false;
  if (p.status !== "PENDING_APPROVAL" || oneCouldSign(db, a, accountIn(p.terms_json))) return true;
  audit(db, "system", ONE_ENDED, p.proposal_id, { bank: a.bank, people_with_keys: peopleWithKeys(db) }, now);
  return false;
}

/** Asked by fourEyes(): the one record there is, about exactly these terms, and not ended. Any doubt, and two people sign. */
export function oneSigns(db: DB, p: Pick<ProposalRow, "kind" | "terms_json">): boolean {
  if (p.kind !== "payee_add") return false;
  try {
    const terms = JSON.parse(p.terms_json) as Terms & { proposal_id?: unknown };
    if (typeof terms.proposal_id !== "string" || !terms.proposal_id) return false;
    if (db.prepare("SELECT 1 FROM audit_log WHERE event = ? AND subject = ? LIMIT 1").get(ONE_ENDED, terms.proposal_id)) return false;
    return only(db, ONE_SIGNS, terms.proposal_id)?.terms_sha256 === termsHash(terms);
  } catch { return false; }
}
