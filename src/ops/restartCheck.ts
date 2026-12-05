// The restart plan's checks, as code (5 Dec; control B2). The plan written after the container restart of 1 to 2
// November (check the ledger, keys and code; restart the runner; npm run verify; tell the CFO the last step; re-propose
// anything that expired, never force) did by hand what this reads from a ledger before a runner starts on it again:
//   - the audit chain is whole from its genesis and every sealed text beside it is intact or recorded as erased;
//   - the last step: the last audit row (what to tell the CFO);
//   - the money actions interrupted mid-way: STARTED steps in money_steps, which the runner resumes by their keys on start
//     (src/policy/saga.ts), never by sending again;
//   - proposals that were waiting and have expired since: to propose again, never to force through.
// Ready means the first holds; the rest is what a person reads before starting. It reads only.

import { verifyErasables } from "../audit/erasable.js";
import { verifyAuditChain } from "../audit/log.js";
import type { DB } from "../db/open.js";

export interface RestartCheck {
  ready: boolean;
  problems: string[];
  chain: { rows: number; head: string } | null;
  last_step: { seq: number; ts: string; event: string } | null;
  interrupted: { action_id: string; step: string; key: string }[];
  to_propose_again: { id: string; expired_at: string }[];
}

const has = (db: DB, table: string) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table));

export function restartCheck(db: DB, now: Date): RestartCheck {
  const problems: string[] = [];
  const chain = verifyAuditChain(db);
  if (!chain.ok) problems.push(`the audit chain breaks at row ${chain.seq}: ${chain.reason}`);
  const er = verifyErasables(db);
  if (!er.ok) problems.push(`${er.problems.length} sealed text(s) beside the chain are tampered or missing`);
  const last = db.prepare("SELECT seq, ts, event FROM audit_log ORDER BY seq DESC LIMIT 1").get() as { seq: number; ts: string; event: string } | undefined;
  const interrupted = has(db, "money_steps") ? db.prepare("SELECT action_id, step, key FROM money_steps WHERE status = 'STARTED' ORDER BY action_id, n").all() as RestartCheck["interrupted"] : [];
  const to_propose_again = has(db, "proposals")
    ? (db.prepare("SELECT proposal_id AS id, expires_at FROM proposals WHERE status = 'PENDING_APPROVAL' ORDER BY expires_at").all() as { id: string; expires_at: string }[])
      .filter((p) => Date.parse(p.expires_at) <= now.getTime()).map((p) => ({ id: p.id, expired_at: p.expires_at }))
    : [];
  return { ready: problems.length === 0, problems, chain: chain.ok ? { rows: chain.rows, head: chain.head } : null, last_step: last ?? null, interrupted, to_propose_again };
}
