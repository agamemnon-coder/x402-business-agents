// The measured engine, on the ledger (docs/security/confidential-engine.md). Off by default for every company
// (engine.measured, src/policy/measuredEngineRule.ts). When the company turns it on, a payment's execution is released
// only to an engine instance in a confidential VM (AMD SEV-SNP or Intel TDX) that, for this very payment:
//
//   1. answers a fresh nonce Purser issued for this proposal and its terms hash (issueEngineChallenge), within five
//      minutes (older: stale_attestation), and only once (a second presentation of the nonce: replayed_nonce);
//   2. presents an authentic attestation (src/attest/sevSnp.ts, src/attest/tdx.ts) whose report data binds that nonce,
//      those terms and the engine's execution key (src/attest/engineRelease.ts engineReportData);
//   3. runs an image whose measurements are in the engine manifest signed with the code transparency key
//      (src/attest/engineManifest.ts; anything else: measurement_not_in_manifest), in a VM that is not debuggable
//      (debug_enabled), on a TCB at or above the policy's floor and the highest this company's engines have shown
//      (tcb_downgraded).
//
// releaseToEngine (src/policy/measuredEngineRelease.ts, which loads the attestation verifiers) records the release (measured_engine_releases); the execution guard (src/policy/approvals.ts
// beginExecution) calls measuredEngineRefusal inside its write lock and, while the mode is on, runs a payment only on a
// release for exactly its terms hash, recent, used once. One cent changed after the release, and the hashes differ.
// A payment that moves no money out (a policy change: turning this off is one, signed with Face ID) needs no release.
// Every presentation, accepted or refused, uses up its nonce, and is audited (engine.released, engine.release_refused).
//
// This module is the guard's half only and imports no attestation code, so the engine's bundle stays as it was.
// Where this runs: the release is the control plane's decision (Purser Cloud's, and each notary's before it co-signs:
// they run verifyEngineAttestation themselves). What is not built here: the confidential VM, the route that brokers the
// engine's attestation, and the key release to it (docs/security/confidential-engine.md, "Not done").

import type { DB } from "../db/open.js";
import { NO_MONEY_OUT_KINDS } from "../notary/guard.js";
import { MEASURED_ENGINE_KEY } from "./measuredEngineRule.js";

export { MEASURED_ENGINE_KEY };
/** How long a release stands before the execution guard uses it. Longer: ask again. */
export const RELEASE_TTL_MS = 10 * 60_000;
/** How every execution refusal for want of a release begins (a wait, not a block: the engine attests and it runs). */
export const MEASURED_ENGINE_REFUSED = "measured engine";

export const MEASURED_ENGINE_TABLES = `
CREATE TABLE IF NOT EXISTS measured_engine_challenges (
  nonce TEXT PRIMARY KEY,
  proposal_id TEXT NOT NULL,
  terms_sha256 TEXT NOT NULL,
  issued_at TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('OPEN', 'USED'))
);
CREATE TABLE IF NOT EXISTS measured_engine_releases (
  nonce TEXT PRIMARY KEY,
  proposal_id TEXT NOT NULL,
  terms_sha256 TEXT NOT NULL,
  platform TEXT NOT NULL CHECK (platform IN ('sev-snp', 'tdx')),
  measurement TEXT NOT NULL,
  key_fingerprint TEXT NOT NULL,
  manifest_commit TEXT NOT NULL,
  released_at TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('RELEASED', 'CONSUMED'))
);
CREATE TABLE IF NOT EXISTS measured_engine_state (name TEXT PRIMARY KEY, value_json TEXT NOT NULL);`;
export function ensureMeasuredEngineTables(db: DB): void { db.exec(MEASURED_ENGINE_TABLES); }

const setting = (db: DB, key: string): string => {
  try { return (db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | undefined)?.value ?? ""; } catch { return ""; }
};
/** Whether the company runs payments only on a measured engine (off unless the setting says exactly "on"). */
export const measuredEngineOn = (db: DB): boolean => setting(db, MEASURED_ENGINE_KEY) === "on";

/**
 * The execution guard's question, inside its write lock: with the mode on, a payment that moves money out runs only on
 * a release for exactly these terms, at most RELEASE_TTL_MS old, not used before; it is used up here (the guard's
 * transaction rolls that back when a later check refuses). Null when it may run.
 */
export function measuredEngineRefusal(db: DB, proposalId: string, termsSha256: string, now = new Date()): string | null {
  if (!measuredEngineOn(db)) return null;
  const p = db.prepare("SELECT kind, terms_json FROM proposals WHERE proposal_id = ?").get(proposalId) as { kind: string; terms_json: string } | undefined;
  if (!p) return `${MEASURED_ENGINE_REFUSED}: no proposal ${proposalId}`;
  let kind = p.kind;
  try { kind = String((JSON.parse(p.terms_json) as { kind?: unknown }).kind ?? p.kind); } catch { /* the column's */ }
  if (NO_MONEY_OUT_KINDS.has(kind)) return null;
  ensureMeasuredEngineTables(db);
  const r = db.prepare("SELECT nonce, terms_sha256, released_at FROM measured_engine_releases WHERE proposal_id = ? AND status = 'RELEASED' ORDER BY released_at DESC").all(proposalId) as { nonce: string; terms_sha256: string; released_at: string }[];
  const usable = r.find((x) => x.terms_sha256 === termsSha256 && now.getTime() - Date.parse(x.released_at) <= RELEASE_TTL_MS && Date.parse(x.released_at) <= now.getTime() + 60_000);
  if (!usable) {
    const why = r.length ? "the engine's release is for other terms, or older than ten minutes" : "no engine instance in a confidential VM has attested the reviewed image for this payment";
    return `${MEASURED_ENGINE_REFUSED}: ${why}; nothing runs until one does (docs/security/confidential-engine.md)`;
  }
  db.prepare("UPDATE measured_engine_releases SET status = 'CONSUMED' WHERE nonce = ? AND status = 'RELEASED'").run(usable.nonce);
  return null;
}
