// AI provenance (src/provenance/; docs/security/ai-provenance.md): every AI step that shapes a payment (the Reader's
// reading, the Checker's decision, the Payer's proposal) is a record signed by that agent's hybrid identity key, chained
// and in the audit chain, and a payment's provenance is verified in full. Refusals: a model other than the pinned one,
// an input hash that is not the stored document's, a missing record for an AI step, a record signed by another agent or
// another company; and a changed or stripped signature, a broken chain, a record not in the audit chain. No network.
import { describe, expect, it } from "vitest";
import type { Json } from "@metalntwx/metal-pay/mandates";
import { audit } from "../src/audit/log.js";
import { useDocStore } from "../src/ap/docStore.js";
import { recordProposed, type PayerOutcome } from "../src/ap/payerAgent.js";
import { openDb, type DB } from "../src/db/open.js";
import { hybridLegs, issueIdentityKey, parseHybridKey } from "../src/policy/agentIdentity.js";
import { recordAiStep } from "../src/provenance/ai.js";
import { aiProvenanceHook } from "../src/provenance/aiHook.js";
import { aiProvenancePins, TEMPLATE_ID, TEMPLATE_TEXT } from "../src/provenance/aiPins.js";
import { agentPublicKeys, aiProvenanceBundle, allRecords, envelopeOf, ledgerTenant, recordSha256, recordsForDocument, sha256Hex, type AiProvenanceRecord } from "../src/provenance/aiRecords.js";
import { verifyAiProvenance, verifyBundleAiProvenance, verifyPaymentAiProvenance } from "../src/provenance/aiVerify.js";

const T0 = new Date("2026-12-04T09:00:00Z");
const DOC = new TextEncoder().encode("Rechnung BTX-2291\nBergtex Textil GmbH\nSumme EUR 1.200,00\nIBAN DE89 3704 0044 0532 0130 00\n");
const DOC_SHA = sha256Hex(DOC);
const pins = aiProvenancePins();

interface World { db: DB; files: Map<string, Buffer>; invoiceId: string; proposalId: string }

function world(o: { steps?: ("reader" | "checker" | "payer")[] } = {}): World {
  const db = openDb(":memory:");
  const files = new Map<string, Buffer>();
  useDocStore(db, { put: (sha, b) => { files.set(sha, Buffer.from(b)); return sha; }, get: (p) => files.get(p)! });
  files.set(DOC_SHA, Buffer.from(DOC));
  db.prepare("INSERT INTO ap_documents (sha256, filename, mime, bytes, path, source, text_chars, received_at) VALUES (?, 'btx-2291.pdf', 'application/pdf', ?, ?, 'upload', ?, ?)").run(DOC_SHA, DOC.length, DOC_SHA, DOC.length, T0.toISOString());
  const invoiceId = "AP-0001", proposalId = "P-0001";
  db.prepare(`INSERT INTO ap_invoices (id, doc_sha256, doc_kind, classified_by, vendor, invoice_no, issue_date, due_date, currency, subtotal, tax, total, iban_last4, bic, reading_json, read_by, gl_account, gl_rule, cost_centre, status, findings_json, proposal_id, received_at, updated_at)
    VALUES (?, ?, 'invoice', 'claude', 'Bergtex Textil GmbH', 'BTX-2291', '2026-11-30', '2026-12-30', 'EUR', '1008.40', '191.60', '1200.00', '3000', 'COBADEFFXXX', '{}', ?, '6000', 'rule', 'CC1', 'waiting_cfo', '[]', ?, ?, ?)`)
    .run(invoiceId, DOC_SHA, `claude:${pins.reader!.model}`, proposalId, T0.toISOString(), T0.toISOString());
  for (const step of o.steps ?? ["reader", "checker", "payer"]) recordStep(db, step, invoiceId);
  return { db, files, invoiceId, proposalId };
}

/** One AI step as the agents record it: the pinned model and template, and the decision row the ledger keeps. */
function recordStep(db: DB, step: "reader" | "checker" | "payer", invoiceId: string, over: { model?: string; agent?: string } = {}): AiProvenanceRecord | null {
  const r = recordAiStep(db, {
    step, agent: over.agent ?? pins[step]!.agent, ...(step === "reader" ? { docSha256: DOC_SHA } : { invoiceId }), model: over.model ?? pins[step]!.model,
    template: { id: TEMPLATE_ID[step], text: TEMPLATE_TEXT[step]() }, promptSha256: sha256Hex(`${step} prompt`), output: { step, said: "pay" }, runId: `run-${step}`,
  }, T0);
  if (step === "checker") audit(db, "checker", "ap.checker_decided", invoiceId, { source: "claude", action: "pay" }, T0);
  if (step === "payer") audit(db, "payer", "ap.payer_proposed", invoiceId, { source: "claude", rail: "sepa" }, T0);
  return r;
}

const codes = (v: { checks: { ok: boolean; code: string | null }[] }) => v.checks.filter((c) => !c.ok).map((c) => c.code);

describe("recording: each AI step signed by its agent's hybrid key, chained, in the audit chain", () => {
  it("the ledger opener registers the recorder; a payment's three steps verify in full", () => {
    expect(aiProvenanceHook.record).not.toBeNull();
    const w = world();
    const records = allRecords(w.db);
    expect(records.map((r) => [r.step, r.agent, r.seq])).toEqual([["reader", "reader", 1], ["checker", "checker", 2], ["payer", "payer", 3]]);
    expect(records[0]!.prev_sha256).toBe("0".repeat(64));
    expect(records[1]!.prev_sha256).toBe(recordSha256(records[0]!));
    expect(records[2]!.prev_sha256).toBe(recordSha256(records[1]!));
    expect(records.every((r) => r.suite === "purser.agent-id/ed25519+ml-dsa-65/v1" && r.input_sha256 === DOC_SHA && r.tenant === ledgerTenant(w.db))).toBe(true);
    const v = verifyPaymentAiProvenance(w.db, w.proposalId);
    expect(codes(v)).toEqual([]);
    expect(v).toMatchObject({ ok: true, complete: true });
    const audited = w.db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'ai.provenance'").get() as { n: number };
    expect(audited.n).toBe(3);
  });

  it("the Payer's decision row records its step through the hook (recordProposed), only when Claude proposed", () => {
    const w = world({ steps: ["reader", "checker"] });
    const out = {
      source: "claude", proposal: { rail: "sepa", pay_on: "2026-12-04", pay_currency: "EUR", reason: "due soon" },
      enforced: { outcome: "file_for_cfo", overridden_by: null, why: "ok", terms: null }, overridden: false, next: "file_for_cfo",
      run: { model: pins.payer!.model }, task: "ap.pay.AP-0001", provenance: { run_id: "run-payer", request_ids: [], origin: null }, promptSha256: sha256Hex("payer prompt"),
    } as unknown as PayerOutcome;
    recordProposed(w.db, { invoiceId: w.invoiceId, invoiceNo: "BTX-2291" }, out, T0);
    recordProposed(w.db, { invoiceId: w.invoiceId, invoiceNo: "BTX-2291" }, { ...out, source: "fallback" }, T0);
    expect(recordsForDocument(w.db, DOC_SHA).map((r) => r.step)).toEqual(["reader", "checker", "payer"]);
    expect(verifyPaymentAiProvenance(w.db, w.proposalId)).toMatchObject({ ok: true, complete: true });
  });

  it("goes into the proof bundle, and verifies from it; what the file cannot hold is NOT CHECKED, never a pass", () => {
    const w = world();
    const b = aiProvenanceBundle(w.db, w.proposalId, ledgerTenant(w.db))!;
    expect(b.expected.map((e) => e.step)).toEqual(["reader", "checker", "payer"]);
    expect(b.keys).toHaveLength(3);
    const v = verifyBundleAiProvenance(JSON.parse(JSON.stringify(b)) as typeof b, { document: DOC });
    expect(v.ok).toBe(true);
    expect(v.complete).toBe(false);
    expect(v.checks.filter((c) => c.unchecked).map((c) => c.step)).toEqual(["chain", "audit"]);
    expect(codes(verifyBundleAiProvenance(b, { document: new TextEncoder().encode("another invoice") }))).toEqual(["input_hash_mismatch", "input_hash_mismatch", "input_hash_mismatch"]);
  });
});

describe("refusals", () => {
  it("a record whose model differs from the pinned config", () => {
    const w = world({ steps: ["reader", "payer"] });
    recordStep(w.db, "checker", w.invoiceId, { model: "claude-opus-5-5" });
    expect(pins.checker!.model).not.toBe("claude-opus-5-5");
    const v = verifyPaymentAiProvenance(w.db, w.proposalId);
    expect(v.ok).toBe(false);
    expect(v.checks.find((c) => c.step === "checker")).toMatchObject({ ok: false, code: "model_mismatch" });
  });

  it("a record whose input hash does not match the stored document (the document changed after it was read)", () => {
    const w = world();
    w.files.set(DOC_SHA, Buffer.from("Rechnung BTX-2291\nSumme EUR 12.000,00\nIBAN GB33 BUKB 2020 1555 5555 55\n"));
    expect(codes(verifyPaymentAiProvenance(w.db, w.proposalId))).toEqual(["input_hash_mismatch", "input_hash_mismatch", "input_hash_mismatch"]);
  });

  it("a missing record for an agent step: the ledger shows Claude's decision, and no record of it", () => {
    const w = world({ steps: ["reader", "checker"] });
    audit(w.db, "payer", "ap.payer_proposed", w.invoiceId, { source: "claude", rail: "sepa" }, T0);
    const v = verifyPaymentAiProvenance(w.db, w.proposalId);
    expect(codes(v)).toEqual(["missing_record"]);
    expect(v.checks.find((c) => !c.ok)).toMatchObject({ step: "payer", detail: expect.stringContaining("no provenance record") });
    // Code's fallback is no AI step: nothing is missing for it.
    const fallback = world({ steps: ["reader", "checker"] });
    audit(fallback.db, "payer", "ap.payer_proposed", fallback.invoiceId, { source: "fallback" }, T0);
    expect(verifyPaymentAiProvenance(fallback.db, fallback.proposalId).ok).toBe(true);
  });

  it("a record signed by another agent: the Payer's key over a Checker record, or the Checker step named as the Payer's", () => {
    const w = world({ steps: ["reader", "payer"] });
    const genuine = recordStep(w.db, "checker", w.invoiceId)!;
    const payerKey = parseHybridKey(issueIdentityKey(w.db, "payer", T0)!.private_pem);
    // The Checker's record re-signed with the Payer's key, naming the Payer's key.
    const forged = { ...envelopeOf(genuine), key_id: payerKey.key_id };
    const byPayer: AiProvenanceRecord = { ...forged, ...hybridLegs(payerKey, "provenance", forged) };
    const base = { tenant: ledgerTenant(w.db)!, pins, expected: [{ step: "checker" }], keys: agentPublicKeys(w.db), documentSha256: DOC_SHA, invoiceDocSha256: DOC_SHA, chain: null, audited: null };
    expect(codes(verifyAiProvenance({ ...base, records: [byPayer] }))).toEqual(["wrong_agent"]);
    // A Checker step that says the Payer ran it, signed with the Payer's key: the step is not the Payer's.
    const asPayer = { ...envelopeOf(genuine), agent: "payer", key_id: payerKey.key_id };
    expect(codes(verifyAiProvenance({ ...base, records: [{ ...asPayer, ...hybridLegs(payerKey, "provenance", asPayer) }] }))).toEqual(["wrong_agent"]);
    // Relabelled without re-signing: the signature no longer covers it.
    expect(codes(verifyAiProvenance({ ...base, records: [{ ...genuine, agent: "payer" }] }))).toEqual(["wrong_agent"]);
    expect(codes(verifyAiProvenance({ ...base, records: [genuine] }))).toEqual([]);
  });

  it("a record signed by another company's agent key, or naming another company", () => {
    const ours = world({ steps: ["reader", "payer"] });
    const theirs = world({ steps: ["checker"] });
    expect(ledgerTenant(theirs.db)).not.toBe(ledgerTenant(ours.db));
    const foreign = allRecords(theirs.db)[0]!;
    const base = { tenant: ledgerTenant(ours.db)!, pins, expected: [{ step: "checker" }], documentSha256: DOC_SHA, invoiceDocSha256: DOC_SHA, chain: null, audited: null };
    // Their key, offered beside ours: a key of another company.
    expect(codes(verifyAiProvenance({ ...base, records: [foreign], keys: [...agentPublicKeys(ours.db), ...agentPublicKeys(theirs.db)] }))).toEqual(["wrong_tenant"]);
    // Their key is not one our ledger knows.
    expect(codes(verifyAiProvenance({ ...base, records: [foreign], keys: agentPublicKeys(ours.db) }))).toEqual(["unknown_key"]);
    // In our ledger, the payment's Checker step is then simply unrecorded.
    audit(ours.db, "checker", "ap.checker_decided", ours.invoiceId, { source: "claude" }, T0);
    expect(codes(verifyPaymentAiProvenance(ours.db, ours.proposalId))).toEqual(["missing_record"]);
  });

  it("a changed output, a stripped or swapped ML-DSA leg, a template not this code's, a revoked key", () => {
    const w = world();
    const [reader, checker] = allRecords(w.db);
    const base = { tenant: ledgerTenant(w.db)!, pins, expected: [], keys: agentPublicKeys(w.db), documentSha256: DOC_SHA, invoiceDocSha256: DOC_SHA, chain: null, audited: null };
    expect(codes(verifyAiProvenance({ ...base, records: [{ ...checker!, output_sha256: sha256Hex("hold") }] }))).toEqual(["bad_signature"]);
    expect(codes(verifyAiProvenance({ ...base, records: [{ ...checker!, pq_sig: reader!.pq_sig }] }))).toEqual(["bad_signature"]);
    expect(codes(verifyAiProvenance({ ...base, records: [{ ...checker!, pq_sig: undefined } as unknown as AiProvenanceRecord] }))).toEqual(["malformed"]);
    expect(codes(verifyAiProvenance({ ...base, records: [checker!], pins: { ...pins, checker: { ...pins.checker!, template: { id: "ap.checker/v1", sha256: sha256Hex("a newer prompt") } } } }))).toEqual(["template_mismatch"]);
    w.db.prepare("INSERT INTO principal_identity_revoked (key_id, principal_id, reason, revoked_by, revoked_at) VALUES (?, 'checker', 'leaked', 'owner', ?)").run(checker!.key_id, T0.toISOString());
    expect(codes(verifyPaymentAiProvenance(w.db, w.proposalId))).toEqual(["key_revoked"]);
  });

  it("a record outside the company's chain, a chain out of order, a record not in the audit chain", () => {
    const w = world();
    const chain = allRecords(w.db);
    const base = { tenant: ledgerTenant(w.db)!, pins, expected: [], keys: agentPublicKeys(w.db), documentSha256: DOC_SHA, invoiceDocSha256: DOC_SHA, audited: null };
    expect(codes(verifyAiProvenance({ ...base, records: chain, chain: [chain[0]!, chain[2]!] }))).toEqual(["chain_broken", "chain_broken"]);
    expect(codes(verifyAiProvenance({ ...base, records: [chain[0]!], chain: [chain[1]!, chain[0]!] }))).toEqual(["chain_broken", "chain_broken"]);
    expect(codes(verifyAiProvenance({ ...base, records: chain, chain, audited: new Set<string>() }))).toEqual(["not_in_audit", "not_in_audit", "not_in_audit"]);
  });

  it("a step that cannot be signed is not recorded, and says so; a payment that paid no inbox invoice has nothing to check", () => {
    const w = world({ steps: [] });
    expect(recordAiStep(w.db, { step: "checker", agent: "checker", invoiceId: "AP-none", model: pins.checker!.model, template: { id: "ap.checker/v1", text: "x" }, promptSha256: null, output: {} as Json }, T0)).toBeNull();
    expect((w.db.prepare("SELECT payload_json FROM audit_log WHERE event = 'ai.provenance_unsigned'").get() as { payload_json: string }).payload_json).toContain("no stored document");
    expect(verifyPaymentAiProvenance(w.db, "P-9999")).toMatchObject({ ok: false, checks: [{ code: "no_invoice" }] });
  });
});
