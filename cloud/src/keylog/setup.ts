// A company's approver-key log in Purser Cloud (docs/security/key-transparency.md; the log itself: src/keylog/log.ts).
// Set up per company where its engine is opened (./../engine/hostWorker.ts, and ../engine/node.ts for tests), beside the
// signed audit checkpoints (../engine/checkpoints.ts), with no new secret:
//
//   the key        derived from the Worker secret PURSER_CLOUD_CHECKPOINT_KEY and the company's id, with the key log's
//                  own salt (src/keylog/head.ts keyLogSigner): Ed25519 + ML-DSA-65, and the company's blinded log id.
//                  Without the secret the log is off, exactly as the checkpoints are, and the engine is as before.
//   the store      the log's entries and heads in the company's own SQLite (the Durable Object's), by tenant id.
//   the anchor     the latest head the cloud saw, in D1 (keylog_anchors, one row per company, by tenant id), outside
//                  the company's SQLite: read when the engine opens (the guard's "last seen"), written after each action
//                  that moved it, never lowered. A store cut back below it, or rewritten, is refused (rollback, fork).
//   first use      a company with no anchor and an empty log: its active approval keys are logged as they stand, the
//                  oldest as first_key and the others adopted (trust on first use), and every owner is told.
//   after each     (keyLogging) the new heads go to the outside witness (./witness.ts) and to the company's signed
//   action         webhook (keylog.head), the anchor moves up, every new key event is told to every owner
//                  (approval_key.logged), and every alarm (a fork, a rollback, a tampered entry, a bad head, an approval
//                  key in the database that the log does not hold, a refused key event) is a critical security event
//                  (integrity.alarm) told to every owner (keylog.alarm). Telling never fails the action.

import { audit } from "../../../src/audit/log.js";
import { loadPq } from "../../../src/audit/pq.js";
import type { DB } from "../../../src/db/open.js";
import { headRefusal, keyLogSigner, signTreeHead, type KeyLogSigner } from "../../../src/keylog/head.js";
import { adoptActiveKeys, keyLogView, useKeyLog, verifiedKeyLog, type KeyLogAlarm } from "../../../src/keylog/log.js";
import { alarmRules } from "../../../src/lib/securityEvents.js";
import { loadPasskeyMlDsa } from "../../../src/passkey/mlDsa.js";
import { logEvent } from "../log.js";
import { notify } from "../monitor.js";
import { tellEveryOwner, type OwnerNoticeEnv } from "../ownerNotice.js";
import { recordSecurityEvent } from "../securityLog.js";
import type { Sql } from "../store.js";
import { publishKeyLogHead } from "./witness.js";

/**
 * P07-023: every approval-key revocation the log holds, kept in D1 by tenant id, outside the company's SQLite. A restore
 * of the engine (point-in-time recovery of its Durable Object) brings back keys revoked after that point as ACTIVE; when
 * the engine opens it revokes each of these again (EngineHost.reapplyRevocations), so a removed passkey never signs in
 * or approves again because of a restore. Only ids and times: no key material.
 */
const REVOCATIONS = "CREATE TABLE IF NOT EXISTS approval_key_revocations (tenant_id TEXT NOT NULL, credential_id TEXT NOT NULL, revoked_at TEXT NOT NULL, seq INTEGER NOT NULL, PRIMARY KEY (tenant_id, credential_id))";

/** The approval keys this company revoked, as kept outside its engine (newest last). */
export async function revocationsKeptOutside(sql: Sql, tenantId: string): Promise<string[]> {
  await sql.exec(REVOCATIONS);
  return (await sql.all<{ credential_id: string }>("SELECT credential_id FROM approval_key_revocations WHERE tenant_id = ? ORDER BY revoked_at, credential_id", [tenantId])).map((r) => r.credential_id);
}

/** What a restore brought back that was revoked: revoked again by the engine, and every owner told. */
export async function reapplyKeptRevocations(a: { sql: Sql; tenantId: string; host: { reapplyRevocations(ids: readonly string[], why: string): Promise<{ revoked: string[]; voided: string[] }> }; notice?: Omit<OwnerNoticeEnv, "sql">; now?: () => Date }): Promise<{ revoked: string[]; voided: string[] }> {
  const now = a.now ?? (() => new Date());
  const ids = await revocationsKeptOutside(a.sql, a.tenantId);
  const r = ids.length ? await a.host.reapplyRevocations(ids, "revoked before the company's engine was restored from an earlier copy") : { revoked: [], voided: [] };
  if (!r.revoked.length) return r;
  const detail = { what: "keylog_revocation_reapplied", detail: `${r.revoked.length} approval key(s) revoked earlier were active again after a restore and were revoked again; ${r.voided.length} approval(s) they signed went back` };
  logEvent("warn", "keylog_revocation_reapplied", { tenant: a.tenantId, keys: r.revoked.length, voided: r.voided.length });
  try { await recordSecurityEvent(a.sql, { kind: "integrity.alarm", tenant: a.tenantId, actor: "purser", detail }, now(), alarmRules(undefined)); } catch (e) { logEvent("error", "keylog_alarm_not_recorded", { tenant: a.tenantId, error: (e as Error).message.slice(0, 200) }); }
  try { await tellEveryOwner({ sql: a.sql, ...(a.notice ?? {}) }, a.tenantId, { kind: "keylog.alarm", actor: "purser", detail: { kind: "revocation_reapplied", detail: detail.detail }, hook: "security.keylog_alarm" }, now()); } catch { /* telling never fails the open */ }
  return r;
}

const ANCHORS = "CREATE TABLE IF NOT EXISTS keylog_anchors (tenant_id TEXT PRIMARY KEY, log_id TEXT NOT NULL, size INTEGER NOT NULL, root TEXT NOT NULL, head_json TEXT NOT NULL, alerted INTEGER NOT NULL, at TEXT NOT NULL)";

/**
 * A rotated secret (PURSER_CLOUD_CHECKPOINT_KEY_PREVIOUS set, the old one): when the latest head was signed by the old
 * log key, the same tree (size and root, nothing else) is signed again with the new one, so the guard, which pins the
 * new key only, goes on verifying it. The entries, their log id and every proof stay as they were; a client that pinned
 * the old keys re-pins (the head names the new key ids). Answers whether it handed over.
 */
function handOver(db: DB, tenantId: string, old: KeyLogSigner, next: KeyLogSigner, now: Date): boolean {
  try {
    db.exec("CREATE TABLE IF NOT EXISTS keylog_heads (tenant_id TEXT NOT NULL, size INTEGER NOT NULL, head_json TEXT NOT NULL, PRIMARY KEY (tenant_id, size))");
    const row = db.prepare("SELECT size, head_json FROM keylog_heads WHERE tenant_id = ? ORDER BY size DESC LIMIT 1").get(tenantId) as { size: number; head_json: string } | undefined;
    if (!row) return false;
    const head = JSON.parse(row.head_json) as unknown;
    if (headRefusal(head, next, next.logId) === null || headRefusal(head, old, old.logId) !== null) return false;
    const h = head as { size: number; root: string };
    db.prepare("UPDATE keylog_heads SET head_json = ? WHERE tenant_id = ? AND size = ?").run(JSON.stringify(signTreeHead(next, h.size, h.root, now.toISOString())), tenantId, row.size);
    logEvent("info", "keylog_key_rotated", { tenant: tenantId, from: old.keyId, to: next.keyId, size: h.size });
    return true;
  } catch (e) {
    logEvent("error", "keylog_rotation_failed", { tenant: tenantId, error: (e as Error).message.slice(0, 200) });
    return false;
  }
}

export interface CompanyKeyLog {
  on: boolean;
  /** After an action: the witness, the webhook, the anchor, the owners told. Never throws. */
  flush(): Promise<void>;
}

const OFF: CompanyKeyLog = { on: false, flush: async () => undefined };

const short = (s: string) => s.slice(0, 12);

/** Sets the company's key log up on its ledger; call before the engine acts. Off without the secret. */
export async function companyKeyLog(a: { db: DB; sql: Sql; tenantId: string; secret: string | undefined; previousSecret?: string | undefined; now?: () => Date; notice?: Omit<OwnerNoticeEnv, "sql"> }): Promise<CompanyKeyLog> {
  const { db, sql, tenantId } = a;
  const now = a.now ?? (() => new Date());
  if (!a.secret) return OFF;
  // ML-DSA-65 for the heads, and ML-DSA passkeys' code for the endorsements the log replays (a key that endorsed another
  // may be revoked by now, so the engine's own load, for active ML-DSA keys only, is not enough): once per isolate. The
  // same module the checkpoints load already.
  if (!(await loadPq()) || !(await loadPasskeyMlDsa())) {
    logEvent("error", "keylog_off_no_ml_dsa", { tenant: tenantId });
    return OFF;
  }
  let derived: ReturnType<typeof keyLogSigner>, previous: ReturnType<typeof keyLogSigner> | null;
  try {
    derived = keyLogSigner(a.secret, tenantId);
    previous = a.previousSecret ? keyLogSigner(a.previousSecret, tenantId, "PURSER_CLOUD_CHECKPOINT_KEY_PREVIOUS") : null;
  } catch (e) {
    logEvent("error", "keylog_off_bad_secret", { tenant: tenantId, error: (e as Error).message.slice(0, 200) });
    return OFF;
  }
  const notice: OwnerNoticeEnv = { sql, ...(a.notice ?? {}) };
  await sql.exec(ANCHORS);
  await sql.exec(REVOCATIONS);
  const anchor = await sql.first<{ size: number; root: string; alerted: number; log_id: string }>("SELECT size, root, alerted, log_id FROM keylog_anchors WHERE tenant_id = ?", [tenantId]);
  // The log id is the one the log started with (kept in D1), so a new secret signs on under the same id.
  const signer = { ...derived, logId: anchor?.log_id ?? derived.logId };
  const alarms: KeyLogAlarm[] = [];
  const rotated = previous ? handOver(db, tenantId, { ...previous, logId: signer.logId }, signer, now()) : false;
  useKeyLog(db, { tenantId, logId: signer.logId, pinned: signer, signer, lastSeen: anchor ? { size: anchor.size, root: anchor.root } : null, onAlarm: (x) => alarms.push(x) });
  let published = anchor?.size ?? 0;
  let alerted = anchor?.alerted ?? 0;
  const stored = (db.prepare("SELECT COUNT(*) AS n FROM keylog_entries WHERE tenant_id = ?").get(tenantId) as { n: number }).n;
  if (!anchor && stored === 0) {
    // First use: the keys as they stand, logged once (and told to every owner below, as key events).
    try { adoptActiveKeys(db, now()); } catch (e) { alarms.push({ kind: "refused_entry", detail: `the company's keys could not be logged: ${(e as Error).message.slice(0, 200)}` }); }
  } else if (!anchor) {
    // Entries but no anchor: what guards against a store cut back was gone. The stored log is taken as it is, and said.
    alarms.push({ kind: "rollback", detail: `no anchor for a key log of ${stored} entries: it is trusted as stored (trust on first use)` });
  }

  const tell = async (kind: string, detail: Record<string, string | null>) => {
    try { await tellEveryOwner(notice, tenantId, { kind, actor: "purser", detail, hook: kind === "keylog.alarm" ? "security.keylog_alarm" : kind === "keylog.key_rotated" ? "security.keylog_key_rotated" : "security.approval_key_logged" }, now()); } catch (e) {
      logEvent("warn", "keylog_notice_failed", { tenant: tenantId, kind, error: (e as Error).message.slice(0, 200) });
    }
  };

  let republish = rotated;
  if (rotated) await tell("keylog.key_rotated", { key_id: signer.keyId, pq_key_id: signer.pq.keyId, note: "the key log's signing key changed with the Worker secret: clients that pinned the old keys pin the new ones" });

  const flush = async (): Promise<void> => {
    try {
      const v = verifiedKeyLog(db);
      if (v?.ok) {
        const head = v.log.head;
        // Approval keys active in the database that the log does not hold: raised as alarms by the view.
        keyLogView(db, now());
        if (head && (head.size > published || republish)) {
          republish = false;
          const w = await publishKeyLogHead({ head, public_keys: { ed25519: signer.publicKey, ml_dsa_65: signer.pqPublicKey } });
          if (w.failed) logEvent("warn", "keylog_witness_failed", { tenant: tenantId, size: head.size, failed: w.failed });
          // P20-015: Sentinel Guard reads these (witness-trouble, witness-split-view); a refusal is a split view.
          for (const [kind, n] of [["witness.unavailable", w.failed], ["witness.disagreement", w.refused]] as const) {
            if (n) audit(db, "system", kind, null, { size: head.size, witnesses: n }, now());
          }
          try {
            await notify(sql, tenantId, "keylog.head", { log: head.log, size: String(head.size), root: head.root, ts: head.ts, key_id: head.key_id, pq_key_id: head.pq_key_id, sig: head.sig }, now(), notice.outbound, notice.retryDelayMs);
          } catch (e) { logEvent("warn", "keylog_head_not_published", { tenant: tenantId, error: (e as Error).message.slice(0, 200) }); }
          published = head.size;
        }
        for (const e of v.log.entries.slice(alerted)) {
          await tell("approval_key.logged", { event: e.event, seq: String(e.seq), credential: short(e.credential_id), fingerprint: e.fingerprint.slice(0, 16).toUpperCase(), algorithm: e.algorithm,
            authorised: e.authorised_by.kind === "operator" ? `operator: ${e.authorised_by.how}` : e.authorised_by.kind, not_before: e.not_before ?? null });
        }
        alerted = Math.max(alerted, v.log.entries.length);
        // Every revocation the log holds, kept outside the engine (P07-023); a row once written is never removed.
        // A replacement revokes the key it replaces.
        for (const e of v.log.entries) {
          const gone = e.event === "revoke" ? e.credential_id : e.event === "replace" ? e.replaces?.credential_id : undefined;
          if (!gone) continue;
          await sql.run("INSERT INTO approval_key_revocations (tenant_id, credential_id, revoked_at, seq) VALUES (?, ?, ?, ?) ON CONFLICT(tenant_id, credential_id) DO NOTHING", [tenantId, gone, e.at, e.seq]);
        }
        if (head) {
          // Never lowered; the same size again only from a log that verified against it (the same root), re-signed or newly told.
          await sql.run(`INSERT INTO keylog_anchors (tenant_id, log_id, size, root, head_json, alerted, at) VALUES (?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(tenant_id) DO UPDATE SET size = excluded.size, root = excluded.root, head_json = excluded.head_json, alerted = excluded.alerted, at = excluded.at
            WHERE excluded.size >= keylog_anchors.size`,
          [tenantId, signer.logId, head.size, head.root, JSON.stringify(head), alerted, now().toISOString()]);
        }
      }
    } catch (e) {
      logEvent("error", "keylog_flush_failed", { tenant: tenantId, error: (e as Error).message.slice(0, 200) });
    }
    for (const x of alarms.splice(0)) {
      try {
        await recordSecurityEvent(sql, { kind: "integrity.alarm", tenant: tenantId, actor: "purser", detail: { what: `keylog_${x.kind}`, detail: x.detail.slice(0, 300) } }, now(), alarmRules(undefined));
      } catch (e) { logEvent("error", "keylog_alarm_not_recorded", { tenant: tenantId, kind: x.kind, error: (e as Error).message.slice(0, 200) }); }
      await tell("keylog.alarm", { kind: x.kind, detail: x.detail.slice(0, 300) });
    }
  };
  await flush();
  return { on: true, flush };
}

/** Each action of the engine, then the key log flushed (the witness, the anchor, the owners). Off: the engine as it was. */
export function keyLogging<T extends object>(api: T, kl: CompanyKeyLog | (() => CompanyKeyLog | null)): T {
  const get = typeof kl === "function" ? kl : () => kl;
  const out: Record<string, unknown> = {};
  for (const [name, f] of Object.entries(api)) {
    out[name] = typeof f === "function"
      ? async (...args: unknown[]) => { try { return await (f as (...x: unknown[]) => unknown)(...args); } finally { const k = get(); if (k?.on) await k.flush(); } }
      : f;
  }
  return out as T;
}
