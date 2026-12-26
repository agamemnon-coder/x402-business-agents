// What of a company's approval log stands in D1, and what anybody may read of it who was given the log's id
// (docs/security/approval-log.md): signed heads and blinded leaves. The log's own code stays in the engine (./setup.ts);
// the cloud's front Worker loads only this.

import type { ApprovalHead } from "../../../src/approvallog/log.js";
import type { Sql } from "../store.js";

export const APPROVAL_LOG_TABLES = `CREATE TABLE IF NOT EXISTS approval_log_anchors (tenant_id TEXT PRIMARY KEY, log_id TEXT NOT NULL UNIQUE, size INTEGER NOT NULL, root TEXT NOT NULL, head_json TEXT NOT NULL, keys_json TEXT NOT NULL, at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS approval_log_leaves (tenant_id TEXT NOT NULL, i INTEGER NOT NULL, leaf TEXT NOT NULL, PRIMARY KEY (tenant_id, i))`;
export interface PublicApprovalLog { log: string; public_keys: { ed25519: string; ml_dsa_65: string }; head: ApprovalHead; /** Blinded leaves from `from` on, in log order. */ from: number; leaves: string[]; next: number | null }

/** One company's log as an outsider reads it who was given its id: the signed head and the blinded leaves. Names no company. */
export async function publicApprovalLog(sql: Sql, logId: string, from: number, limit = 1_000): Promise<PublicApprovalLog | null> {
  await sql.exec(APPROVAL_LOG_TABLES);
  const a = await sql.first<{ tenant_id: string; head_json: string; keys_json: string }>("SELECT tenant_id, head_json, keys_json FROM approval_log_anchors WHERE log_id = ?", [logId]);
  if (!a) return null;
  const head = JSON.parse(a.head_json) as ApprovalHead;
  const leaves = (await sql.all<{ leaf: string }>("SELECT leaf FROM approval_log_leaves WHERE tenant_id = ? AND i >= ? AND i < ? ORDER BY i LIMIT ?", [a.tenant_id, from, head.size, limit])).map((r) => r.leaf);
  const next = from + leaves.length;
  return { log: logId, public_keys: JSON.parse(a.keys_json) as PublicApprovalLog["public_keys"], head, from, leaves, next: leaves.length && next < head.size ? next : null };
}
