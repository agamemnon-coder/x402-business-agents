// Terms v3 (P08-014, P08-015): every kind's signed terms bind the company (tenant), the CFO policy in force at filing
// (policy_version), and, where the kind moves money, amount, currency, payee, bank details, fee, FX and the attempt,
// each in one unambiguous form. The execution guard refuses terms signed for another company, under a policy that is no
// longer the one in force, or whose fee, FX or attempt differ from what is about to be sent. v1 and v2 terms, and the
// receipts and vectors signed over them, canonicalise, hash and verify exactly as before. The WebAuthn challenge stays
// SHA-256("purser/approve/v1" || terms_sha256).
// Breaks if a v3 kind can leave out tenant, policy_version, expiry or (moving money) amount, currency or payee, if terms
// of one company run in another's ledger, if a policy change since filing lets a payment run, if a changed fee, FX
// quote or attempt passes, or if a v1/v2 hash, receipt or vector changes.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { openDb, type DB } from "../src/db/open.js";
import { permitTypedApprovals } from "../src/policy/typedApproval.js";
import { canonicalTerms, termsHash, TERMS_SCHEMA_V3, type Terms } from "../src/lib/terms.js";
import { boundOf, TERMS_BINDINGS, termsV3Problem } from "../src/lib/termsBinding.js";
import { approvalChallengeOf } from "../src/lib/challengeDomain.js";
import { beginExecution, createProposal, ProposalRefused } from "../src/policy/approvals.js";
import { contextDifferences, executionRefusal, policyInForce, sendingNow, signedContext, termsEnvelopeV3 } from "../src/policy/termsV3.js";
import { policyVersion } from "../src/policy/versions.js";
import { ledgerTenant } from "../src/fraudmodel/gate.js";
import { payoutRequestId } from "../src/payouts/requestId.js";
import { verifyReceipt } from "../src/try/receipt.js";
import { describeTerms } from "../src/approve/client.js";

const NOW = new Date("2026-12-10T10:00:00Z");
const EXPIRES = "2026-12-10T12:00:00Z";
const TENANT = "0123456789abcdef0123456789abcdef";
const POLICY = "a".repeat(64);
const env = { schema: TERMS_SCHEMA_V3, tenant: TENANT, policy_version: POLICY, expires_at: EXPIRES };
const thrown = (f: () => unknown): string | null => { try { f(); return null; } catch (e) { return (e as Error).message; } };

/** One well-formed v3 terms object of each kind (the shape its builder files). */
const SAMPLES: Record<string, Record<string, unknown>> = {
  supplier_payment: { ...env, kind: "supplier_payment", proposal_id: "P-0001", invoice_no: "INV-1", vendor: "Bergtex", amount: "1200.00", currency: "EUR", method: "LOCAL", clearing: "SEPA",
    beneficiary_id: "ben_1", beneficiary_name: "Bergtex Textil GmbH", account: "DE89…3000", fee_reserve: "0.00", reference: "INV-1", reason: "goods_purchased",
    transfer_request_id: "00000000-0000-5000-8000-000000000000", attempt: "1", conversion: null, platform_fee: null },
  invoice_payment: { ...env, kind: "invoice_payment", proposal_id: "P-0002", invoice_no: "INV-2", vendor: "Bergtex", amount: "120.00", currency: "EUR", fee_max: "0.00",
    beneficiary_id: "ben_1", beneficiary_name: "Bergtex Textil GmbH", iban_last4: "3000", bic: "COBADEFFXXX", method: "LOCAL", transfer_request_id: "00000000-0000-5000-8000-000000000001", attempt: "1", conversion: null },
  bank_file_payment: { ...env, kind: "bank_file_payment", proposal_id: "P-0003", invoice_no: "INV-3", vendor: "Bergtex", amount: "99.00", currency: "EUR",
    creditor: { name: "Bergtex Textil GmbH", iban_last4: "3000", iban_sha256: "b".repeat(64), bic: "COBADEFFXXX", beneficiary_id: "ben_1" }, transfer_request_id: "00000000-0000-5000-8000-000000000002", attempt: "1",
    payee_check: { result: "match", checked_at: "2026-12-10T09:00:00Z", provider_ref: "vop-1" } },
  fx_conversion: { ...env, kind: "fx_conversion", proposal_id: "P-0004", buy_currency: "USD", buy_amount: "500.00", sell_currency: "EUR", sell_max: "470.00", indicative_sell: "460.00", indicative_rate: "1.0870", conversion_request_id: "r-1" },
  payment_batch: { ...env, kind: "payment_batch", proposal_id: "P-0005", count: "1", totals: { EUR: "120.00" }, lines: [] },
  refund_batch: { ...env, kind: "refund_batch", proposal_id: "P-0006", customer: "0xabc", total: "0.60", currency: "USDZ", refunds: [{ sale_id: "1", to: "0xabc", amount: "0.60" }] },
  mandate_replace: { ...env, kind: "mandate_replace", proposal_id: "P-0007", option: "A", total_budget: "10.00", currency: "USDZ", steps: [{ agent: "reader", payees: ["0xdef"] }] },
  token_financing: { ...env, kind: "token_financing", proposal_id: "P-0008", currency: "EUR", advance: "980.00", cost: "20.00", discount_bps: "200", financier: "Simulated financier" },
  task_card: { ...env, kind: "task_card", proposal_id: "P-0009", amount: "50.00", currency: "EUR", merchant_categories: ["5734"], label: "Buy a domain" },
  agent_onboard: { ...env, kind: "agent_onboard", proposal_id: "P-0010", agent_id: "ext-1", card: { currency: "EUR", per_tx: "10.00", monthly: "100.00" } },
  policy_change: { ...env, kind: "policy_change", proposal_id: "P-0011", changes: [{ key: "approval.four_eyes_eur", label: "x", from: "", to: "100" }], reason: "tighten" },
  payee_add: { ...env, kind: "payee_add", proposal_id: "P-0012", vendor: "Bergtex", iban: "DE89370400440532013000", bic: "COBADEFFXXX", account: "DE89…3000", bank: { method: "LOCAL", iban: "DE89370400440532013000" } },
  payee_change: { ...env, kind: "payee_change", proposal_id: "P-0013", vendor: "Bergtex", new_iban: "DE89370400440532013000", new_bic: "COBADEFFXXX" },
  dev_test: { ...env, kind: "dev_test", proposal_id: "P-0014", label: "DEV TEST", amount: "0.00" },
};
SAMPLES.payment_batch!.lines = [{ proposal_id: "P-0002", terms_sha256: "c".repeat(64), terms: SAMPLES.invoice_payment }];

describe("v3: every kind binds tenant, policy version, expiry, and (moving money) amount, currency and payee", () => {
  it("has a sample for every kind with a v3 binding, and no binding without a sample", () => {
    expect(Object.keys(SAMPLES).sort()).toEqual(Object.keys(TERMS_BINDINGS).sort());
  });

  for (const [kind, sample] of Object.entries(SAMPLES)) {
    it(`${kind}: canonicalises, and every bound field is present and refused when left out`, () => {
      expect(termsV3Problem(sample)).toBeNull();
      expect(() => canonicalTerms(sample as Terms)).not.toThrow();
      const b = boundOf(sample);
      expect(b.kind).toBe(kind);
      expect(b.tenant).toBe(TENANT);
      expect(b.policy_version).toBe(POLICY);
      expect(b.expires_at).toBe(EXPIRES);
      for (const k of ["tenant", "policy_version", "expires_at", "kind"]) {
        const { [k]: _gone, ...rest } = sample;
        expect(thrown(() => canonicalTerms(rest as Terms)), `${kind} without ${k}`).not.toBeNull();
      }
      const binding = TERMS_BINDINGS[kind]!;
      if (binding.money) {
        expect(b.amounts.length).toBeGreaterThan(0);
        for (const a of b.amounts) { expect(a.amount).toMatch(/^\d+\.\d{2}$/); expect(a.currency).toMatch(/^[A-Z]{3,4}$/); }
        expect(b.payee.length).toBeGreaterThan(0);
        for (const p of [binding.money.amount, binding.money.currency, ...binding.money.payee].filter((x): x is string => typeof x === "string" && !x.startsWith("@") && !x.includes("[]"))) {
          const without = structuredClone(sample) as Record<string, unknown>;
          const parts = p.split(".");
          let o = without;
          for (const q of parts.slice(0, -1)) o = o[q] as Record<string, unknown>;
          delete o[parts.at(-1)!];
          expect(termsV3Problem(without), `${kind} without ${p}`).not.toBeNull();
        }
        // Explicit, never absent: a fee, FX or attempt left out is refused (absent and null would read the same).
        for (const p of [...binding.money.fee, ...binding.money.fx, ...(binding.money.attempt ? ["attempt"] : [])]) {
          const { [p]: _gone, ...rest } = sample;
          expect(termsV3Problem(rest), `${kind} without ${p}`).not.toBeNull();
        }
      } else {
        expect(b.amounts).toEqual([]);
      }
    });
  }

  it("refuses a kind with no v3 binding, a malformed tenant or policy version, an amount that is a number or has the wrong exponent", () => {
    expect(termsV3Problem({ ...env, kind: "mystery", proposal_id: "P-1" })).toMatch(/no v3 binding/);
    expect(termsV3Problem({ ...SAMPLES.dev_test, tenant: "acme" })).toMatch(/tenant/);
    expect(termsV3Problem({ ...SAMPLES.dev_test, policy_version: "7" })).toMatch(/policy_version/);
    expect(termsV3Problem({ ...SAMPLES.invoice_payment, amount: "120.5" })).toMatch(/amount/);
    expect(termsV3Problem({ ...SAMPLES.invoice_payment, amount: "120.50", currency: "JPY" })).toMatch(/JPY/);
    expect(termsV3Problem({ ...SAMPLES.invoice_payment, currency: "KWD" })).toMatch(/KWD/);
    expect(termsV3Problem({ ...SAMPLES.invoice_payment, attempt: "01" })).toMatch(/attempt/);
    expect(thrown(() => canonicalTerms({ ...SAMPLES.invoice_payment, amount: 120 } as unknown as Terms))).not.toBeNull();
  });
});

describe("filing: new proposals carry this ledger's tenant and the policy in force", () => {
  it("files v3 terms with the envelope, and refuses another company's tenant or a policy that is not in force", () => {
    const db = openDb(":memory:");
    const e = termsEnvelopeV3(db);
    expect(e).toEqual({ schema: TERMS_SCHEMA_V3, tenant: ledgerTenant(db), policy_version: policyInForce(db) });
    const ok = createProposal(db, { terms: { ...SAMPLES.dev_test, ...e, proposal_id: "P-0001" } as unknown as Terms, createdBy: "system" }, NOW);
    expect(JSON.parse(ok.terms_json)).toMatchObject({ schema: TERMS_SCHEMA_V3, tenant: e.tenant, policy_version: e.policy_version });
    expect(() => createProposal(db, { terms: { ...SAMPLES.dev_test, ...e, tenant: TENANT, proposal_id: "P-0002" } as unknown as Terms, createdBy: "system" }, NOW)).toThrow(ProposalRefused);
    expect(() => createProposal(db, { terms: { ...SAMPLES.dev_test, ...e, policy_version: POLICY, proposal_id: "P-0003" } as unknown as Terms, createdBy: "system" }, NOW)).toThrow(/policy/);
  });
});

/** Written straight into the ledger as approved by the CLI (no passkey enrolled), as a replayed row would be. */
function approvedRow(db: DB, terms: Record<string, unknown>): string {
  policyVersion(db, NOW); // as createProposal records the policy it files under
  const hash = termsHash(terms as Terms);
  db.prepare("INSERT INTO proposals (proposal_id, kind, terms_json, terms_sha256, created_by, status, expires_at, created_at) VALUES (?, ?, ?, ?, 'system', 'APPROVED', ?, ?)")
    .run(terms.proposal_id, terms.kind, JSON.stringify(terms), hash, terms.expires_at, NOW.toISOString());
  db.prepare("INSERT INTO approvals (proposal_id, decision, approved_sha256, approver, method, typed_prefix, created_at) VALUES (?, 'APPROVED', ?, 'max', 'cli', ?, ?)").run(terms.proposal_id, hash, hash.slice(0, 8), NOW.toISOString());
  return hash;
}

describe("execution: the guard refuses another tenant and a changed policy", () => {
  it("runs v3 terms of this ledger under the policy they were filed under", () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    approvedRow(db, { ...SAMPLES.dev_test, ...termsEnvelopeV3(db) });
    expect(beginExecution(db, "P-0014", undefined, NOW)).toMatchObject({ kind: "dev_test" });
  });

  it("refuses terms signed in another company's ledger, and moves nothing to EXECUTING", () => {
    const a = permitTypedApprovals(openDb(":memory:"));
    const b = permitTypedApprovals(openDb(":memory:"));
    expect(ledgerTenant(a)).not.toBe(ledgerTenant(b));
    approvedRow(b, { ...SAMPLES.dev_test, ...termsEnvelopeV3(a), policy_version: policyInForce(b) });
    expect(thrown(() => beginExecution(b, "P-0014", undefined, NOW))).toMatch(/another company/);
    expect((b.prepare("SELECT status FROM proposals").get() as { status: string }).status).toBe("APPROVED");
  });

  it("refuses when the CFO policy in force differs from the one the terms were filed under", () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    approvedRow(db, { ...SAMPLES.dev_test, ...termsEnvelopeV3(db) });
    db.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('approval.four_eyes_eur', '100', ?)").run(NOW.toISOString());
    expect(thrown(() => beginExecution(db, "P-0014", undefined, NOW))).toMatch(/policy in force/);
  });

  it("names the rule tightened since filing, and runs after a change that only loosens", () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    db.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('approval.four_eyes_eur', '100.00', ?)").run(NOW.toISOString());
    approvedRow(db, { ...SAMPLES.dev_test, ...termsEnvelopeV3(db) });
    db.prepare("UPDATE settings SET value = '50.00' WHERE key = 'approval.four_eyes_eur'").run();
    expect(thrown(() => beginExecution(db, "P-0014", undefined, NOW))).toMatch(/approval\.four_eyes_eur changed since/);
    db.prepare("UPDATE settings SET value = '500.00' WHERE key = 'approval.four_eyes_eur'").run();
    expect(beginExecution(db, "P-0014", undefined, NOW)).toMatchObject({ kind: "dev_test" });
  });

  it("leaves rules enforced at execution against the policy in force to their own gates (the first passkey's post-quantum default)", () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    const t = { ...SAMPLES.dev_test, ...termsEnvelopeV3(db) };
    policyVersion(db, NOW);
    db.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('approval.pq_required', 'on', ?)").run(NOW.toISOString());
    expect(executionRefusal(db, t)).toBeNull();
    db.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('approval.second_key_eur', '500.00', ?)").run(NOW.toISOString());
    expect(executionRefusal(db, t)).toMatch(/approval\.second_key_eur changed since/);
  });

  it("still runs a policy change that only tightens after the policy moved (the emergency stop must work)", () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    approvedRow(db, { ...SAMPLES.policy_change, ...termsEnvelopeV3(db) });
    db.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('approval.second_key_eur', '500', ?)").run(NOW.toISOString());
    expect(executionRefusal(db, { ...SAMPLES.policy_change, ...termsEnvelopeV3(db), policy_version: POLICY })).toBeNull();
    expect(executionRefusal(db, { ...SAMPLES.dev_test, ...termsEnvelopeV3(db), policy_version: POLICY })).toMatch(/policy in force/);
  });
});

describe("execution: fee, FX and attempt must be what is about to be sent", () => {
  const bill = { invoice_no: "INV-1", vendor: "Bergtex" };
  function supplier(db: DB, over: Record<string, unknown> = {}): Record<string, unknown> {
    return { ...SAMPLES.supplier_payment, ...termsEnvelopeV3(db), transfer_request_id: payoutRequestId(db, bill), attempt: "1", ...over };
  }
  const quote = { quote_id: "q-1", client_rate: "1.0870", valid_to: "2026-12-10T11:00:00Z", buy_currency: "EUR", buy_amount: "1200.00", sell_currency: "USD", sell_amount: "1304.40", request_id: "c-1" };
  function recordQuote(db: DB, q = quote): void {
    db.prepare("INSERT INTO fx_quotes (quote_id, pair, buy_amount, sell_amount, client_rate, valid_from, valid_to) VALUES (?, ?, ?, ?, ?, ?, ?)").run(q.quote_id, `${q.sell_currency}/${q.buy_currency}`, q.buy_amount, q.sell_amount, q.client_rate, "2026-12-10T09:59:00Z", q.valid_to);
  }

  it("passes when the attempt, the quote and the fee are what will be sent", () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    recordQuote(db);
    const t = supplier(db, { conversion: quote });
    expect(contextDifferences(signedContext(t), sendingNow(db, t, {}))).toEqual([]);
    expect(executionRefusal(db, t, {})).toBeNull();
  });

  it("refuses a changed attempt: the signed attempt is not the one the request id sends", () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    expect(executionRefusal(db, supplier(db, { attempt: "2" }), {})).toMatch(/attempt/);
  });

  it("refuses a changed FX quote: the bank's recorded quote differs from the signed rate, or is missing", () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    recordQuote(db, { ...quote, client_rate: "1.0990", sell_amount: "1318.80" });
    expect(executionRefusal(db, supplier(db, { conversion: quote }), {})).toMatch(/FX/);
    const none = permitTypedApprovals(openDb(":memory:"));
    expect(executionRefusal(none, supplier(none, { conversion: quote }), {})).toMatch(/FX/);
  });

  it("refuses a changed fee: Purser's fee about to be sent differs from the signed one, or a signed fee would not be sent", () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    db.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('platform.fee_bps', '50', ?)").run(NOW.toISOString());
    const fee = { amount: "6.00", currency: "EUR", bps: "50", to_account: "acct_fee", request_id: "f-1" };
    const on = { AIRWALLEX_PLATFORM: "on", AIRWALLEX_PLATFORM_FEE: "on" };
    expect(executionRefusal(db, supplier(db, { platform_fee: fee }), on)).toBeNull();
    expect(executionRefusal(db, supplier(db, { platform_fee: { ...fee, amount: "7.00" } }), on)).toMatch(/fee/);
    expect(executionRefusal(db, supplier(db, { platform_fee: fee }), {})).toMatch(/fee/);
    expect(executionRefusal(db, supplier(db, { platform_fee: null }), on)).toMatch(/fee/);
  });

  it("the guard itself refuses a changed attempt before anything moves to EXECUTING", () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    approvedRow(db, supplier(db, { attempt: "2" }));
    expect(thrown(() => beginExecution(db, "P-0001", undefined, NOW))).toMatch(/attempt/);
    expect((db.prepare("SELECT status FROM proposals").get() as { status: string }).status).toBe("APPROVED");
  });
});

describe("older terms and receipts verify exactly as before; the challenge is unchanged", () => {
  it("the committed v2 vector (PAP-1) canonicalises and hashes as recorded", () => {
    const doc = JSON.parse(readFileSync(fileURLToPath(new URL("../docs/spec/pap-1-vectors.json", import.meta.url)), "utf8")) as { terms: { name: string; terms: Terms; canonical_terms: string; terms_sha256: string; challenge_sha256_hex: string }[] };
    const v2 = doc.terms.find((v) => v.name === "tier-b-supplier-v2-payee-check")!;
    expect(v2.terms.schema).toBe("kit11.approval-terms/v2");
    expect(canonicalTerms(v2.terms)).toBe(v2.canonical_terms);
    expect(termsHash(v2.terms)).toBe(v2.terms_sha256);
    expect(createHash("sha256").update(Buffer.concat([Buffer.from("purser/approve/v1"), Buffer.from(v2.terms_sha256, "hex")])).digest("hex")).toBe(v2.challenge_sha256_hex);
  });

  it("the committed v1 receipt still verifies", () => {
    const receipt = JSON.parse(readFileSync(fileURLToPath(new URL("../docs/runs/2026-11-07-awx-1/receipt-P-0002.json", import.meta.url)), "utf8"));
    expect(verifyReceipt(receipt).ok).toBe(true);
  });

  it("v3 terms are signed with the same challenge: SHA-256(\"purser/approve/v1\" || terms_sha256)", async () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    const sha = termsHash({ ...SAMPLES.dev_test, ...termsEnvelopeV3(db) } as unknown as Terms);
    const want = createHash("sha256").update(Buffer.concat([Buffer.from("purser/approve/v1"), Buffer.from(sha, "hex")])).digest("base64url");
    expect(await approvalChallengeOf(sha)).toBe(want);
  });
});

describe("the approval screen shows what v3 binds", () => {
  it("names the company, the policy version, the attempt, the fee and the FX quote", () => {
    const t = { ...SAMPLES.invoice_payment, attempt: "2", conversion: { quote_id: "q-1", client_rate: "1.0870", buy_currency: "EUR", buy_amount: "120.00", sell_currency: "USD", sell_amount: "130.44", valid_to: "2026-12-10T11:00:00Z", request_id: "c-1" } };
    const rows = describeTerms(t, {}).rows.map(([k, v]) => `${k}: ${v}`).join("\n");
    expect(rows).toContain(TENANT.slice(0, 8));
    expect(rows).toContain(POLICY.slice(0, 8));
    expect(rows).toMatch(/Attempt: 2/);
    expect(describeTerms(SAMPLES.dev_test!, {}).rows.map(([k]) => k)).toContain("Company");
  });
});
