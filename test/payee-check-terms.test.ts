// Verification of Payee in the signed terms (v1.7.0): terms v2 (kit11.approval-terms/v2) carry payee_check, the CFO
// signs over it, and execution refuses a no_match or a check older than the CFO's policy allows, before any outside call
// (hashFirst) and inside the execution guard (beginExecution). v1 terms, and receipts signed over them, verify as before.
// Breaks if a no_match or a stale check runs, if a changed payee_check passes the hash, if v2 terms without a well-formed
// payee_check canonicalise, or if a v1 hash or receipt changes.
import { describe, expect, it } from "vitest";
import { openDb, type DB } from "../src/db/open.js";
import { canonicalTerms, termsHash, TERMS_SCHEMA, TERMS_SCHEMA_V2, type Terms } from "../src/lib/terms.js";
import { beginExecution, createProposal } from "../src/policy/approvals.js";
import { hashFirst } from "../src/policy/hashFirst.js";
import { payeeCheckRefusal } from "../src/policy/payeeCheck.js";
import { permitTypedApprovals } from "../src/policy/typedApproval.js";
import { PAYEE_CHECK_AGE_KEY, payeeCheckAgeLoosens } from "../src/policy/payeeCheckRule.js";
import { loosens } from "../src/policy/loosens.js";
import { verifyReceipt } from "../src/try/receipt.js";
import { describeTerms, payeeCheckFacts } from "../src/approve/client.js";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const NOW = new Date("2026-12-02T10:00:00Z");
const check = (result: string, checked_at = "2026-12-02T09:00:00Z") => ({ result, checked_at, provider_ref: "vop-test-0001" });

function v2(id: string, payee_check: unknown): Terms {
  return { schema: TERMS_SCHEMA_V2, kind: "invoice_payment", proposal_id: id, expires_at: "2026-12-02T12:00:00Z", amount: "120.00", currency: "EUR", vendor: "Bergtex Textil GmbH", invoice_no: `BTX-${id}`, payee_check } as unknown as Terms;
}

/** Filed and approved by typed prefix (no passkey enrolled, so it stands as the CLI's approval does). */
function approved(db: DB, terms: Terms): string {
  createProposal(db, { terms, createdBy: "treasury" }, NOW);
  const hash = termsHash(terms);
  db.prepare("INSERT INTO approvals (proposal_id, decision, approved_sha256, approver, method, typed_prefix, created_at) VALUES (?, 'APPROVED', ?, 'max', 'cli', ?, ?)").run(terms.proposal_id, hash, hash.slice(0, 8), NOW.toISOString());
  db.prepare("UPDATE proposals SET status = 'APPROVED' WHERE proposal_id = ?").run(terms.proposal_id);
  return hash;
}
const thrown = (f: () => unknown): string | null => { try { f(); return null; } catch (e) { return (e as Error).message; } };

describe("terms v2: payee_check is part of what is signed", () => {
  it("canonicalises v2 terms with a well-formed payee_check, and the check is inside the hash", () => {
    const a = v2("P-0001", check("match"));
    const b = v2("P-0001", check("close_match"));
    expect(canonicalTerms(a)).toContain('"payee_check":{"checked_at":"2026-12-02T09:00:00Z","provider_ref":"vop-test-0001","result":"match"}');
    expect(termsHash(a)).not.toBe(termsHash(b));
  });

  it("refuses v2 terms without a payee_check, with an unknown result, a bad time, no reference or an extra member", () => {
    expect(thrown(() => canonicalTerms(v2("P-0001", undefined)))).toMatch(/v2 terms carry payee_check/);
    expect(thrown(() => canonicalTerms(v2("P-0001", check("maybe"))))).toMatch(/payee_check.result must be one of/);
    expect(thrown(() => canonicalTerms(v2("P-0001", check("match", "2026-12-02 09:00"))))).toMatch(/checked_at must be UTC/);
    expect(thrown(() => canonicalTerms(v2("P-0001", { result: "match", checked_at: "2026-12-02T09:00:00Z", provider_ref: "" })))).toMatch(/provider_ref/);
    expect(thrown(() => canonicalTerms(v2("P-0001", { ...check("match"), override: "yes" })))).toBe("payee_check has an unknown member: override");
  });

  it("keeps v1 exactly as it was: the same canonical text and hash as before v2 existed", () => {
    const t = { schema: TERMS_SCHEMA, kind: "invoice_payment", proposal_id: "P-0004", expires_at: "2026-10-30T08:00:00Z", amount: "1850.00", currency: "EUR" } as Terms;
    expect(canonicalTerms(t)).toBe('{"amount":"1850.00","currency":"EUR","expires_at":"2026-10-30T08:00:00Z","kind":"invoice_payment","proposal_id":"P-0004","schema":"kit11.approval-terms/v1"}');
    expect(termsHash(t)).toBe(createHash("sha256").update(canonicalTerms(t)).digest("hex"));
  });
});

describe("execution refuses a no_match and a stale check (before any outside call and in the guard)", () => {
  it("runs a match and a close_match checked within the policy's age", () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    for (const [id, r] of [["P-0001", "match"], ["P-0002", "close_match"]] as const) {
      approved(db, v2(id, check(r)));
      expect(() => hashFirst(db, id, NOW)).not.toThrow();
      expect(thrown(() => beginExecution(db, id, () => {}, NOW))).toBeNull();
    }
  });

  it("refuses a no_match: the signed answer says the name is not the account's", () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    approved(db, v2("P-0001", check("no_match")));
    expect(thrown(() => hashFirst(db, "P-0001", NOW))).toMatch(/payee check: the payee's bank answered no_match/);
    expect(thrown(() => beginExecution(db, "P-0001", () => {}, NOW))).toMatch(/no_match/);
    expect((db.prepare("SELECT status FROM proposals WHERE proposal_id = 'P-0001'").get() as { status: string }).status).toBe("APPROVED");
  });

  it("refuses a check older than the policy allows (24 hours by default; the CFO's setting when set)", () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    approved(db, v2("P-0001", check("match", "2026-12-01T09:59:00Z")));
    expect(thrown(() => hashFirst(db, "P-0001", NOW))).toMatch(/older than the 24 hours the policy allows/);
    expect(thrown(() => beginExecution(db, "P-0001", () => {}, NOW))).toMatch(/older than the 24 hours/);
    // A tighter policy: one hour. A check two hours old is refused now too.
    db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, '1', ?)").run(PAYEE_CHECK_AGE_KEY, NOW.toISOString());
    approved(db, v2("P-0002", check("match", "2026-12-02T08:00:00Z")));
    expect(thrown(() => beginExecution(db, "P-0002", () => {}, NOW))).toMatch(/older than the 1 hours/);
    expect(payeeCheckRefusal(db, v2("P-0003", check("match", "2026-12-02T09:30:00Z")), NOW)).toBeNull();
  });

  it("refuses a payee_check changed after the signature through the hash, before its answer is read", () => {
    const db = openDb(":memory:");
    const hash = approved(db, v2("P-0001", check("no_match")));
    const forged = v2("P-0001", check("match"));
    db.prepare("UPDATE proposals SET terms_json = ?, terms_sha256 = ? WHERE proposal_id = 'P-0001'").run(JSON.stringify(forged), termsHash(forged));
    expect(thrown(() => beginExecution(db, "P-0001", () => {}, NOW))).toBe(`P-0001: terms do not match the approved hash ${hash}`);
  });

  it("asks nothing of v1 terms: they run as before", () => {
    const db = openDb(":memory:");
    expect(payeeCheckRefusal(db, { schema: TERMS_SCHEMA }, NOW)).toBeNull();
  });

  it("a longer age loosens the policy (Face ID on the runner); a shorter one tightens", () => {
    expect(payeeCheckAgeLoosens("24", "72")).toBe(true);
    expect(payeeCheckAgeLoosens("24", "4")).toBe(false);
    expect(loosens({ key: PAYEE_CHECK_AGE_KEY, from: "24", to: "72" })).toBe(true);
    expect(loosens({ key: PAYEE_CHECK_AGE_KEY, from: "24", to: "1" })).toBe(false);
    expect(loosens({ key: PAYEE_CHECK_AGE_KEY, from: "24", to: "x" })).toBe(true);
  });
});

describe("the approval page shows the signed payee check", () => {
  const terms = (kind: string, result: string) => ({ ...v2("P-0001", check(result)), kind, beneficiary_name: "Bergtex Textil GmbH", creditor: { name: "Bergtex Textil GmbH", iban_last4: "3000", bic: "COBADEFFXXX" }, debtor: { name: "Northwind Outdoor B.V.", iban: "NL91ABNA0417164300", bic: "ABNANL2A" } }) as unknown as Record<string, unknown>;

  it("as a row on every payment kind, a warning for anything but match, and a no_match not approvable", () => {
    for (const kind of ["invoice_payment", "supplier_payment", "bank_file_payment"]) {
      const ok = describeTerms(terms(kind, "match"), {});
      expect(ok.rows).toContainEqual(["Payee check", "the name matches the account (Verification of Payee, 2026-12-02T09:00:00Z, ref vop-test-0001)"]);
      expect(ok.approvable).toBe(true);
      const close = describeTerms(terms(kind, "close_match"), {});
      expect(close.warnings.join(" ")).toMatch(/close_match/);
      const no = describeTerms(terms(kind, "no_match"), {});
      expect(no.approvable).toBe(false);
      expect(no.warnings.join(" ")).toMatch(/no_match.*do not approve/);
    }
    expect(describeTerms(terms("bank_file_payment", "not_checked"), {}).warnings.join(" ")).toMatch(/were not checked/);
    expect(payeeCheckFacts({ kind: "invoice_payment" })).toEqual({ row: null, warning: null, blocks: false }); // v1 terms: nothing
  });
});

describe("v1 receipts still verify", () => {
  it("verifies the committed v1 receipt of the 7 November Airwallex run, unchanged (npm run verify-approval)", () => {
    const receipt = JSON.parse(readFileSync(fileURLToPath(new URL("../docs/runs/2026-11-07-awx-1/receipt-P-0002.json", import.meta.url)), "utf8")) as { terms?: { schema?: string } };
    expect(JSON.stringify(receipt)).toContain('"schema":"kit11.approval-terms/v1"');
    const r = verifyReceipt(receipt);
    expect(r.checks.filter((c) => !c.ok)).toEqual([]);
    expect(r.ok).toBe(true);
  });
});
