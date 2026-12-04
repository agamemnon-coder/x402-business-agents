// The measured engine's release, on the ledger (docs/security/confidential-engine.md): the nonce issued for one
// payment, and the decision whether an engine instance's attestation earns that payment's execution
// (src/attest/engineRelease.ts verifyEngineAttestation, with the signed engine manifest's measurements). The execution
// guard's half, which reads the release this records, is src/policy/measuredEngine.ts.

import { randomBytes } from "node:crypto";
import type { Json } from "@metalntwx/metal-pay/mandates";
import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { termsHash, type Terms } from "../lib/terms.js";
import { verifyEngineManifest } from "../attest/engineManifest.js";
import { ENGINE_CHALLENGE_TTL_MS, raiseHighWater, verifyEngineAttestation, type EngineAttestation, type EnginePlatformPolicy, type EngineReleaseCode, type TcbHighWater } from "../attest/engineRelease.js";
import type { CodeTrust } from "../codeTransparency/verify.js";
import { ensureMeasuredEngineTables } from "./measuredEngine.js";

interface ProposalRow { proposal_id: string; kind: string; terms_json: string; terms_sha256: string }
function proposal(db: DB, id: string): ProposalRow & { recomputed: string } {
  const p = db.prepare("SELECT proposal_id, kind, terms_json, terms_sha256 FROM proposals WHERE proposal_id = ?").get(id) as ProposalRow | undefined;
  if (!p) throw new Error(`no proposal ${id}`);
  return { ...p, recomputed: termsHash(JSON.parse(p.terms_json) as Terms) };
}
const stateOf = <T>(db: DB, name: string): T | null => {
  const r = db.prepare("SELECT value_json FROM measured_engine_state WHERE name = ?").get(name) as { value_json: string } | undefined;
  return r ? JSON.parse(r.value_json) as T : null;
};
const setState = (db: DB, name: string, v: unknown) => db.prepare("INSERT INTO measured_engine_state (name, value_json) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET value_json = excluded.value_json").run(name, JSON.stringify(v));

/** A fresh nonce for this proposal's terms, for the engine to bind in its attestation. */
export function issueEngineChallenge(db: DB, proposalId: string, now = new Date()): { nonce: string; terms_sha256: string; expires_at: string } {
  ensureMeasuredEngineTables(db);
  const p = proposal(db, proposalId);
  if (p.recomputed !== p.terms_sha256) throw new Error(`${proposalId}: its terms do not match their stored hash; no challenge is issued`);
  const nonce = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO measured_engine_challenges (nonce, proposal_id, terms_sha256, issued_at, status) VALUES (?, ?, ?, ?, 'OPEN')").run(nonce, proposalId, p.recomputed, now.toISOString());
  audit(db, "system", "engine.challenge_issued", proposalId, { terms_sha256: p.recomputed, nonce_prefix: nonce.slice(0, 16) }, now);
  return { nonce, terms_sha256: p.recomputed, expires_at: new Date(now.getTime() + ENGINE_CHALLENGE_TTL_MS).toISOString() };
}

/** What the release checks against: the signed engine manifest, the pinned code key, and the company's platform floors. */
export interface MeasuredEngineDeps {
  signedManifest: unknown;
  codeKey: CodeTrust["codeKey"];
  policy: EnginePlatformPolicy;
}

export type ReleaseCode = EngineReleaseCode | "unknown_nonce" | "replayed_nonce" | "terms_changed";
export type ReleaseResult = { ok: true; proposal_id: string; terms_sha256: string; measurement: string } | { ok: false; code: ReleaseCode; reason: string };

/**
 * Decides whether this engine instance gets this payment's execution, and records the answer. The nonce is used up by
 * any presentation, accepted or not. Never throws for a refusal.
 */
export async function releaseToEngine(db: DB, proposalId: string, nonceHex: string, att: EngineAttestation, deps: MeasuredEngineDeps, now = new Date()): Promise<ReleaseResult> {
  ensureMeasuredEngineTables(db);
  const seen = stateOf<number>(db, "manifest_sequence") ?? undefined;
  const m = await verifyEngineManifest(deps.signedManifest, deps.codeKey, seen === undefined ? {} : { highWater: seen });
  const refuse = (code: ReleaseCode, reason: string, extra: Record<string, Json> = {}): ReleaseResult => {
    audit(db, "system", "engine.release_refused", proposalId, { code, reason: reason.slice(0, 300), platform: att.kind, ...extra }, now);
    return { ok: false, code, reason };
  };
  return db.transaction((): ReleaseResult => {
    const ch = /^[0-9a-f]{64}$/.test(nonceHex)
      ? db.prepare("SELECT * FROM measured_engine_challenges WHERE nonce = ?").get(nonceHex) as { nonce: string; proposal_id: string; terms_sha256: string; issued_at: string; status: string } | undefined
      : undefined;
    if (!ch || ch.proposal_id !== proposalId) return refuse("unknown_nonce", "no nonce was issued for this payment under that value");
    if (ch.status !== "OPEN") return refuse("replayed_nonce", "this nonce was already presented: an attestation is never replayed", { nonce_prefix: nonceHex.slice(0, 16) });
    db.prepare("UPDATE measured_engine_challenges SET status = 'USED' WHERE nonce = ? AND status = 'OPEN'").run(nonceHex);
    if (!m.ok) return refuse("manifest_unverified", `the engine manifest does not verify: ${m.problems.slice(0, 3).join("; ")}`);
    const p = proposal(db, proposalId);
    if (p.recomputed !== ch.terms_sha256 || p.terms_sha256 !== ch.terms_sha256) return refuse("terms_changed", "the payment's terms changed after the nonce was issued");
    const highWater = stateOf<TcbHighWater>(db, "tcb_high_water") ?? {};
    const v = verifyEngineAttestation(att, { manifest: m.manifest, policy: deps.policy, challenge: { nonce: Buffer.from(nonceHex, "hex"), termsSha256: ch.terms_sha256, issuedAt: new Date(ch.issued_at) }, highWater, now });
    if (!v.ok) return refuse(v.code, v.reason);
    const i = v.instance;
    db.prepare("INSERT INTO measured_engine_releases (nonce, proposal_id, terms_sha256, platform, measurement, key_fingerprint, manifest_commit, released_at, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'RELEASED')")
      .run(nonceHex, proposalId, i.termsSha256, i.platform, i.measurement, i.key.fingerprint, i.manifestCommit, now.toISOString());
    setState(db, "tcb_high_water", raiseHighWater(highWater, i));
    setState(db, "manifest_sequence", Math.max(seen ?? 0, m.manifest.manifest.sequence));
    audit(db, "system", "engine.released", proposalId, { terms_sha256: i.termsSha256, platform: i.platform, measurement: i.measurement, key_fingerprint: i.key.fingerprint, manifest_commit: i.manifestCommit, tcb: i.tcb as unknown as Json }, now);
    return { ok: true, proposal_id: proposalId, terms_sha256: i.termsSha256, measurement: i.measurement };
  }).immediate();
}

