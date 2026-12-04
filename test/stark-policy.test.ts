// The policy commitment for the per-payment STARK (src/proof/starkPolicy.ts): refusals first. The allowlist holds only
// ACTIVE payees clear of cooling-off, so a proof can never be stronger evidence than the execution guard's own rule; the
// commitment is published as an audit row without the opening; and a record is made only for an executed payment whose
// stored terms still hash to what was approved.

import { beforeAll, describe, expect, it } from "vitest";
import { openDb, type DB } from "../src/db/open.js";
import { setSystemDefaultAloneLimit } from "../src/policy/aloneLimit.js";
import { startCooling } from "../src/policy/payeeCooling.js";
import { policyVersion } from "../src/policy/versions.js";
import { TERMS_SCHEMA, termsHash, type Terms } from "../src/lib/terms.js";
import type { StarkVerifier } from "../src/proof/stark.js";
import { clearedPayees, recordStarkPolicyCommitment, starkPaymentRecord, starkPolicyOpening, STARK_POLICY_EVENT } from "../src/proof/starkPolicy.js";
import { loadStarkVerifier } from "../src/proof/starkNode.js";
import { withTestDefaults } from "./support/testDefaults.js";

const NOW = new Date("2026-12-04T09:00:00Z");
const SALT = "11".repeat(32);
const HEAD = "ab".repeat(32);

function company(): DB {
  const db = withTestDefaults(openDb(":memory:"));
  setSystemDefaultAloneLimit(db, "500.00", NOW);
  policyVersion(db, NOW);
  const ben = db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method, status) VALUES (?, ?, ?, ?, 'COBADEFFXXX', 'EUR', 'SWIFT', ?)");
  ben.run("ben_a", "Alpha GmbH", "1000", "a".repeat(64), "ACTIVE");
  ben.run("ben_old", "Alpha GmbH", "0999", "b".repeat(64), "REPLACED");
  ben.run("ben_cool", "Cooling BV", "2000", "c".repeat(64), "ACTIVE");
  // ben_cool's account was just added by a change that has not run: it cools off.
  db.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('payee.cooling_hours', '48', ?)").run(NOW.toISOString());
  startCooling(db, { vendor: "Cooling BV", beneficiaryId: "ben_cool", accountSha256: "c".repeat(64), accountLast4: "2000", reason: "new_payee", sourceProposalId: "P-9999" }, NOW);
  return db;
}

let v: StarkVerifier;
beforeAll(async () => { v = await loadStarkVerifier(); });

describe("the STARK's policy commitment", () => {
  it("leaves out a replaced account and a payee still cooling off", () => {
    const db = company();
    expect(clearedPayees(db, NOW)).toEqual(["ben_a"]);
    // Even once the wait is over, a cooling row whose change never ran stays out.
    expect(clearedPayees(db, new Date(NOW.getTime() + 49 * 3_600_000))).toEqual(["ben_a"]);
  });

  it("refuses more currencies than the STARK commits to, or none", () => {
    const db = company();
    expect(() => starkPolicyOpening(db, { currencies: ["EUR", "USD", "GBP", "CHF", "JPY"] })).toThrow(/1 to 4/);
    expect(() => starkPolicyOpening(db, { currencies: [] })).toThrow(/1 to 4/);
    expect(() => starkPolicyOpening(withTestDefaults(openDb(":memory:")), { currencies: ["EUR"] })).toThrow(/no policy version/);
  });

  it("refuses a record for a payment that did not run, or whose stored terms changed", () => {
    const db = company();
    const opening = starkPolicyOpening(db, { now: NOW, currencies: ["EUR"], salt: SALT });
    const id = "P-0001";
    const terms = { schema: TERMS_SCHEMA, kind: "invoice_payment", proposal_id: id, expires_at: "2026-12-05T09:00:00Z", amount: "100.00", currency: "EUR", beneficiary_id: "ben_a" } as Terms;
    db.prepare("INSERT INTO proposals (proposal_id, kind, terms_json, terms_sha256, created_by, status, expires_at, created_at) VALUES (?, 'invoice_payment', ?, ?, 'agent', 'APPROVED', ?, ?)")
      .run(id, JSON.stringify(terms), termsHash(terms), terms.expires_at, NOW.toISOString());
    const args = { tenant: "t_try_x", checkpoint: { n: 1, entries: 1, head: HEAD }, opening };
    expect(() => starkPaymentRecord(db, id, args)).toThrow(/only an executed payment/);
    expect(() => starkPaymentRecord(db, "P-0404", args)).toThrow(/not a proposal/);
    db.prepare("UPDATE proposals SET status = 'EXECUTED', terms_json = ? WHERE proposal_id = ?").run(JSON.stringify({ ...terms, amount: "100.01" }), id);
    expect(() => starkPaymentRecord(db, id, args)).toThrow(/do not hash/);
    // The terms as approved, but approved by a method the tier bit does not cover (a CLI prefix), or not at all.
    db.prepare("UPDATE proposals SET terms_json = ? WHERE proposal_id = ?").run(JSON.stringify(terms), id);
    expect(() => starkPaymentRecord(db, id, args)).toThrow(/no approval/);
    db.prepare("INSERT INTO approvals (proposal_id, decision, approved_sha256, approver, method, typed_prefix, created_at) VALUES (?, 'APPROVED', ?, 'cfo', 'cli', ?, ?)").run(id, termsHash(terms), termsHash(terms).slice(0, 8), NOW.toISOString());
    expect(() => starkPaymentRecord(db, id, args)).toThrow(/approved by cli/);
    // Approved with the passkey: the record the prover reads.
    db.prepare("UPDATE approvals SET method = 'passkey' WHERE proposal_id = ?").run(id);
    const rec = starkPaymentRecord(db, id, { ...args, termsSalt: SALT });
    expect(rec).toMatchObject({ format: "purser.stark-record/v1", approval: "passkey", terms_sha256: termsHash(terms), terms_salt: SALT, tenant: "t_try_x" });
    expect(v.termsCommitment(rec.canonical, rec.terms_sha256, rec.terms_salt).ok).toBe(true);
  });

  it("is published as an audit row that names the commitment and never the opening", () => {
    const db = company();
    const opening = starkPolicyOpening(db, { now: NOW, currencies: ["EUR", "USD"], salt: SALT });
    expect(opening).toEqual({ version: 1, limit: { currency: "EUR", amount: "500.00" }, currencies: ["EUR", "USD"], payees: ["ben_a"], salt: SALT });
    const c = recordStarkPolicyCommitment(db, v, "t_try_x", opening, NOW);
    expect(c).toMatch(/^[0-9a-f]{64}$/);
    const row = db.prepare("SELECT subject, payload_json FROM audit_log WHERE event = ?").get(STARK_POLICY_EVENT) as { subject: string; payload_json: string };
    expect(row.subject).toBe("v1");
    expect(JSON.parse(row.payload_json)).toEqual({ tenant: "t_try_x", version: 1, commitment: c });
    expect(row.payload_json).not.toContain("ben_a");
    expect(row.payload_json).not.toContain(SALT);
    // Another salt, tenant or allowlist commits to something else.
    expect(v.policyCommitment("t_try_x", { ...opening, salt: "22".repeat(32) })).not.toEqual({ ok: true, commitment: c });
    expect(v.policyCommitment("t_try_y", opening)).not.toEqual({ ok: true, commitment: c });
    expect(v.policyCommitment("t_try_x", { ...opening, payees: ["ben_a", "ben_cool"] })).not.toEqual({ ok: true, commitment: c });
    // A fresh salt each time when none is given.
    expect(starkPolicyOpening(db, { currencies: ["EUR"] }).salt).not.toBe(starkPolicyOpening(db, { currencies: ["EUR"] }).salt);
  });
});
