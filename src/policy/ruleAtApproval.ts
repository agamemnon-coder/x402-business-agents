// What an approval needed when it was given: how many people, and whether the post-quantum key beside the passkey
// (src/passkey/pqLegGuard.ts reads its two settings at this place). The execution guard asks today's policy, which is
// right before money moves; a payment's dossier (src/dossier/dossier.ts) also asks about payments that ran long ago, and
// there today's policy called an honest one invalid: the CFO signed EUR 3,000.00 alone, it was paid, and four eyes from
// EUR 1,000.00 was set a month later (found 24 Dec 2026). So for a payment that has begun the dossier reads the rules as
// they were: the policy version in force at the approval, and what the payee had been paid by then.
//
// Taken from the audit log, not from the rows beside it: the approval's own audit row names the version, the last
// policy.version row before it is that version, and its rules still hash to what that row recorded. Where one of these
// does not hold (a version swapped or taken off, rules rewritten) the rules of then cannot be established, and the answer
// says so: today's policy, which may be looser, never decides in their place, since neither row beside the log is
// hash-chained. Only an approval from before versions were kept, by its audit row and by no version recorded before it, is
// judged by today's policy, as the guard does. The execution guard never uses this file.

import type { DB } from "../db/open.js";
import { WITHIN_LIMIT } from "../lib/aloneRule.js";
import { paidBefore, type Paid } from "./secondKey.js";
import { policyAt, policySha } from "./versions.js";

export interface RuleAtApproval {
  /** When it was approved, and that approval's row in the audit log. */
  at: Date;
  seq: number;
  /** The policy in force then; "" for a rule that did not exist yet. */
  value: (key: string) => string;
  /** What had been paid by then. */
  paid: Paid[];
}

interface LogRow { seq: number; ts: string; subject: string; payload_json: string }
const said = (r: LogRow | undefined, key: string): unknown => { try { return r ? (JSON.parse(r.payload_json) as Record<string, unknown>)[key] : undefined; } catch { return undefined; } };

/**
 * The rules `proposalId` was approved under; null for an approval from before policy versions were kept; or, in words,
 * why the audit log does not say which they were without a doubt.
 */
export function ruleAtApproval(db: DB, proposalId: string): RuleAtApproval | string | null {
  const a = db.prepare("SELECT created_at, policy_version FROM approvals WHERE proposal_id = ? AND decision = 'APPROVED'").get(proposalId) as { created_at: string; policy_version: number | null } | undefined;
  const unsure = (why: string) => `${proposalId}: the rules it was approved under cannot be established (${why})`;
  const row = db.prepare("SELECT seq, ts, subject, payload_json FROM audit_log WHERE event IN ('proposal.approved', ?) AND subject = ? ORDER BY seq LIMIT 1").get(WITHIN_LIMIT, proposalId) as LogRow | undefined;
  if (!a || !row) return unsure("the audit log has no row of its approval");
  const inForce = db.prepare("SELECT seq, ts, subject, payload_json FROM audit_log WHERE event = 'policy.version' AND seq < ? ORDER BY seq DESC LIMIT 1").get(row.seq) as LogRow | undefined;
  const named = said(row, "policy_version") ?? null;
  if (named === null && a.policy_version === null && !inForce) return null;
  if (row.ts !== a.created_at || a.policy_version === null || named !== a.policy_version) return unsure("the approval and its row in the audit log do not name the same moment and policy version");
  const version = policyAt(db, a.policy_version);
  if (!version || inForce?.subject !== `v${a.policy_version}` || said(inForce, "sha256") !== policySha(version.values)) return unsure(`policy version ${a.policy_version} is not the one the audit log recorded before it`);
  // Everything paid counts but what was plainly paid afterwards.
  const after = new Set((db.prepare("SELECT subject FROM audit_log WHERE event = 'proposal.executed' AND seq > ?").all(row.seq) as { subject: string }[]).map((r) => r.subject));
  return {
    at: new Date(a.created_at), seq: row.seq, value: (key) => version.values[key] ?? "",
    paid: paidBefore(db).filter((x) => x.first_at <= a.created_at && !after.has(String((x as { proposal_id?: unknown }).proposal_id))),
  };
}
