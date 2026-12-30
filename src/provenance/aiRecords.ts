// The AI provenance record (docs/security/ai-provenance.md): its shape, the bytes its agent's hybrid key signs, its
// hash, the ledger table that keeps the chain, and the reads the verifier and the proof bundle make. Signing is
// ./ai.ts (the runner's); verifying is ./aiVerify.ts. This module signs nothing and loads no ML-DSA code.
//
// One record per AI step whose output influences a payment, signed with the agent's own hybrid identity key
// (src/crypto/agentIdentitySuite.ts: Ed25519 + ML-DSA, both over context ‖ 0x00 ‖ JCS(envelope), context
// purser.ai-provenance/v1; no new signature format). It names:
//   which agent       agent, key_id (the agent's key; its id binds the suite, the company, the agent and both halves)
//   which model       model (as the API named the one that answered; the verifier holds it to the pinned config)
//   which prompt      template { id, sha256 } (the system prompt and fixed instruction) and prompt_sha256 (as sent)
//   which input       input_sha256: SHA-256 of the untrusted document as stored
//   what came out     output_sha256: SHA-256 of the output's JCS
//   when              at, and seq / prev_sha256: the company's provenance chain, each record naming the one before
// Each record is also written into the audit chain (ai.provenance, with its hash), so the hash-chained audit log
// carries it too.

import { createHash } from "node:crypto";
import { jcs, type Json } from "@metalntwx/metal-pay/mandates";
import { z } from "zod";
import type { DB } from "../db/open.js";
import { readByModel, readFromScan } from "../lib/readBy.js";

export const AI_PROVENANCE_SCHEMA = "purser.ai-provenance/v1" as const;
export const AI_PROVENANCE_EVENT = "ai.provenance";
export const AI_GENESIS = "0".repeat(64);

const Hex64 = z.string().regex(/^[0-9a-f]{64}$/);
const B64U = z.string().regex(/^[A-Za-z0-9_-]+$/);
export const EnvelopeSchema = z.strictObject({
  v: z.literal(1), schema: z.literal(AI_PROVENANCE_SCHEMA),
  suite: z.string().max(80), tenant: z.string().regex(/^[A-Za-z0-9:_.-]{1,80}$/), agent: z.string().regex(/^[a-z0-9:_-]{1,80}$/), key_id: z.string().regex(/^aik2_[0-9a-f]{32}$/),
  step: z.string().regex(/^[a-z.]{1,40}$/), invoice_id: z.string().max(80).nullable(),
  model: z.string().min(1).max(80), template: z.strictObject({ id: z.string().regex(/^[a-z0-9./-]{1,60}$/), sha256: Hex64 }),
  prompt_sha256: Hex64.nullable(), input_sha256: Hex64, output_sha256: Hex64, run_id: z.string().max(200).nullable(),
  at: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/), seq: z.number().int().min(1), prev_sha256: Hex64,
});
export type AiProvenanceEnvelope = z.infer<typeof EnvelopeSchema>;
export const RecordSchema = EnvelopeSchema.extend({ sig: B64U.max(200), pq_sig: B64U.max(7000) });
export type AiProvenanceRecord = z.infer<typeof RecordSchema>;

export const sha256Hex = (b: Uint8Array | string): string => createHash("sha256").update(b).digest("hex");
/** SHA-256 of a value's JCS (RFC 8785): what output_sha256 holds. */
export const jcsSha256 = (v: unknown): string => sha256Hex(jcs((v ?? null) as Json));
/** The record's own hash: SHA-256 of its JCS, signatures included. The next record names it. */
export const recordSha256 = (r: AiProvenanceRecord): string => jcsSha256(r);
/** The envelope a record's signatures cover (the record without them). */
export function envelopeOf(r: AiProvenanceRecord): AiProvenanceEnvelope {
  const { sig: _s, pq_sig: _p, ...env } = r;
  return env;
}

export const AI_PROVENANCE_TABLE = `CREATE TABLE IF NOT EXISTS ai_provenance (
  seq INTEGER PRIMARY KEY,
  record_sha256 TEXT NOT NULL UNIQUE,
  prev_sha256 TEXT NOT NULL,
  input_sha256 TEXT NOT NULL,
  invoice_id TEXT,
  step TEXT NOT NULL,
  agent TEXT NOT NULL,
  key_id TEXT NOT NULL,
  record_json TEXT NOT NULL,
  at TEXT NOT NULL
)`;
export function ensureAiProvenanceTable(db: DB): void { db.exec(AI_PROVENANCE_TABLE); }

const hasTable = (db: DB, name: string) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name);

/** Every record of the ledger, in chain order (none when the table was never made). */
export function allRecords(db: DB): AiProvenanceRecord[] {
  if (!hasTable(db, "ai_provenance")) return [];
  return (db.prepare("SELECT record_json FROM ai_provenance ORDER BY seq").all() as { record_json: string }[]).map((r) => JSON.parse(r.record_json) as AiProvenanceRecord);
}

/** The records whose input is this document. */
export function recordsForDocument(db: DB, docSha256: string): AiProvenanceRecord[] {
  if (!hasTable(db, "ai_provenance")) return [];
  return (db.prepare("SELECT record_json FROM ai_provenance WHERE input_sha256 = ? ORDER BY seq").all(docSha256) as { record_json: string }[]).map((r) => JSON.parse(r.record_json) as AiProvenanceRecord);
}

/** An agent's public key as the ledger keeps it: both halves, its suite, its company and agent, and whether it was revoked. */
export interface AgentPublicKey { key_id: string; agent: string; tenant: string; suite: string; ed25519: string; pq_public_key: string; revoked: boolean }

/** The public keys of the hybrid agent keys the ledger knows (current, retired and revoked). */
export function agentPublicKeys(db: DB, keyIds?: string[]): AgentPublicKey[] {
  if (!hasTable(db, "principal_identity_pq")) return [];
  const revoked = hasTable(db, "principal_identity_revoked") ? new Set((db.prepare("SELECT key_id FROM principal_identity_revoked").all() as { key_id: string }[]).map((r) => r.key_id)) : new Set<string>();
  const rows = db.prepare("SELECT q.key_id, q.principal_id, q.tenant, q.suite, q.pq_public_key, k.public_key FROM principal_identity_pq q JOIN principal_identity_keys k ON k.key_id = q.key_id").all() as
    { key_id: string; principal_id: string; tenant: string; suite: string; pq_public_key: string; public_key: string }[];
  return rows.filter((r) => !keyIds || keyIds.includes(r.key_id))
    .map((r) => ({ key_id: r.key_id, agent: r.principal_id, tenant: r.tenant, suite: r.suite, ed25519: r.public_key, pq_public_key: r.pq_public_key, revoked: revoked.has(r.key_id) }));
}

/** The record hashes the audit chain carries in its ai.provenance rows. */
export function auditedRecordHashes(db: DB): Set<string> {
  const rows = db.prepare("SELECT payload_json FROM audit_log WHERE event = ?").all(AI_PROVENANCE_EVENT) as { payload_json: string }[];
  return new Set(rows.map((r) => (JSON.parse(r.payload_json) as { record_sha256?: unknown }).record_sha256).filter((x): x is string => typeof x === "string"));
}

/** What a proof bundle carries of a payment's AI provenance: the records, the keys that signed them, the steps expected. */
export interface AiProvenanceBundle {
  schema: "purser.ai-provenance-bundle/v1";
  tenant: string;
  input_sha256: string;
  expected: { step: string }[];
  records: AiProvenanceRecord[];
  keys: AgentPublicKey[];
}

/**
 * The AI steps that shaped this invoice's payment, from the ledger's own rows: its reading (when a model
 * read it: src/lib/readBy.ts), the Checker's decision and the Payer's proposal when Claude made them. Code's fallback is no AI step.
 */
export function expectedSteps(db: DB, invoice: { id: string; read_by: string }): { step: string }[] {
  const out: { step: string }[] = [];
  if (readByModel(invoice.read_by)) out.push({ step: readFromScan(invoice.read_by) ? "reader.scan" : "reader" });
  const byClaude = (event: string) => (db.prepare("SELECT payload_json FROM audit_log WHERE event = ? AND subject = ?").all(event, invoice.id) as { payload_json: string }[])
    .some((r) => (JSON.parse(r.payload_json) as { source?: unknown }).source === "claude");
  if (byClaude("ap.checker_decided")) out.push({ step: "checker" });
  if (byClaude("ap.payer_proposed")) out.push({ step: "payer" });
  return out;
}

/** The invoice a proposal pays, with its document. */
export function invoiceOfProposal(db: DB, proposalId: string): { id: string; doc_sha256: string; read_by: string; path: string | null } | null {
  const r = db.prepare("SELECT i.id, i.doc_sha256, i.read_by, d.path FROM ap_invoices i LEFT JOIN ap_documents d ON d.sha256 = i.doc_sha256 WHERE i.proposal_id = ?").get(proposalId) as
    { id: string; doc_sha256: string; read_by: string; path: string | null } | undefined;
  return r ?? null;
}

/** The bundle's part for this proposal, or null when it pays no inbox invoice. */
export function aiProvenanceBundle(db: DB, proposalId: string, tenant: string | null): AiProvenanceBundle | null {
  const inv = invoiceOfProposal(db, proposalId);
  if (!inv) return null;
  const records = recordsForDocument(db, inv.doc_sha256);
  const expected = expectedSteps(db, inv);
  if (!records.length && !expected.length) return null;
  const keys = agentPublicKeys(db, [...new Set(records.map((r) => r.key_id))]);
  return { schema: "purser.ai-provenance-bundle/v1", tenant: tenant ?? records[0]?.tenant ?? "", input_sha256: inv.doc_sha256, expected, records, keys };
}

/** The ledger's company id for agent keys, as pinned (src/policy/agentIdentity.ts identityTenant), or null when none is. */
export function ledgerTenant(db: DB): string | null {
  if (!hasTable(db, "agent_identity_settings")) return null;
  return (db.prepare("SELECT value FROM agent_identity_settings WHERE name = 'tenant'").get() as { value: string } | undefined)?.value ?? null;
}
