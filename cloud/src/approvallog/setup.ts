// A company's approval log in Purser Cloud (docs/security/approval-log.md; the log itself: src/approvallog/log.ts). Set up
// where the company's engine is opened, beside the key log (../keylog/setup.ts), with no new secret:
//
//   the key      derived from the Worker secret PURSER_CLOUD_CHECKPOINT_KEY and the company's id, with this log's own
//                salt: Ed25519 + ML-DSA-65, and a blinded log id of its own. Without the secret the log is off.
//   the store    the entries and their keys in the company's own SQLite; in D1 the head last seen (approval_log_anchors)
//                and the blinded leaves (approval_log_leaves): what anybody may read who holds the log's id
//                (./public.ts), and what a copy of the engine cut back or rewritten is held against.
//   after an     (flush) the decisions the audit log holds since are logged, the new leaves and head go to D1, the head
//   action       to the company's signed webhook (approval_log.head), and an alarm to every owner (approval_log.alarm).
//   never in     the action is over by then: a payment was made or refused without this log. An answer waits for it at
//   the way      most FLUSH_MS; it goes on by itself, never throws, and what it missed it does the next time.
//
// An engine whose company key is not accepted (../engine/companyKeyKept.ts) may hold another company's decisions:
// nothing of it is logged or published until the key is.

import { loadPq } from "../../../src/audit/pq.js";
import type { DB } from "../../../src/db/open.js";
import { APPROVAL_LOG_SALT, approvalHeads, CATCH_UP_MAX, catchUpApprovalLog, publishedApprovals, useApprovalLog, type ApprovalLogAlarm } from "../../../src/approvallog/log.js";
import { keyLogSigner, type KeyLogSigner } from "../../../src/keylog/head.js";
import { alarmRules } from "../../../src/lib/securityEvents.js";
import type { OtherLedger } from "../engine/heldAtOpen.js";
import type { CompanyKeyLog } from "../keylog/setup.js";
import { logEvent } from "../log.js";
import { notify } from "../monitor.js";
import { tellEveryOwner, type OwnerNoticeEnv } from "../ownerNotice.js";
import { recordFinding } from "../securityLog.js";
import type { Sql } from "../store.js";
import { APPROVAL_LOG_TABLES } from "./public.js";

/** The longest an action's answer waits for the log. */
export const FLUSH_MS = 2_000;

const OFF: CompanyKeyLog = { on: false, flush: async () => undefined };

/** The head signed by the previous secret's key, signed again over the same tree with the new one; as the key log's (../keylog/setup.ts). */
function handOver(db: DB, tenantId: string, old: KeyLogSigner, next: KeyLogSigner, now: Date): boolean {
  let row: { size: number; head_json: string } | undefined;
  try { row = db.prepare("SELECT size, head_json FROM approval_log_heads WHERE tenant_id = ? ORDER BY size DESC LIMIT 1").get(tenantId) as typeof row; } catch { return false; /* no log yet */ }
  if (!row) return false;
  try {
    const head = JSON.parse(row.head_json) as { size: number; root: string };
    if (approvalHeads.refusal(head, next, next.logId) === null || approvalHeads.refusal(head, old, old.logId) !== null) return false;
    db.prepare("UPDATE approval_log_heads SET head_json = ? WHERE tenant_id = ? AND size = ?").run(JSON.stringify(approvalHeads.sign(next, head.size, head.root, now.toISOString())), tenantId, row.size);
    logEvent("info", "approval_log_key_rotated", { tenant: tenantId, from: old.keyId, to: next.keyId, size: head.size });
    return true;
  } catch (e) {
    logEvent("error", "approval_log_rotation_failed", { tenant: tenantId, error: (e as Error).message.slice(0, 200) });
    return false;
  }
}

/** Sets the company's approval log up on its ledger. Off without the secret, or when it cannot be set up: that never stops the engine. */
export async function companyApprovalLog(a: { db: DB; sql: Sql; tenantId: string; secret: string | undefined; previousSecret?: string | undefined; otherLedger: OtherLedger | null; now?: () => Date; notice?: Omit<OwnerNoticeEnv, "sql"> }): Promise<CompanyKeyLog> {
  const { db, sql, tenantId } = a, now = a.now ?? (() => new Date());
  if (!a.secret) return OFF;
  const alarms: ApprovalLogAlarm[] = [];
  let signer: KeyLogSigner, published: number, again: boolean;
  try {
    if (!(await loadPq())) throw new Error("the ML-DSA-65 code did not load");
    const derived = keyLogSigner(a.secret, tenantId, undefined, APPROVAL_LOG_SALT);
    await sql.exec(APPROVAL_LOG_TABLES);
    const anchor = await sql.first<{ size: number; root: string; log_id: string }>("SELECT size, root, log_id FROM approval_log_anchors WHERE tenant_id = ?", [tenantId]);
    // The log keeps the id it started with, so a new secret signs on under it.
    signer = { ...derived, logId: anchor?.log_id ?? derived.logId };
    again = !!a.previousSecret && handOver(db, tenantId, { ...keyLogSigner(a.previousSecret, tenantId, "PURSER_CLOUD_CHECKPOINT_KEY_PREVIOUS", APPROVAL_LOG_SALT), logId: signer.logId }, signer, now());
    useApprovalLog(db, { tenantId, logId: signer.logId, pinned: signer, signer, lastSeen: anchor ? { size: anchor.size, root: anchor.root } : null, onAlarm: (x) => alarms.push(x) });
    published = anchor?.size ?? 0;
  } catch (e) {
    logEvent("error", "approval_log_off", { tenant: tenantId, error: (e as Error).message.slice(0, 200) });
    return OFF;
  }
  const notice: OwnerNoticeEnv = { sql, ...(a.notice ?? {}) };

  const publish = async (): Promise<void> => {
    const p = publishedApprovals(db, published, again);
    if (!p) return;
    const { head, leaves } = p;
    // The leaves with the head over them, or neither. A head is never lowered, and a leaf once there never changes.
    await sql.batch([
      { sql: "INSERT INTO approval_log_leaves (tenant_id, i, leaf) SELECT ?, ? + j.key, j.value FROM json_each(?) AS j WHERE true ON CONFLICT (tenant_id, i) DO NOTHING", params: [tenantId, published, JSON.stringify(leaves)] },
      { sql: `INSERT INTO approval_log_anchors (tenant_id, log_id, size, root, head_json, keys_json, at) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(tenant_id) DO UPDATE SET size = excluded.size, root = excluded.root, head_json = excluded.head_json, keys_json = excluded.keys_json, at = excluded.at WHERE excluded.size >= approval_log_anchors.size`,
      params: [tenantId, signer.logId, head.size, head.root, JSON.stringify(head), JSON.stringify({ ed25519: signer.publicKey, ml_dsa_65: signer.pqPublicKey }), now().toISOString()] },
    ]);
    published = head.size;
    again = false;
    await notify(sql, tenantId, "approval_log.head", { log: head.log, size: String(head.size), root: head.root, ts: head.ts, key_id: head.key_id, pq_key_id: head.pq_key_id, sig: head.sig }, now(), notice.outbound, notice.retryDelayMs)
      .catch((e: unknown) => logEvent("warn", "approval_log_head_not_sent", { tenant: tenantId, error: String((e as Error)?.message ?? e).slice(0, 200) }));
  };
  // Whether something may still have to go out. With nothing new the whole log is not hashed again after each action.
  let owed = true;
  /** Alarms raised, and not told to anybody yet. */
  const untold = new WeakSet<ApprovalLogAlarm>();
  const once = async (): Promise<void> => {
    try {
      if (await a.otherLedger?.()) return;
      for (let n = CATCH_UP_MAX; n === CATCH_UP_MAX;) { n = catchUpApprovalLog(db, now()); if (n > 0) owed = true; }
      if (owed) { await publish(); owed = false; }
    } catch (e) {
      logEvent("error", "approval_log_flush_failed", { tenant: tenantId, error: (e as Error).message.slice(0, 200) });
    }
    for (const x of alarms.splice(0)) {
      const detail = { kind: x.kind, detail: x.detail.slice(0, 300) };
      let raised = true;
      try {
        if (!untold.has(x)) raised = (await recordFinding(sql, { tenant: tenantId, what: `approval_log_${x.kind}`, key: detail,
          event: { kind: "integrity.alarm", tenant: tenantId, actor: "purser", detail: { what: `approval_log_${x.kind}`, detail: detail.detail } } }, now(), alarmRules(undefined))).raised;
      } catch (e) { logEvent("error", "approval_log_alarm_not_recorded", { tenant: tenantId, kind: x.kind, error: (e as Error).message.slice(0, 200) }); }
      if (!raised) continue;
      let told = false;
      try { told = !!(await tellEveryOwner(notice, tenantId, { kind: "approval_log.alarm", actor: "purser", detail, hook: "security.approval_log_alarm", deciders: true }, now())).recorded; } catch { /* said below */ }
      if (told) continue;
      // Told after the next action: an unsigned approval is found only once.
      untold.add(x);
      alarms.push(x);
      logEvent("error", "approval_log_alarm_not_told", { tenant: tenantId, kind: x.kind });
    }
  };
  // One at a time, in order; whoever asks waits for its own turn, and no longer than FLUSH_MS.
  let turn: Promise<void> = Promise.resolve();
  const flush = async (): Promise<void> => {
    turn = turn.then(once);
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([turn, new Promise<void>((done) => { timer = setTimeout(done, FLUSH_MS); })]);
    clearTimeout(timer);
  };
  await flush();
  return { on: true, flush };
}

/** Two logs flushed after each action as one: the key log first, as before; the approval log after it. */
export const bothLogs = (keys: CompanyKeyLog, approvals: CompanyKeyLog): CompanyKeyLog =>
  ({ on: keys.on || approvals.on, flush: async () => { try { if (keys.on) await keys.flush(); } finally { if (approvals.on) await approvals.flush(); } } });
