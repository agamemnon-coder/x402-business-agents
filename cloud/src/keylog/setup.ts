// A company's approver-key log in Purser Cloud (docs/security/key-transparency.md; the log itself: src/keylog/log.ts).
// Set up per company where its engine is opened (./../engine/hostWorker.ts, and ../engine/node.ts for tests), beside the
// signed audit checkpoints (../engine/checkpoints.ts), with no new secret:
//
//   the key        derived from the Worker secret PURSER_CLOUD_CHECKPOINT_KEY and the company's id, with the key log's
//                  own salt (src/keylog/head.ts keyLogSigner): Ed25519 + ML-DSA-65, and the company's blinded log id.
//                  Without the secret the log is off, exactly as the checkpoints are, and the engine is as before.
//                  PURSER_CLOUD_CHECKPOINT_PQ_KEY (26 Dec, optional), where it is set, makes the ML-DSA half, as the
//                  checkpoints': the log is handed over once at the next start, and never back.
//   the store      the log's entries and heads in the company's own SQLite (the Durable Object's), by tenant id.
//   the anchor     the latest head the cloud saw, in D1 (keylog_anchors, one row per company, by tenant id), outside
//                  the company's SQLite: read when the engine opens (the guard's "last seen"), written after each action
//                  that moved it, never lowered. A store cut back below it, or rewritten, is refused (rollback, fork).
//   not accepted   an engine whose company key is not accepted (../engine/companyKeyKept.ts) may hold another company's
//                  keys: its log goes on in its own SQLite, but no owner is told of a key, nothing is published and no
//                  anchor is written until the key is. So a company with no anchor in D1 learns none from it. The keys it
//                  had are logged at the open all the same, before one added meanwhile: only an empty log adopts them. If
//                  it opens again before the key is accepted, the owners then also hear that its log had no anchor.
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
import { handOverHolds, handsOver, headRefusal, logSigners, signTreeHead, type HandOver, type KeyLogSigner, type LogSecrets } from "../../../src/keylog/head.js";
import { adoptActiveKeys, keyLogView, useKeyLog, verifiedKeyLog, type KeyLogAlarm } from "../../../src/keylog/log.js";
import { alarmRules } from "../../../src/lib/securityEvents.js";
import { loadPasskeyMlDsa } from "../../../src/passkey/mlDsa.js";
import { logEvent } from "../log.js";
import { notify } from "../monitor.js";
import { tellEveryOwner, type OwnerNoticeEnv } from "../ownerNotice.js";
import { recordFinding } from "../securityLog.js";
import type { Sql } from "../store.js";
import type { OtherLedger } from "../engine/heldAtOpen.js";
import { publishKeyLogHead } from "./witness.js";

const ANCHORS = "CREATE TABLE IF NOT EXISTS keylog_anchors (tenant_id TEXT PRIMARY KEY, log_id TEXT NOT NULL, size INTEGER NOT NULL, root TEXT NOT NULL, head_json TEXT NOT NULL, alerted INTEGER NOT NULL, at TEXT NOT NULL)";

/**
 * A rotated secret (PURSER_CLOUD_CHECKPOINT_KEY_PREVIOUS or PURSER_CLOUD_CHECKPOINT_PQ_KEY_PREVIOUS set, the old one), or
 * the ML-DSA half's own secret set for the first time: when the latest head was signed by the old log key, the same tree (size and root, nothing else) is signed again with the new one, so the guard, which pins the
 * new key only, goes on verifying it. The entries, their log id and every proof stay as they were; a client that pinned
 * the old keys re-pins (the head names the new key ids), or takes the old keys' own word for them (handOverHolds). Answers
 * that word when it handed over. `seen`: the head D1 last saw; one of the keys before counts only while D1 saw no other.
 */
function handOver(db: DB, tenantId: string, s: ReturnType<typeof logSigners>, next: KeyLogSigner, seen: string | null, now: Date): HandOver | null {
  try {
    db.exec("CREATE TABLE IF NOT EXISTS keylog_heads (tenant_id TEXT NOT NULL, size INTEGER NOT NULL, head_json TEXT NOT NULL, PRIMARY KEY (tenant_id, size))");
    const row = db.prepare("SELECT size, head_json FROM keylog_heads WHERE tenant_id = ? ORDER BY size DESC LIMIT 1").get(tenantId) as { size: number; head_json: string } | undefined;
    if (!row) return null;
    const head = JSON.parse(row.head_json) as unknown, old = handsOver({ refusal: headRefusal }, head, s, next.logId, seen);
    if (!old) return null;
    const h = head as { size: number; root: string };
    db.prepare("UPDATE keylog_heads SET head_json = ? WHERE tenant_id = ? AND size = ?").run(JSON.stringify(signTreeHead(next, h.size, h.root, now.toISOString())), tenantId, row.size);
    logEvent("info", "keylog_key_rotated", { tenant: tenantId, from: old.keyId, to: next.keyId, pq_from: old.pq.keyId, pq_to: next.pq.keyId, size: h.size });
    return handOverHolds.sign(old, next, h, now.toISOString());
  } catch (e) {
    logEvent("error", "keylog_rotation_failed", { tenant: tenantId, error: (e as Error).message.slice(0, 200) });
    return null;
  }
}

export interface CompanyKeyLog {
  on: boolean;
  /** After an action: the witness, the webhook, the anchor, the owners told. Never throws. */
  flush(): Promise<void>;
}

const OFF: CompanyKeyLog = { on: false, flush: async () => undefined };

const short = (s: string) => s.slice(0, 12);

/** What names the stored key log for a finding: its latest head as stored and how many entries it holds. A read that fails says so. */
function keyLogState(db: DB, tenantId: string): Record<string, string | number | null> {
  try {
    const h = db.prepare("SELECT size, head_json FROM keylog_heads WHERE tenant_id = ? ORDER BY size DESC LIMIT 1").get(tenantId) as { size: number; head_json: string } | undefined;
    const n = (db.prepare("SELECT COUNT(*) AS n FROM keylog_entries WHERE tenant_id = ?").get(tenantId) as { n: number }).n;
    return { head_size: h?.size ?? null, head: h?.head_json ?? null, entries: n };
  } catch (e) { return { state: `unreadable: ${(e as Error).message.slice(0, 80)}` }; }
}

/** Sets the company's key log up on its ledger; call before the engine acts. Off without the secret. */
export async function companyKeyLog(a: { db: DB; sql: Sql; tenantId: string; otherLedger: OtherLedger | null; now?: () => Date; notice?: Omit<OwnerNoticeEnv, "sql"> } & LogSecrets): Promise<CompanyKeyLog> {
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
  let signers: ReturnType<typeof logSigners>;
  try {
    signers = logSigners({ ...a, secret: a.secret }, tenantId);
  } catch (e) {
    logEvent("error", "keylog_off_bad_secret", { tenant: tenantId, error: (e as Error).message.slice(0, 200) });
    return OFF;
  }
  const notice: OwnerNoticeEnv = { sql, ...(a.notice ?? {}) };
  await sql.exec(ANCHORS);
  const anchor = await sql.first<{ size: number; root: string; alerted: number; log_id: string; head_json: string }>("SELECT size, root, alerted, log_id, head_json FROM keylog_anchors WHERE tenant_id = ?", [tenantId]);
  // The log id is the one the log started with (kept in D1), so a new secret signs on under the same id.
  const signer = { ...signers.now, logId: anchor?.log_id ?? signers.now.logId };
  const alarms: KeyLogAlarm[] = [];
  let word = handOver(db, tenantId, signers, signer, anchor?.head_json ?? null, now());
  const rotated = word !== null;
  useKeyLog(db, { tenantId, logId: signer.logId, pinned: signer, signer, lastSeen: anchor ? { size: anchor.size, root: anchor.root } : null, onAlarm: (x) => alarms.push(x) });
  let published = anchor?.size ?? 0;
  let alerted = anchor?.alerted ?? 0;
  // What a flush is telling now, so another action's flush neither waits for its mails nor tells the owners again.
  let telling = alerted;
  const stored = (db.prepare("SELECT COUNT(*) AS n FROM keylog_entries WHERE tenant_id = ?").get(tenantId) as { n: number }).n;
  if (!anchor && stored === 0) {
    // First use: the keys as they stand, logged once (and told to every owner by the first flush that may, as key events).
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

  let republish = rotated, tellRotated = rotated;
  const flush = async (): Promise<void> => {
    // An engine not accepted: its alarms wait too, as they may name another company's keys (companyKeyKept says why).
    // Asked every time, as every flush writes the anchor.
    if (await a.otherLedger?.()) return;
    if (tellRotated) {
      tellRotated = false;
      await tell("keylog.key_rotated", { key_id: signer.keyId, pq_key_id: signer.pq.keyId, note: "the key log's signing key changed with the Worker secret: clients that pinned the old keys pin the new ones, or take them from the hand-over the old keys signed (the webhook keylog.head)" });
    }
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
            await notify(sql, tenantId, "keylog.head", { log: head.log, size: String(head.size), root: head.root, ts: head.ts, key_id: head.key_id, pq_key_id: head.pq_key_id, sig: head.sig, ...(word ? { hand_over: JSON.stringify(word) } : {}) }, now(), notice.outbound, notice.retryDelayMs);
            word = null;
          } catch (e) { logEvent("warn", "keylog_head_not_published", { tenant: tenantId, error: (e as Error).message.slice(0, 200) }); }
          published = head.size;
        }
        const from = telling, mine = v.log.entries.length > from;
        telling = Math.max(telling, v.log.entries.length);
        for (const e of v.log.entries.slice(from)) {
          await tell("approval_key.logged", { event: e.event, seq: String(e.seq), credential: short(e.credential_id), fingerprint: e.fingerprint.slice(0, 16).toUpperCase(), algorithm: e.algorithm,
            authorised: e.authorised_by.kind === "operator" ? `operator: ${e.authorised_by.how}` : e.authorised_by.kind, not_before: e.not_before ?? null });
        }
        if (mine) alerted = Math.max(alerted, v.log.entries.length);
        // Every revocation the log holds, kept outside the engine (P07-023); a row once written is never removed.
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
    // A standing finding (22 Dec 2026): the same alarm over the same stored log (its latest head, its entries) is raised,
    // and told to the owners, when it first appears and once a day after; a changed head or a new kind at once.
    const stood = alarms.length ? keyLogState(db, tenantId) : null;
    for (const x of alarms.splice(0)) {
      let raised = true;
      try {
        raised = (await recordFinding(sql, { tenant: tenantId, what: `keylog_${x.kind}`, key: { detail: x.detail.slice(0, 300), ...(stood ?? { state: "unread" }) },
          event: { kind: "integrity.alarm", tenant: tenantId, actor: "purser", detail: { what: `keylog_${x.kind}`, detail: x.detail.slice(0, 300) } } }, now(), alarmRules(undefined))).raised;
      } catch (e) { logEvent("error", "keylog_alarm_not_recorded", { tenant: tenantId, kind: x.kind, error: (e as Error).message.slice(0, 200) }); }
      if (raised) await tell("keylog.alarm", { kind: x.kind, detail: x.detail.slice(0, 300) });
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
