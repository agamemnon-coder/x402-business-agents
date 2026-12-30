// Verifying a payment's AI provenance (docs/security/ai-provenance.md): every AI step that shaped the payment has a
// record, signed by the agent the step belongs to (both halves of its hybrid key, under purser.ai-provenance/v1), of
// this company, naming the pinned model and template, with the input hash of the document as stored, in the company's
// chain and in the audit chain. Provenance proves what ran; it does not make the output trustworthy: code's checks still
// decide (invariant 6), and this verifier changes no decision.
//
// Refusal codes, each tested (test/ai-provenance.test.ts):
//   missing_record        an AI step the ledger shows (a Claude reading, decision or proposal) has no record
//   model_mismatch        the record's model is not the one the pinned config gives the step
//   template_mismatch     the template's hash is not this code's
//   input_hash_mismatch   the input hash is not SHA-256 of the stored document (or not this payment's document)
//   wrong_agent           signed by a key of another agent, or naming another agent than the step's
//   wrong_tenant          signed by a key of another company, or naming another company
//   unknown_key, key_revoked, bad_signature, pq_unavailable, malformed, chain_broken, not_in_audit

import { createPublicKey, verify } from "node:crypto";
import { hybridKeyId, hybridMessage, isHybridSuite, PQ_LEVELS, pqVerifyLeg, SUITES, type HybridSuite } from "../crypto/agentIdentitySuite.js";
import type { DB } from "../db/open.js";
import { readDoc } from "../ap/docStore.js";
import { aiProvenancePins, type StepPin } from "./aiPins.js";
import {
  agentPublicKeys, AI_GENESIS, allRecords, auditedRecordHashes, envelopeOf, expectedSteps, invoiceOfProposal, ledgerTenant, recordSha256, recordsForDocument, RecordSchema, sha256Hex,
  type AgentPublicKey, type AiProvenanceBundle, type AiProvenanceRecord,
} from "./aiRecords.js";

export type AiProvenanceCode =
  | "missing_record" | "model_mismatch" | "template_mismatch" | "input_hash_mismatch" | "wrong_agent" | "wrong_tenant" | "unknown_key" | "key_revoked"
  | "bad_signature" | "pq_unavailable" | "malformed" | "chain_broken" | "not_in_audit" | "no_invoice";

export interface ProvenanceCheck { step: string; ok: boolean; code: AiProvenanceCode | null; detail: string; unchecked?: boolean }
export interface ProvenanceVerdict { ok: boolean; complete: boolean; checks: ProvenanceCheck[] }

export interface ProvenanceInput {
  /** The company whose payment this is (its ledger's agent-key tenant). */
  tenant: string;
  pins: Record<string, StepPin>;
  /** The AI steps the ledger shows for the payment. */
  expected: { step: string }[];
  records: unknown[];
  keys: AgentPublicKey[];
  /** SHA-256 of the payment's document, computed now from the stored bytes; null: not available here (not checked). */
  documentSha256: string | null;
  /** The document the payment's invoice names (its row's hash), which every record's input must be. */
  invoiceDocSha256: string;
  /** The company's whole chain (the ledger), to check each record's place in it; null: not available (not checked). */
  chain: AiProvenanceRecord[] | null;
  /** The record hashes the audit chain carries; null: not available (not checked). */
  audited: Set<string> | null;
}

/** One record's own checks: shape, key, agent, company, both signatures, model, template, input. Null when it passes. */
function recordProblem(raw: unknown, i: ProvenanceInput): { code: AiProvenanceCode; detail: string } | null {
  const p = RecordSchema.safeParse(raw);
  if (!p.success) return { code: "malformed", detail: `not a provenance record (${p.error.issues[0]?.path.join(".") ?? ""}: ${p.error.issues[0]?.message ?? "shape"})` };
  const r = p.data;
  const pin = i.pins[r.step];
  if (!pin) return { code: "malformed", detail: `step ${r.step} is not an AI step Purser pins` };
  const key = i.keys.find((k) => k.key_id === r.key_id);
  if (!key) return { code: "unknown_key", detail: `key ${r.key_id} is not a key the ledger knows` };
  if (key.agent !== r.agent) return { code: "wrong_agent", detail: `signed with ${key.agent}'s key, but names ${r.agent}` };
  if (r.agent !== pin.agent) return { code: "wrong_agent", detail: `the ${r.step} step is the ${pin.agent} agent's, not ${r.agent}'s` };
  if (key.tenant !== r.tenant || r.tenant !== i.tenant) return { code: "wrong_tenant", detail: `a key or record of company ${key.tenant !== i.tenant ? key.tenant : r.tenant}, not ${i.tenant}` };
  if (key.revoked) return { code: "key_revoked", detail: `key ${r.key_id} was revoked` };
  if (!isHybridSuite(key.suite) || key.suite !== r.suite) return { code: "bad_signature", detail: `the record's suite ${r.suite} is not its key's hybrid suite` };
  const suite = key.suite as HybridSuite;
  if (hybridKeyId({ suite, tenant: key.tenant, agent: key.agent, ed25519: key.ed25519, pq_public_key: key.pq_public_key }) !== key.key_id) return { code: "bad_signature", detail: "the key's id does not bind its two halves, company and agent" };
  const msg = hybridMessage("provenance", envelopeOf(r));
  const edOk = (() => { try { return verify(null, msg, createPublicKey({ key: Buffer.from(key.ed25519, "base64url"), format: "der", type: "spki" }), Buffer.from(r.sig, "base64url")); } catch { return false; } })();
  if (!edOk) return { code: "bad_signature", detail: "the Ed25519 signature does not verify" };
  const level = SUITES[suite].level!;
  const pq = pqVerifyLeg(level, "provenance", msg, new Uint8Array(Buffer.from(r.pq_sig, "base64url")), new Uint8Array(Buffer.from(key.pq_public_key, "base64url")));
  if (pq === "unavailable") return { code: "pq_unavailable", detail: `ML-DSA is not loaded here: the ${PQ_LEVELS[level].lib} half is not checked, so the record is not accepted` };
  if (!pq) return { code: "bad_signature", detail: "the ML-DSA signature does not verify" };
  if (r.model !== pin.model && !pin.also?.includes(r.model)) return { code: "model_mismatch", detail: `the record names model ${r.model}; the pinned config gives the ${r.step} step ${pin.model}` };
  if (r.template.id !== pin.template.id || r.template.sha256 !== pin.template.sha256) return { code: "template_mismatch", detail: `template ${r.template.id} ${r.template.sha256.slice(0, 12)}… is not this code's (${pin.template.id} ${pin.template.sha256.slice(0, 12)}…)` };
  if (r.input_sha256 !== i.invoiceDocSha256) return { code: "input_hash_mismatch", detail: "the record's input is not this payment's document" };
  if (i.documentSha256 !== null && r.input_sha256 !== i.documentSha256) return { code: "input_hash_mismatch", detail: "the record's input hash does not match the stored document" };
  return null;
}

/** The checks for one payment, from what the caller gathered (the ledger, or a proof bundle). Pure; never throws. */
export function verifyAiProvenance(i: ProvenanceInput): ProvenanceVerdict {
  const checks: ProvenanceCheck[] = [];
  const passing = new Map<string, AiProvenanceRecord>();
  for (const raw of i.records) {
    const step = typeof (raw as { step?: unknown })?.step === "string" ? (raw as { step: string }).step : "?";
    const problem = recordProblem(raw, i);
    if (problem) { checks.push({ step, ok: false, ...problem }); continue; }
    const r = raw as AiProvenanceRecord;
    const h = recordSha256(r);
    if (i.audited && !i.audited.has(h)) { checks.push({ step, ok: false, code: "not_in_audit", detail: `record ${h.slice(0, 12)}… is not in the audit chain` }); continue; }
    if (i.chain && !i.chain.some((c) => recordSha256(c) === h)) { checks.push({ step, ok: false, code: "chain_broken", detail: `record ${h.slice(0, 12)}… is not in the company's provenance chain` }); continue; }
    passing.set(step, r);
    checks.push({ step, ok: true, code: null, detail: `signed by ${r.agent} (${r.key_id}), model ${r.model}, template ${r.template.id}, input ${r.input_sha256.slice(0, 12)}…, at ${r.at}` });
  }
  if (i.chain) {
    let prev = AI_GENESIS;
    i.chain.forEach((c, n) => {
      if (c.seq !== n + 1 || c.prev_sha256 !== prev) checks.push({ step: c.step, ok: false, code: "chain_broken", detail: `the chain breaks at record ${n + 1}: its seq or prev_sha256 is not the one before it` });
      prev = recordSha256(c);
    });
  }
  for (const e of i.expected) {
    if (!passing.has(e.step) && !checks.some((c) => c.step === e.step && !c.ok)) checks.push({ step: e.step, ok: false, code: "missing_record", detail: `the ledger shows a ${e.step} step by a model, and no provenance record for it` });
  }
  if (i.documentSha256 === null) checks.push({ step: "document", ok: true, code: null, detail: "the stored document is not here: the input hashes are checked against the invoice's recorded hash only", unchecked: true });
  if (i.chain === null) checks.push({ step: "chain", ok: true, code: null, detail: "the company's whole chain is not here: each record's place in it is not checked", unchecked: true });
  if (i.audited === null) checks.push({ step: "audit", ok: true, code: null, detail: "the audit chain is not here: each record's audit row is not checked", unchecked: true });
  return { ok: checks.every((c) => c.ok), complete: !checks.some((c) => c.unchecked), checks };
}

/** A payment's AI provenance, from the runner's ledger: everything checked, the stored document read again. */
export function verifyPaymentAiProvenance(db: DB, proposalId: string, pins: Record<string, StepPin> = aiProvenancePins()): ProvenanceVerdict {
  const inv = invoiceOfProposal(db, proposalId);
  if (!inv) return { ok: false, complete: true, checks: [{ step: "payment", ok: false, code: "no_invoice", detail: `${proposalId} pays no inbox invoice: nothing an AI agent read` }] };
  const documentSha256 = (() => { try { return inv.path ? sha256Hex(readDoc(db, inv.path)) : null; } catch { return null; } })();
  const records = recordsForDocument(db, inv.doc_sha256);
  return verifyAiProvenance({
    tenant: ledgerTenant(db) ?? "", pins, expected: expectedSteps(db, inv), records, keys: agentPublicKeys(db), documentSha256, invoiceDocSha256: inv.doc_sha256,
    chain: allRecords(db), audited: auditedRecordHashes(db),
  });
}

/** A payment's AI provenance from its proof bundle's part, with the document's bytes when the checker has them. */
export function verifyBundleAiProvenance(b: AiProvenanceBundle, o: { document?: Uint8Array; tenant?: string; pins?: Record<string, StepPin> } = {}): ProvenanceVerdict {
  return verifyAiProvenance({
    tenant: o.tenant ?? b.tenant, pins: o.pins ?? aiProvenancePins(), expected: b.expected, records: b.records, keys: b.keys,
    documentSha256: o.document ? sha256Hex(o.document) : null, invoiceDocSha256: b.input_sha256, chain: null, audited: null,
  });
}
