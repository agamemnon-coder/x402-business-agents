// The published receipt of the approval of 7 November 2026 (docs/runs/2026-11-07-awx-1/receipt-P-0002.json, published by
// the owner's decision), held to that run's record: it verifies, its canonical terms hash to the hash the record holds
// and Airwallex's transfer carries, its note says what it is, and it carries no private key. (Until 21 Dec 2026 these
// tests stood in test/hero-demo.test.ts, beside a hero that read the file; that hero is gone, the record stays.)
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { canonicalTerms, verifyReceipt, type TryReceipt } from "../src/try/receipt.js";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const FILE = "docs/runs/2026-11-07-awx-1/receipt-P-0002.json";
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const RAW = read(FILE), RECEIPT = JSON.parse(RAW) as TryReceipt & { verify?: string };
const rec = JSON.parse(read("docs/demo/airwallex-run.json")) as {
  invoices: { invoice_no: string; amount: string; transfer_request_id: string; approval_sha256: string; proposal_id: string }[];
  proposals: { proposal_id: string; decided_by: string }[];
};
const inv = rec.invoices.find((i) => i.proposal_id === "P-0002")!;

describe("the published receipt of the approval of 7 November", () => {
  it("verifies, and is the recorded approval: its hash is the record's, which Airwallex's transfer carries", () => {
    expect(RECEIPT.verify).toBe(`npm run verify-receipt -- ${FILE}`);
    const v = verifyReceipt(RECEIPT);
    expect(v.checks.filter((c) => !c.ok)).toEqual([]);
    expect(v.ok).toBe(true);
    expect([RECEIPT.terms.invoice_no, RECEIPT.terms.amount, RECEIPT.terms.currency]).toEqual([inv.invoice_no, inv.amount, "EUR"]);
    expect(sha(canonicalTerms(RECEIPT.terms))).toBe(RECEIPT.terms_sha256);
    expect(RECEIPT.terms_sha256).toBe(inv.approval_sha256);
    expect(RECEIPT.terms_sha256).toBe("b0f075d94da077084d7fc6745f99e2c2253548d967e9c0413bffa9748dbbf7bb");
    expect(RECEIPT.terms.transfer_request_id).toBe(inv.transfer_request_id);
    // The challenge the passkey signed is that hash, as WebAuthn defines it (base64url inside the client data).
    const client = JSON.parse(Buffer.from(RECEIPT.assertion.clientDataJSON, "base64url").toString("utf8")) as Record<string, unknown>;
    expect(client).toMatchObject({ type: "webauthn.get", challenge: Buffer.from(RECEIPT.terms_sha256, "hex").toString("base64url"), origin: RECEIPT.origin });
    // Made by the passkey the record names for that approval.
    expect(RECEIPT.credential_id.startsWith(/passkey (\S+)\)/.exec(rec.proposals.find((p) => p.proposal_id === inv.proposal_id)!.decided_by)![1]!)).toBe(true);
  });

  it("fails with one cent more, and with another account", () => {
    for (const change of [{ amount: "240.01" }, { iban_last4: "0000" }]) expect(verifyReceipt({ ...RECEIPT, terms: { ...RECEIPT.terms, ...change } }).ok).toBe(false);
  });

  it("has the terms exactly as signed, with the invoice file it paid hashed as its evidence", () => {
    const t = RECEIPT.terms as Record<string, unknown>;
    expect([t.schema, t.kind, t.amount, t.currency, t.method, t.conversion]).toEqual(["kit11.approval-terms/v1", "invoice_payment", "240.00", "EUR", "SWIFT", null]);
    for (const k of ["balances_before", "floors", "after"]) for (const v of Object.values(t[k] as Record<string, unknown>)) expect(typeof v).toBe("string");
    expect(t.iban_last4).toMatch(/^\d{4}$/);
    expect((t.evidence as unknown[])[0]).toEqual({ type: "invoice", ref: inv.invoice_no, sha256: sha(read("fixtures/stockline-licence-SLL-2026-11.txt")) });
  });

  it("says what it is in its note: the run, the sandbox with test money, Face ID as stated, no attestation", () => {
    for (const label of ["Airwallex-only run", "live, Airwallex sandbox, test money", "7 November 2026", `EUR ${inv.amount}`, inv.invoice_no, "Face ID, as stated by the owner", "the server checks no attestation", "The terms are exactly as signed."]) expect({ label, found: (RECEIPT as { note?: string }).note!.includes(label) }).toEqual({ label, found: true });
  });

  it("carries public data only: no private key", () => {
    expect(Object.keys(RECEIPT.public_key)).toEqual(["kty", "crv", "x", "y"]);
    expect(RAW).not.toMatch(/PRIVATE KEY|"d"\s*:|private/i);
  });
});
