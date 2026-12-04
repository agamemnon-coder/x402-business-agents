// Recording AI provenance on the runner (docs/security/ai-provenance.md): each AI step whose output influences a
// payment (the Reader's reading, the Checker's decision, the Payer's proposal) is written as a record signed with that
// agent's own hybrid identity key (src/policy/agentIdentity.ts: Ed25519 + ML-DSA, the agent-identity construction under
// the context purser.ai-provenance/v1), chained to the company's previous record, and named in the audit chain
// (ai.provenance). The record shape and hash are ./aiRecords.ts; the checks are ./aiVerify.ts.
//
// Loaded by the runner's ledger opener (src/db/open.ts), which registers it on ./aiHook.ts. The agent's key: the one
// this process holds, else a new hybrid key issued for the agent (its public halves in the ledger, as any principal's).
// A step whose record cannot be signed with a hybrid key (no ML-DSA here, a classical key) is not recorded, and that is
// audited (ai.provenance_unsigned): the verifier then refuses the payment's step as unrecorded. Recording never changes
// what the step decided, and never throws into the payables code.

import type { Json } from "@metalntwx/metal-pay/mandates";
import { audit, type Actor } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { currentIdentityKey, heldIdentityKey, hybridLegs, identityTenant, isHybridKeyText, issueIdentityKey, parseHybridKey } from "../policy/agentIdentity.js";
import { aiProvenanceHook, type AiStepFacts } from "./aiHook.js";
import {
  AI_GENESIS, AI_PROVENANCE_EVENT, AI_PROVENANCE_SCHEMA, ensureAiProvenanceTable, jcsSha256, recordSha256, sha256Hex, type AiProvenanceEnvelope, type AiProvenanceRecord,
} from "./aiRecords.js";

const HEX64 = /^[0-9a-f]{64}$/;

/** The agent's hybrid key text: held by this process when it is the current one, else a new one issued now. */
function keyFor(db: DB, agent: string, now: Date): string | null {
  const held = heldIdentityKey(agent);
  const current = currentIdentityKey(db, agent);
  if (held && current && held.key_id === current.key_id && isHybridKeyText(held.private_pem)) return held.private_pem;
  const issued = issueIdentityKey(db, agent, now);
  return issued && isHybridKeyText(issued.private_pem) ? issued.private_pem : null;
}

/** Signs and stores one step's record; returns it, or null when it could not be signed (audited). */
export function recordAiStep(db: DB, f: AiStepFacts, now = new Date()): AiProvenanceRecord | null {
  const docSha = f.docSha256 ?? (f.invoiceId ? (db.prepare("SELECT doc_sha256 FROM ap_invoices WHERE id = ?").get(f.invoiceId) as { doc_sha256: string } | undefined)?.doc_sha256 : undefined);
  const unsigned = (why: string) => {
    audit(db, "system", "ai.provenance_unsigned", f.invoiceId ?? docSha ?? f.step, { step: f.step, agent: f.agent, model: f.model.slice(0, 80), why }, now);
    return null;
  };
  if (!docSha || !HEX64.test(docSha)) return unsigned("no stored document to trace the step's input to");
  let text: string | null;
  try { text = keyFor(db, f.agent, now); } catch (e) { return unsigned(`no hybrid key for ${f.agent}: ${(e as Error).message.slice(0, 200)}`); }
  if (!text) return unsigned(`${f.agent} has no hybrid identity key here (ML-DSA unavailable): an Ed25519-only key does not sign provenance`);
  ensureAiProvenanceTable(db);
  return db.transaction((): AiProvenanceRecord => {
    const k = parseHybridKey(text);
    const last = db.prepare("SELECT seq, record_sha256 FROM ai_provenance ORDER BY seq DESC LIMIT 1").get() as { seq: number; record_sha256: string } | undefined;
    const env: AiProvenanceEnvelope = {
      v: 1, schema: AI_PROVENANCE_SCHEMA, suite: k.suite, tenant: identityTenant(db, now), agent: f.agent, key_id: k.key_id,
      step: f.step, invoice_id: f.invoiceId ?? null, model: f.model, template: { id: f.template.id, sha256: sha256Hex(f.template.text) },
      prompt_sha256: f.promptSha256, input_sha256: docSha, output_sha256: jcsSha256(f.output), run_id: f.runId ?? null,
      at: now.toISOString(), seq: (last?.seq ?? 0) + 1, prev_sha256: last?.record_sha256 ?? AI_GENESIS,
    };
    const record: AiProvenanceRecord = { ...env, ...hybridLegs(k, "provenance", env) };
    const h = recordSha256(record);
    db.prepare("INSERT INTO ai_provenance (seq, record_sha256, prev_sha256, input_sha256, invoice_id, step, agent, key_id, record_json, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(env.seq, h, env.prev_sha256, docSha, env.invoice_id, env.step, env.agent, env.key_id, JSON.stringify(record), env.at);
    const actor: Actor = f.agent === "checker" || f.agent === "payer" ? f.agent : "treasury";
    audit(db, actor, AI_PROVENANCE_EVENT, f.invoiceId ?? docSha, {
      record_sha256: h, seq: env.seq, prev_sha256: env.prev_sha256, step: env.step, agent: env.agent, key_id: env.key_id, model: env.model,
      template: env.template as unknown as Json, prompt_sha256: env.prompt_sha256, input_sha256: env.input_sha256, output_sha256: env.output_sha256,
    }, now);
    return record;
  })();
}

aiProvenanceHook.record = (db, facts, now) => {
  try { recordAiStep(db as unknown as DB, facts, now); } catch { /* never into the payables code: the verifier finds the step unrecorded */ }
};
