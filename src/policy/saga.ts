// Money actions as an explicit state machine with a step log (backend review B2).
//
//   proposed → approved → executing (step n) → settled | failed | cancelled
//                 ↓ refused before it began (the EUR floor, a hold, changed terms: execution.blocked)
//              blocked → cancelled (it expires, or a person closes it: NEEDS_REAPPROVAL)
//
// The first part is the proposal's own lifecycle (src/policy/approvals.ts). Blocked is derived, not stored: the
// proposal stays APPROVED, with an execution.blocked row (src/policy/blocked.ts, outside audit 2.1); it is shown as
// BLOCKED_NEEDS_REVIEW, raises approved_blocked on /health, and a restart does not run it again. While it executes, each outside call is a
// step in money_steps: STARTED with its idempotency key before the call, DONE with the answer after it (an outbox).
// When the process dies, `resumeInterrupted` on the next start finds every action still EXECUTING and runs its
// executor again; the executor skips DONE steps and resolves a STARTED one by its key at the outside service (a
// conversion or transfer by its request_id, a Metal pull by its payment id), so nothing is ever done twice.

import { originJson } from "../provenance/origin.js";
import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { closeAsStale, resuming } from "./approvals.js";
import { BLOCKED_STATUS, blockedApprovals } from "./blocked.js";

export type MoneyState = "proposed" | "approved" | "blocked" | "executing" | "settled" | "failed" | "cancelled";

/**
 * A point where a test may stop the process (chaos tests only; in a live run nothing is set and this does nothing).
 * The test sets `chaos.at` in its own worker process; the code never reads it from the environment or a request.
 */
export const chaos: { at: ((point: string) => void | Promise<void>) | null } = { at: null };
export async function checkpoint(point: string): Promise<void> {
  if (chaos.at) await chaos.at(point);
}

export function stepDone<T>(db: DB, actionId: string, step: string): T | null {
  const r = db.prepare("SELECT detail_json FROM money_steps WHERE action_id = ? AND step = ? AND status = 'DONE'").get(actionId, step) as { detail_json: string | null } | undefined;
  return r ? (JSON.parse(r.detail_json ?? "null") as T) : null;
}

export function startStep(db: DB, actionId: string, n: number, step: string, key: string, now = new Date()): void {
  db.prepare("INSERT INTO money_steps (action_id, n, step, key, status, updated_at, origin_json) VALUES (?, ?, ?, ?, 'STARTED', ?, ?) ON CONFLICT(action_id, step) DO NOTHING")
    .run(actionId, n, step, key, now.toISOString(), originJson());
}

export function finishStep(db: DB, actionId: string, step: string, detail: unknown, now = new Date()): void {
  db.prepare("UPDATE money_steps SET status = 'DONE', detail_json = ?, updated_at = ? WHERE action_id = ? AND step = ?").run(JSON.stringify(detail), now.toISOString(), actionId, step);
}

/**
 * Runs one step at most once: a DONE step returns what it recorded; otherwise the step is marked STARTED (with its
 * key) and `run` is called; on a retry (`retry` true) it must look the key up at the outside service before calling.
 */
export async function step<T>(db: DB, actionId: string, n: number, name: string, key: string, run: (retry: boolean) => Promise<T>, now = () => new Date(), final: (out: T) => boolean = () => true): Promise<T> {
  const done = stepDone<T>(db, actionId, name);
  if (done !== null) return done;
  // STARTED before this run: the call may have reached the outside service before the crash, so `run` looks first.
  const retry = !!db.prepare("SELECT 1 FROM money_steps WHERE action_id = ? AND step = ?").get(actionId, name);
  startStep(db, actionId, n, name, key, now());
  await checkpoint(`${name}:before`);
  const out = await run(retry);
  await checkpoint(`${name}:after-call`);
  // An outcome that is not final (a refund refused for now) leaves the step open, so a later run tries it again.
  if (final(out)) finishStep(db, actionId, name, out, now());
  await checkpoint(`${name}:after`);
  return out;
}

const hasTable = (db: DB, name: string) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name);

/**
 * Anything that says this payment may have reached the bank: a money step (STARTED before each outside call), a
 * payout row under its request id, a conversion or a quote used under its conversion's request id, or a line of a batch
 * (an Airwallex batch transfer writes its lines' payout rows and sends them with no step of the line's own; money-path
 * review of 18 Dec). Terms that cannot be read count as a record: nothing is closed on a guess.
 */
function outsideRecord(db: DB, proposalId: string): boolean {
  if (db.prepare("SELECT 1 FROM money_steps WHERE action_id = ? LIMIT 1").get(proposalId)) return true;
  if (hasTable(db, "batch_lines") && db.prepare("SELECT 1 FROM batch_lines WHERE proposal_id = ? LIMIT 1").get(proposalId)) return true;
  let t: { transfer_request_id?: unknown; conversion?: { request_id?: unknown } | null };
  try {
    t = JSON.parse((db.prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(proposalId) as { terms_json: string }).terms_json) as typeof t;
  } catch { return true; }
  if (typeof t.transfer_request_id !== "string") return true;
  if (hasTable(db, "transfers") && db.prepare("SELECT 1 FROM transfers WHERE request_id = ?").get(t.transfer_request_id)) return true;
  const conv = t.conversion?.request_id;
  if (conv !== undefined && typeof conv !== "string") return true;
  if (typeof conv === "string") {
    if (hasTable(db, "fx_conversions") && db.prepare("SELECT 1 FROM fx_conversions WHERE request_id = ?").get(conv)) return true;
    if (hasTable(db, "fx_quotes") && db.prepare("SELECT 1 FROM fx_quotes WHERE used_by_conversion = ?").get(conv)) return true;
  }
  return false;
}

/**
 * A restart's resume whose executor refused before any money step started (chaos R2446, 18 Dec): the process died
 * after the payment went EXECUTING and before its first step, and on the restart its preconditions no longer hold (the
 * EUR floor, an expired quote, a hold). Nothing was sent: every outside call is a step, STARTED before the call. Before
 * this it stayed EXECUTING with no alarm, refused again at each start. Now it is closed as NEEDS_REAPPROVAL (a new
 * proposal and a new signature are needed), with the reason, and what it held is freed. Only on a resume, only while
 * still EXECUTING, and never once any outside record exists for it (outsideRecord: a step, a payout row, a conversion,
 * a used quote, a line of a batch); such a payment may have reached the bank, so it is resolved or settled by its
 * batch, never closed here. The refusal is thrown on unchanged. Returns `begin`'s value.
 */
export function closedIfRefusedBeforeAnyStep<T>(db: DB, proposalId: string, begin: () => T, now = new Date()): T {
  try {
    return begin();
  } catch (e) {
    if (resuming.has(db, proposalId) && !outsideRecord(db, proposalId)) {
      db.transaction(() => {
        if (!closeAsStale(db, proposalId, { error: (e as Error).message, stopped: "on resume, before any money step" }, { resuming: true }, now)) return;
        db.prepare("UPDATE payout_reservations SET status = 'RELEASED', updated_at = ? WHERE proposal_id = ? AND status = 'HELD'").run(now.toISOString(), proposalId);
      }).immediate();
    }
    throw e;
  }
}

const STATE: Record<string, MoneyState> = {
  PENDING_APPROVAL: "proposed", APPROVED: "approved", EXECUTING: "executing", EXECUTED: "settled", FAILED: "failed",
  REJECTED: "cancelled", EXPIRED: "cancelled", SUPERSEDED: "cancelled", NEEDS_REAPPROVAL: "cancelled",
};

/** Where a money action stands: its state, and while it executes the step it is on. */
export function moneyActionState(db: DB, proposalId: string, now = new Date()): { state: MoneyState; step: { n: number; name: string; status: string } | null; steps: { n: number; name: string; status: string }[] } {
  const p = db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(proposalId) as { status: string } | undefined;
  if (!p) throw new Error(`no proposal ${proposalId}`);
  const steps = (db.prepare("SELECT n, step AS name, status FROM money_steps WHERE action_id = ? ORDER BY n, step").all(proposalId) as { n: number; name: string; status: string }[]);
  const state = p.status === "APPROVED" && blockedApprovals(db, now).some((b) => b.proposal_id === proposalId) ? "blocked" : STATE[p.status] ?? "failed";
  const open = steps.find((s) => s.status === "STARTED") ?? steps.at(-1) ?? null;
  return { state, step: state === "executing" ? open : null, steps };
}

/**
 * On start: every action a crash left EXECUTING is run again by its executor, which resumes after its last DONE
 * step. Returns what happened to each, for the log.
 *
 * `held` (Purser Cloud's engine, src/engine/host.ts resume): why an APPROVED action is not to be begun now, or null.
 * One it names is left as it is and not listed: an approval held on purpose for its Pay step, one in its cancel window,
 * a line of a signed batch. An action EXECUTING is always finished. The runner passes none, so it runs as before.
 */
export async function resumeInterrupted(db: DB, run: (db: DB, proposalId: string) => Promise<void>, now = new Date(), held?: (proposalId: string) => string | null): Promise<{ id: string; outcome: string }[]> {
  const ids = (db.prepare("SELECT proposal_id FROM proposals WHERE status = 'EXECUTING' ORDER BY proposal_id").all() as { proposal_id: string }[]).map((r) => r.proposal_id);
  const out: { id: string; outcome: string }[] = [];
  for (const id of ids) {
    audit(db, "system", "proposal.resumed", id, { after: "a restart; the executor resumes after its last finished step" }, now);
    resuming.add(db, id);
    try {
      await run(db, id);
      out.push({ id, outcome: (db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(id) as { status: string }).status });
    } catch (e) {
      out.push({ id, outcome: `error: ${(e as Error).message}` });
    } finally {
      resuming.delete(db, id);
    }
  }
  // Approved, but the process died before the executor began (dry-6: killed right after the CFO's Face ID). Its
  // executor starts it as usual, with every check it makes (hash, approval, expiry, quote): a late one runs nothing.
  const approved = (db.prepare("SELECT proposal_id FROM proposals WHERE status = 'APPROVED' ORDER BY proposal_id").all() as { proposal_id: string }[]).map((r) => r.proposal_id);
  // Outside audit 2.1: one its executor already refused (execution.blocked: the EUR floor, a hold, changed terms) is not
  // tried again at each start; it stays blocked, on the dashboard and in /health, until it expires or a person closes it.
  const blocked = new Map(blockedApprovals(db, now).map((b) => [b.proposal_id, b]));
  for (const id of approved) {
    if (held?.(id)) continue;
    const b = blocked.get(id);
    if (b) {
      out.push({ id, outcome: `${BLOCKED_STATUS}: ${b.reason} (since ${b.since}); not tried again, a person decides` });
      continue;
    }
    audit(db, "system", "proposal.resumed", id, { after: "a restart; approved, but its execution had not begun" }, now);
    try {
      await run(db, id);
      out.push({ id, outcome: (db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(id) as { status: string }).status });
    } catch (e) {
      out.push({ id, outcome: `error: ${(e as Error).message}` });
    }
  }
  return out;
}
