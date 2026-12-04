// AP2 mandate chains exported and checked offline (src/ap2/store.ts, src/proof/bundleNode.ts, src/cli/ap2.ts): in the
// proof bundle of a payment, and by npm run ap2 -- verify. Refusals first: one cent changed in the bundle's payment
// mandate; another company named with --tenant; an issuer key that is not the pinned one; a passkey that is not the
// pinned one. Then the valid chain, and labelled NOT FULLY CHECKED where nothing is pinned. Keys are made here.
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { attestAgent, exportMandateChain, fileMandateChain, newIssuerKey } from "../src/ap2/ledger.js";
import type { MandateChain } from "../src/ap2/mandates.js";
import { ROLE_CEILING } from "../src/ap2/roles.js";
import { signAp2 } from "../src/ap2/sign.js";
import { openDb, type DB } from "../src/db/open.js";
import { proofBundle } from "../src/engine/proofBundle.js";
import { TERMS_SCHEMA, type Terms } from "../src/lib/terms.js";
import type { PasskeyRow } from "../src/passkey/ledger.js";
import { identityTenant } from "../src/policy/agentIdentity.js";
import { createProposal, nextProposalId } from "../src/policy/approvals.js";
import { verifyProofBundleNode } from "../src/proof/bundleNode.js";
import type { ProofBundle } from "../src/proof/bundle.js";
import { approveSigned } from "./support/signedApproval.js";

const T0 = new Date("2026-12-04T09:00:00Z");
const at = (min: number) => new Date(T0.getTime() + min * 60_000);

function paid(): { db: DB; tenant: string; id: string; issuerText: string; chain: MandateChain } {
  const db = openDb(":memory:");
  const tenant = identityTenant(db, T0);
  const { keyText: issuerText } = newIssuerKey(db, "owner", T0);
  const { agentKeyText } = attestAgent(db, { agent: "payer", issuerKeyText: issuerText, by: "owner", now: T0 });
  const id = nextProposalId(db);
  const terms = { schema: TERMS_SCHEMA, kind: "invoice_payment", proposal_id: id, expires_at: at(120).toISOString().replace(/\.\d{3}Z$/, "Z"), amount: "1850.00", currency: "EUR", vendor: "Bergtex Textil GmbH", invoice_no: "BTX-9", iban_last4: "3000", bic: "COBADEFFXXX" } as Terms;
  createProposal(db, { terms, createdBy: "treasury" }, T0);
  fileMandateChain(db, { proposalId: id, agent: "payer", agentKeyText, issuerKeyText: issuerText, model: ROLE_CEILING.payer.model, now: at(1) });
  approveSigned(db, id, at(2));
  return { db, tenant, id, issuerText, chain: exportMandateChain(db, id)! };
}
function bundleOf(db: DB, id: string): ProofBundle {
  const p = db.prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(id) as { terms_json: string };
  const a = db.prepare("SELECT assertion_json FROM passkey_assertions WHERE proposal_id = ?").get(id) as { assertion_json: string };
  const pk = db.prepare("SELECT * FROM passkeys WHERE status = 'ACTIVE'").get() as PasskeyRow;
  const terms = JSON.parse(p.terms_json) as Record<string, unknown>;
  return proofBundle(db, { proposalId: id, stored: terms, sent: terms, credential: JSON.parse(a.assertion_json), passkey: pk, decision: { outcome: "paid", signature: { verified: true, reason: "ok" }, executor: { accepted: true, said: null }, signed_sha256: "", sent_sha256: "", changed: [], transfers_before: 0, transfers_after: 1 }, now: at(3) })!;
}
const dir = mkdtempSync(join(tmpdir(), "purser-ap2-"));
let n = 0;
function cli(json: unknown, ...flags: string[]): { code: number; out: string } {
  const f = join(dir, `chain-${++n}.json`);
  writeFileSync(f, JSON.stringify(json));
  try { return { code: 0, out: execFileSync(process.execPath, ["--import", "tsx", "src/cli/ap2.ts", "verify", f, ...flags], { encoding: "utf8" }) }; } catch (e) { const x = e as { status: number; stdout: string }; return { code: x.status, out: x.stdout }; }
}
const oneCentMore = (ch: MandateChain, issuerText: string): MandateChain => {
  const body = { ...ch.payment.body, payment_amount: { ...ch.payment.body.payment_amount, amount: ch.payment.body.payment_amount.amount + 1 } };
  return { ...ch, payment: { ...ch.payment, body, ...signAp2(issuerText, "mandate", body) } };
};

describe("in the proof bundle", () => {
  it("refused: one cent changed in the bundle's payment mandate fails the bundle; the chain as filed passes with its issuer pinned", async () => {
    const { db, id, issuerText, chain } = paid();
    const bundle = bundleOf(db, id);
    expect(bundle.ap2).toMatchObject({ format: "purser.ap2-chain/v1", proposal_id: id });
    const ok = await verifyProofBundleNode(bundle, { ap2Issuers: [chain.issuer.key_id] });
    expect(ok.checks.filter((c) => c.check.startsWith("ap2")).every((c) => c.ok)).toBe(true);
    expect(ok.checks.find((c) => c.check === "ap2 cfo")).toMatchObject({ ok: true });
    const bad = await verifyProofBundleNode({ ...bundle, ap2: oneCentMore(chain, issuerText) }, { ap2Issuers: [chain.issuer.key_id] });
    expect(bad.ok).toBe(false);
    expect(bad.checks.find((c) => c.check === "ap2 payment")).toMatchObject({ ok: false });
    // Without the issuer pinned, the chain is not fully checked: never a pass.
    const unpinned = await verifyProofBundleNode(bundle);
    expect(unpinned.complete).toBe(false);
    expect(unpinned.checks.find((c) => c.check === "ap2 issuer")).toMatchObject({ unchecked: true });
  });

  it("a bundle of a payment without a chain carries none, and is checked as before", async () => {
    const db = openDb(":memory:");
    identityTenant(db, T0);
    const id = nextProposalId(db);
    const terms = { schema: TERMS_SCHEMA, kind: "invoice_payment", proposal_id: id, expires_at: at(120).toISOString().replace(/\.\d{3}Z$/, "Z"), amount: "10.00", currency: "EUR", vendor: "Acme", invoice_no: "A-1", iban_last4: "3000", bic: "COBADEFFXXX" } as Terms;
    createProposal(db, { terms, createdBy: "treasury" }, T0);
    approveSigned(db, id, at(2));
    const bundle = bundleOf(db, id);
    expect(bundle.ap2).toBeUndefined();
    expect((await verifyProofBundleNode(bundle)).checks.some((c) => c.check.startsWith("ap2"))).toBe(false);
  });
});

describe("npm run ap2 -- verify", () => {
  it("refused: one cent changed, another company, an issuer or a passkey that is not the pinned one; exit 1", () => {
    const { tenant, issuerText, chain } = paid();
    const pin = ["--trust-issuer", chain.issuer.key_id, "--trust-passkey", String((chain.user_authorizations[0] as { credential_id: string }).credential_id), "--at", at(3).toISOString()];
    const cent = cli(oneCentMore(chain, issuerText), "--tenant", tenant, ...pin);
    expect(cent.code).toBe(1);
    expect(cent.out).toContain("REFUSED");
    expect(cent.out).toContain("payment_mismatch");
    expect(cli(chain, "--tenant", "ten_another_company", ...pin).out).toContain("ap2_wrong_tenant");
    expect(cli(chain, "--tenant", tenant, ...pin.slice(2), "--trust-issuer", `aik2_${"0".repeat(32)}`).out).toContain("ap2_untrusted_issuer");
    expect(cli(chain, "--tenant", tenant, "--trust-issuer", chain.issuer.key_id, "--trust-passkey", "not-the-cfo", "--at", at(3).toISOString()).out).toContain("user_authorization_untrusted");
  });

  it("valid with everything pinned (exit 0); NOT FULLY CHECKED with nothing pinned (exit 1); a proof bundle's chain too", () => {
    const { db, id, tenant, chain } = paid();
    const pin = ["--tenant", tenant, "--trust-issuer", chain.issuer.key_id, "--trust-passkey", String((chain.user_authorizations[0] as { credential_id: string }).credential_id), "--at", at(3).toISOString()];
    const ok = cli(chain, ...pin);
    expect(ok).toMatchObject({ code: 0 });
    expect(ok.out).toContain("VALID");
    const loose = cli(chain, "--at", at(3).toISOString());
    expect(loose.code).toBe(1);
    expect(loose.out).toContain("NOT FULLY CHECKED");
    expect(cli(bundleOf(db, id), ...pin.filter((a, i) => a !== "--at" && pin[i - 1] !== "--at"))).toMatchObject({ code: 0 });
  });
});
