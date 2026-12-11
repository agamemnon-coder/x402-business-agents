// The bank file rail (src/payouts/bankFile.ts) asks no less than the CFO's policy asks of an invoice payment on the same
// money: the second key (src/policy/secondKey.ts), two people for an amount far above what the payee is usually paid
// (src/policy/usualAmount.ts), one payee history across both rails (paidBefore), and the executor's holds (the treasury
// velocity stop, a pause, a revoked agent, the paying legal entity: src/executors/invoicePayment.ts holdReason).
// Breaks if one passkey files a pain.001 that the CFO's policy sends to a second key or a second person, or if a bank
// file is handed out while the treasury agent is stopped, paused or revoked, or from no entity the CFO allows.
import { describe, expect, it } from "vitest";
import { ibanSha } from "../src/agents/invoice.js";
import { openDb, type DB } from "../src/db/open.js";
import { sha256Hex, type PayeeCheck } from "../src/lib/terms.js";
import { confirmPasskey, fingerprintOf, openEnrolment } from "../src/passkey/ledger.js";
import { processAssertion, processRegistration, type InboxItem } from "../src/passkey/process.js";
import { challengeFor } from "../src/passkey/webauthn.js";
import { bankFileOf, executeBankFile, proposeBankFilePayment, type BankFileTerms } from "../src/payouts/bankFile.js";
import { registerEntity } from "../src/policy/entities.js";
import { revokePrincipal } from "../src/policy/principals.js";
import { paidBefore, secondKeyReasons } from "../src/policy/secondKey.js";
import { twoPeopleReason } from "../src/policy/usualAmount.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";

const RP = "purser.example";
const ORIGIN = `https://${RP}`;
const NOW = new Date("2026-12-02T10:00:00Z");
const DAY = 86_400_000;
// Test IBANs only: the ISO 13616 / ECBS documentation examples, belonging to no one's real account here.
const SUPPLIER_IBAN = "DE89370400440532013000";
const COMPANY_IBAN = "NL91ABNA0417164300";
let tickets = 0;
let counter = 0;
const item = (kind: InboxItem["kind"], body: unknown, proposalId: string | null = null): InboxItem =>
  ({ ticket: `t-${++tickets}`, kind, proposal_id: proposalId, body: JSON.stringify(body), received_at: NOW.toISOString() });
const check: PayeeCheck = { result: "match", checked_at: "2026-12-02T09:30:00Z", provider_ref: "vop-test-0001" };
const thrown = async (f: () => Promise<unknown>): Promise<string | null> => { try { await f(); return null; } catch (e) { return (e as Error).message; } };
const set = (db: DB, k: string, v: string) => db.prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, ?)").run(k, v, NOW.toISOString());

/** A ledger with the supplier on file (ben-1), a EUR 9,000.00 invoice as read, the company's own account and the CFO's passkey. */
async function ledger(amount = "9000.00"): Promise<{ db: DB; phone: FakeAuthenticator }> {
  const db = openDb(":memory:");
  set(db, "bank_file.debtor_name", "Northwind Outdoor B.V.");
  set(db, "bank_file.debtor_iban", COMPANY_IBAN);
  set(db, "bank_file.debtor_bic", "ABNANL2A");
  set(db, "approval.confirmation", "opted_out");
  db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES ('ben-1', 'Bergtex Textil GmbH', '3000', ?, 'COBADEFFXXX', 'EUR', 'LOCAL')").run(ibanSha(SUPPLIER_IBAN));
  const inv = { invoice_no: "BTX-2026-12", vendor: "Bergtex Textil GmbH", amount, currency: "EUR", due_date: "2026-12-10", iban: SUPPLIER_IBAN, bic: "COBADEFFXXX", reference: "RF18 BTX 2026 12" };
  db.prepare("INSERT INTO invoices (invoice_no, vendor, amount, currency, due_date, iban_sha256, bic, beneficiary_id, doc_sha256, extracted_json, status) VALUES (?, ?, ?, ?, ?, ?, ?, 'ben-1', 'd', ?, 'RECEIVED')")
    .run(inv.invoice_no, inv.vendor, inv.amount, inv.currency, inv.due_date, ibanSha(SUPPLIER_IBAN), inv.bic, JSON.stringify(inv));
  const phone = new FakeAuthenticator();
  const { window, code } = openEnrolment(db, { rpId: RP, origin: ORIGIN }, NOW);
  await processRegistration(db, item("registration", { code, credential: phone.register({ challenge: window.challenge, origin: ORIGIN, rpId: RP }) }), { label: "max" }, NOW);
  confirmPasskey(db, fingerprintOf(phone.spkiSha256), NOW);
  return { db, phone };
}

/** Invoice payments to ben-1 already paid (EXECUTED, approved `daysAgo` days ago), oldest first. */
function paid(db: DB, amounts: string[], daysAgo: number[]): void {
  amounts.forEach((amount, i) => {
    const id = `H-${i + 1}`;
    const at = new Date(NOW.getTime() - daysAgo[i]! * DAY).toISOString();
    const terms = { kind: "invoice_payment", proposal_id: id, invoice_no: `BTX-OLD-${i + 1}`, vendor: "Bergtex Textil GmbH", beneficiary_id: "ben-1", beneficiary_name: "Bergtex Textil GmbH", amount, currency: "EUR", iban_last4: "3000", bic: "COBADEFFXXX" };
    const json = JSON.stringify(terms);
    db.prepare("INSERT INTO proposals (proposal_id, kind, terms_json, terms_sha256, created_by, status, expires_at, created_at) VALUES (?, 'invoice_payment', ?, ?, 'treasury', 'EXECUTED', ?, ?)").run(id, json, sha256Hex(json), at, at);
    db.prepare("INSERT INTO approvals (proposal_id, decision, approved_sha256, approver, method, typed_prefix, created_at) VALUES (?, 'APPROVED', ?, 'max', 'passkey', 'x', ?)").run(id, sha256Hex(json), at);
  });
}

function propose(db: DB): { id: string; hash: string; terms: BankFileTerms } {
  const out = proposeBankFilePayment(db, { invoiceNo: "BTX-2026-12", payeeCheck: check }, NOW);
  if (out.kind !== "proposed") throw new Error(out.reason);
  return { id: out.proposal.proposal_id, hash: out.proposal.terms_sha256, terms: out.terms };
}

/** One passkey signature over the exact terms: what the assertion did ("approved", "cosigned", "second_key" …). */
async function signOnce(db: DB, phone: FakeAuthenticator, id: string, hash: string): Promise<string> {
  const r = await processAssertion(db, item("assertion", { proposal_id: id, terms_sha256: hash, credential: phone.sign({ challenge: challengeFor(hash), origin: ORIGIN, rpId: RP, counter: ++counter }) }, id), NOW);
  return r.status;
}

const statusOf = (db: DB, id: string) => (db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(id) as { status: string }).status;
const payouts = (db: DB) => db.prepare("SELECT request_id, status FROM transfers").all();

describe("the bank file rail asks what the CFO's policy asks of an invoice payment", () => {
  it("refuses one passkey on a bank file the second key covers: above the second-key amount, and a payee first paid last week", async () => {
    const { db, phone } = await ledger();
    set(db, "approval.second_key_eur", "5000.00");
    set(db, "approval.second_key_new_payee", "on");
    paid(db, ["1500.00"], [7]);
    const p = propose(db);
    const reasons = secondKeyReasons(db, { kind: p.terms.kind, terms_json: JSON.stringify(p.terms) }, NOW);
    expect(reasons).toEqual(["amount at or above EUR 5000.00", "new payee (first paid less than 30 days ago)"]);
    // The same terms as an invoice payment get the same reasons.
    expect(secondKeyReasons(db, { kind: "invoice_payment", terms_json: JSON.stringify({ kind: "invoice_payment", vendor: p.terms.vendor, beneficiary_id: "ben-1", amount: "9000.00", currency: "EUR", iban_last4: "3000", bic: "COBADEFFXXX" }) }, NOW)).toEqual(reasons);
    expect(await signOnce(db, phone, p.id, p.hash)).toBe("second_key");
    expect(statusOf(db, p.id)).toBe("PENDING_APPROVAL");
    expect(await thrown(() => executeBankFile(db, p.id, NOW))).toMatch(/not approved/);
    expect(bankFileOf(db, p.id)).toBeNull();
    expect(payouts(db)).toEqual([]);
  });

  it("refuses one person on a bank file far above what its payee is usually paid: two people sign it", async () => {
    const { db, phone } = await ledger();
    set(db, "approval.two_people_multiple", "3");
    paid(db, ["1500.00", "1500.00", "1500.00", "1500.00"], [90, 70, 50, 7]);
    const p = propose(db);
    // The requirement is in the terms the passkeys sign, with its numbers.
    expect(p.terms).toMatchObject({ two_people: { rule: "unusual_amount", usual: "1500.00", currency: "EUR", multiple: "3", median_of: "4" } });
    expect(twoPeopleReason(db, { kind: p.terms.kind, terms_json: JSON.stringify(p.terms) })).toMatchObject({ rule: "unusual_amount" });
    expect(await signOnce(db, phone, p.id, p.hash)).toBe("cosigned");
    expect(statusOf(db, p.id)).toBe("PENDING_APPROVAL");
    expect(await thrown(() => executeBankFile(db, p.id, NOW))).toMatch(/not approved/);
    expect(bankFileOf(db, p.id)).toBeNull();
  });

  it("P13-024: refuses to plan, and to file, a bank country or rail the CFO policy does not allow", async () => {
    const { db, phone } = await ledger("1850.00");
    set(db, "payout.countries", "NL");
    expect(proposeBankFilePayment(db, { invoiceNo: "BTX-2026-12", payeeCheck: check }, NOW)).toEqual({ kind: "refused", reason: "the CFO policy pays suppliers' banks only in NL, not in DE; nothing is planned" });
    set(db, "payout.countries", "");
    set(db, "payout.methods", "SWIFT");
    expect(proposeBankFilePayment(db, { invoiceNo: "BTX-2026-12", payeeCheck: check }, NOW)).toEqual({ kind: "refused", reason: "the CFO policy pays suppliers only by SWIFT, not by LOCAL; nothing is planned" });
    set(db, "payout.methods", "");
    const p = propose(db);
    expect(await signOnce(db, phone, p.id, p.hash)).toBe("approved");
    // Narrowed after the CFO signed: nothing is filed.
    set(db, "payout.countries", "NL");
    expect(await thrown(() => executeBankFile(db, p.id, NOW))).toMatch(/^the CFO policy pays suppliers' banks only in NL, not in DE; nothing is filed/);
    expect(bankFileOf(db, p.id)).toBeNull();
    expect(payouts(db)).toEqual([]);
  });

  it("refuses to file while the treasury agent is stopped (velocity limit)", async () => {
    const { db, phone } = await ledger("1850.00");
    const p = propose(db);
    expect(await signOnce(db, phone, p.id, p.hash)).toBe("approved");
    set(db, "stop.treasury", "on");
    expect(await thrown(() => executeBankFile(db, p.id, NOW))).toMatch(/treasury agent was stopped automatically \(velocity limit\)/);
    expect(bankFileOf(db, p.id)).toBeNull();
    expect(payouts(db)).toEqual([]);
  });

  it("refuses to file while the treasury agent is paused, or after its identity was revoked", async () => {
    const { db, phone } = await ledger("1850.00");
    const p = propose(db);
    expect(await signOnce(db, phone, p.id, p.hash)).toBe("approved");
    set(db, "pause.treasury", "on");
    expect(await thrown(() => executeBankFile(db, p.id, NOW))).toMatch(/treasury agent is paused by the CFO/);
    const b = await ledger("1850.00");
    const q = propose(b.db);
    expect(await signOnce(b.db, b.phone, q.id, q.hash)).toBe("approved");
    revokePrincipal(b.db, "treasury", "test: key leaked", "max", NOW);
    expect(await thrown(() => executeBankFile(b.db, q.id, NOW))).toMatch(/principal_revoked/);
    expect(payouts(db)).toEqual([]);
    expect(payouts(b.db)).toEqual([]);
  });

  it("refuses to file from no legal entity when the company holds entities (entity refusal)", async () => {
    const { db, phone } = await ledger("1850.00");
    const p = propose(db);
    expect(await signOnce(db, phone, p.id, p.hash)).toBe("approved");
    registerEntity(db, "system", { id: "nl-bv", name: "Northwind Outdoor BV", country: "NL", currency: "EUR", funding_account: "acct_nwbv_0001" }, NOW);
    expect(await thrown(() => executeBankFile(db, p.id, NOW))).toMatch(/entity_missing/);
    expect(bankFileOf(db, p.id)).toBeNull();
    expect(payouts(db)).toEqual([]);
  });

  it("still files an ordinary small bank file with one passkey, the rules on and none of them met", async () => {
    const { db, phone } = await ledger("1850.00");
    set(db, "approval.second_key_eur", "5000.00");
    set(db, "approval.two_people_multiple", "3");
    set(db, "approval.four_eyes_eur", "5000.00");
    paid(db, ["1000.00", "1000.00", "1000.00", "1000.00"], [120, 90, 60, 45]);
    const p = propose(db);
    expect(p.terms).not.toHaveProperty("two_people");
    expect(await signOnce(db, phone, p.id, p.hash)).toBe("approved");
    const f = await executeBankFile(db, p.id, NOW);
    expect(f.again).toBe(false);
    expect(statusOf(db, p.id)).toBe("EXECUTED");
    expect(payouts(db)).toEqual([expect.objectContaining({ status: "FILED" })]);
  });

  it("counts a filed bank file in the payee's history, as an invoice payment to the same payee", async () => {
    const { db, phone } = await ledger("1850.00");
    const p = propose(db);
    await signOnce(db, phone, p.id, p.hash);
    await executeBankFile(db, p.id, NOW);
    expect(paidBefore(db)).toEqual([expect.objectContaining({ kind: "bank_file_payment", beneficiary_id: "ben-1", vendor: "Bergtex Textil GmbH", amount: "1850.00", currency: "EUR", iban_last4: "3000", bic: "COBADEFFXXX" })]);
    set(db, "approval.second_key_new_payee", "on");
    const next = { kind: "invoice_payment", vendor: "Bergtex Textil GmbH", beneficiary_id: "ben-1", amount: "100.00", currency: "EUR", iban_last4: "3000", bic: "COBADEFFXXX" };
    expect(secondKeyReasons(db, { kind: "invoice_payment", terms_json: JSON.stringify(next) }, new Date(NOW.getTime() + DAY))).toEqual(["new payee (first paid less than 30 days ago)"]);
  });
});
