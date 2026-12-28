// 4.2 Pause one agent with Face ID. The CFO stops one agent instead of all (the emergency stop stays for all). An
// approved pause does three things: Purser refuses the agent's payments before signing (src/policy/rules.ts), its card
// is set to inactive at Airwallex (src/policy/cards.ts), and its Metal mandate is revoked on chain, so even a signed
// payment would be refused there. Resuming re-grants spending power: it is a mandate change, so it takes four eyes
// when the CFO has that on (src/policy/fourEyes.ts), and the chain is restored before Purser lets the agent sign again.
//
// Order, so that a failure always leaves the agent stopped:
//   pause:  the switch goes on first (nothing signs from that moment), then the mandate is revoked on chain;
//   resume: the mandate is restored on chain first, then the switch goes off. A failed restore leaves it paused, and a
//           mandate bound by a resume that then did not go through is revoked again (24 Dec 2026), also when the runner
//           died in between and the restart is refused. One whose answer was lost is an alarm until the chain is read.

import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { applyPolicyChanges, checkChanges, type PolicyChangeTerms } from "../executors/policyChange.js";
import { beginExecution, finishExecution, resuming } from "./approvals.js";
import { alarmLiftRefusal } from "./alarmPause.js";
import { stopLiftRefusal } from "./emergencyStop.js";
import { personStopLiftRefusal } from "./personStop.js";
import { fromCents, toCents } from "../lib/money.js";
import type { Agent } from "../config/policy.js";

export { paused } from "./rules.js";

/**
 * The chain side of a pause. Revoke: the agent's bound mandate. Resume: Metal cannot replace a revoked mandate, only
 * bind a fresh one, whose spend starts at nothing (tested on testnet, 31 October); so the fresh one gets the same cap
 * and what was left of the budget, and the agent's lifetime limit on chain stays what it was.
 */
export interface PauseChain {
  revoke(agent: string): Promise<{ tx: string | null; credential_hash: string }>;
  /** `bound: false`: the old mandate was still bound (its revoke never happened), so nothing new was bound. */
  resume(agent: string): Promise<{ tx: string | null; credential_hash: string; spent_before?: string; budget?: string; bound?: boolean }>;
  /** Read only: the mandate a resume bound, with what the agent had spent before it; null when none is bound. Without it, a lost answer stays an alarm. */
  look?(agent: string): Promise<{ credential_hash: string; spent_before: string; budget: string } | null>;
}

/** A resume that failed before it asked the chain to bind anything: what the chain has is known, so no alarm. */
export class NothingAsked extends Error {}

/** After this long, a bind whose answer was lost and that the chain does not show will not land any more. */
const LATE_BIND_MS = 30 * 60_000;

/**
 * The mandate a pause revoked, among an agent's credentials: the revoked one bound last. A rebalance revokes its
 * predecessor too, but that one was bound earlier. Used when a retried revoke finds the first try already landed.
 */
export function latestRevoked<T extends { bound: boolean; revoked: boolean; boundBlock: bigint }>(all: T[]): T | null {
  return all.filter((x) => x.bound && x.revoked).sort((a, b) => (a.boundBlock < b.boundBlock ? 1 : a.boundBlock > b.boundBlock ? -1 : 0))[0] ?? null;
}

/** Seconds a resumed mandate may live: the revoked one's own expiry, never longer; an expired one is not revived. */
export function resumeExpiresIn(expiry: number, nowSeconds = Math.floor(Date.now() / 1000)): number {
  const left = expiry - nowSeconds;
  if (left <= 60) throw new Error("the paused mandate has expired (or expires within a minute); resuming would revive it, so a new mandate needs its own approval");
  return left;
}

/**
 * Agents paused in Purser whose mandate is not revoked on chain: a failed or interrupted revoke since that pause, or a
 * resume that bound a fresh mandate and then did not go through. Not while that resume still runs: its switch comes next.
 */
export function pausesNotRevoked(db: DB): string[] {
  const rows = db.prepare("SELECT key FROM settings WHERE key LIKE 'pause.%' AND value = 'on' ORDER BY key").all() as { key: string }[];
  const last = (sql: string, subject: string) => (db.prepare(`SELECT MAX(seq) AS s FROM audit_log WHERE ${sql} AND subject = ?`).get(subject) as { s: number | null }).s ?? 0;
  return rows.map((r) => r.key).filter((key) => {
    const live = Math.max(last("event = 'policy.changed'", key),
      last("event = 'mandate.resumed' AND NOT EXISTS (SELECT 1 FROM proposals p WHERE p.proposal_id = json_extract(payload_json, '$.proposal_id') AND p.status = 'EXECUTING')", agentOf(key)));
    return last("event = 'mandate.revoked'", agentOf(key)) <= live;
  }).map(agentOf);
}

const agentOf = (key: string) => key.slice("pause.".length);

/**
 * Agents paused in Purser whose resume may have bound a mandate nobody recorded: the chain's answer was lost, or the
 * runner died while it was asked. Never revoked blindly: what was spent before it would be lost, and the agent's
 * lifetime spend counted too low. Over once the sync has read the chain (syncPauses), or a later resume went through.
 */
export function resumesUnknown(db: DB): { agent: string; since: string; proposal_id: string }[] {
  const rows = db.prepare(`SELECT subject, ts, json_extract(payload_json, '$.proposal_id') AS proposal_id FROM audit_log a WHERE event = 'mandate.resume_unknown'
    AND EXISTS (SELECT 1 FROM settings WHERE key = 'pause.' || a.subject AND value = 'on')
    AND NOT EXISTS (SELECT 1 FROM audit_log b WHERE b.seq > a.seq AND b.subject = a.subject AND b.event IN ('mandate.resume_unknown', 'mandate.resumed', 'mandate.resume_not_needed', 'mandate.resume_settled', 'mandate.revoked')) ORDER BY subject`).all() as { subject: string; ts: string; proposal_id: string }[];
  return rows.map((r) => ({ agent: r.subject, since: r.ts, proposal_id: r.proposal_id }));
}

/** The paused agents whose live mandate is the one this resume bound, by its own mandate.resumed rows: none that was revoked or that another resume has taken up since. */
function boundBy(db: DB, proposalId: string): string[] {
  return (db.prepare(`SELECT subject FROM audit_log a WHERE event = 'mandate.resumed' AND json_extract(payload_json, '$.proposal_id') = ?
    AND EXISTS (SELECT 1 FROM settings WHERE key = 'pause.' || a.subject AND value = 'on')
    AND NOT EXISTS (SELECT 1 FROM audit_log b WHERE b.seq > a.seq AND b.subject = a.subject AND b.event IN ('mandate.resumed', 'mandate.revoked')) ORDER BY seq`).all(proposalId) as { subject: string }[]).map((r) => r.subject);
}

/** Whether the chain's answer to this resume of the agent is on record. */
const answered = (db: DB, proposalId: string, agent: string): boolean => !!db.prepare("SELECT 1 FROM audit_log WHERE event IN ('mandate.resumed', 'mandate.resume_not_needed') AND subject = ? AND json_extract(payload_json, '$.proposal_id') = ?").get(agent, proposalId);

/** The agents a policy change resumes. */
const resumedIn = (t: { changes?: { key: string; to: string }[] }): string[] => (t.changes ?? []).filter((c) => c.key.startsWith("pause.") && c.to !== "on").map((c) => agentOf(c.key));

/** The credential hash the agent's last pause revoked (its mandate.revoked row), or null. Resume restores exactly it. */
export function pausedCredential(db: DB, agent: string): string | null {
  const r = db.prepare("SELECT payload_json FROM audit_log WHERE event = 'mandate.revoked' AND subject = ? ORDER BY seq DESC LIMIT 1").get(agent) as { payload_json: string } | undefined;
  const h = r ? (JSON.parse(r.payload_json) as { credential_hash?: unknown }).credential_hash : null;
  return typeof h === "string" && h ? h : null;
}

export async function executePauseChange(db: DB, proposalId: string, chain: PauseChain, now = new Date()): Promise<void> {
  // A resume that does not go through leaves its agents paused, so the mandates it bound are revoked again: those of
  // this run, and those its own rows name from a run that was cut off. One that cannot be revoked now is an alarm, and
  // the sync finishes it (pausesNotRevoked).
  const bound: string[] = [];
  const notResumed = async (error: string) => {
    finishExecution(db, proposalId, "FAILED", { error }, now);
    for (const agent of new Set([...boundBy(db, proposalId), ...bound])) {
      try {
        const r = await chain.revoke(agent);
        audit(db, "owner-signer", "mandate.revoked", agent, { agent, proposal_id: proposalId, tx: r.tx, credential_hash: r.credential_hash, reason: "its resume did not go through: the agent stays paused" }, now);
      } catch (e) {
        audit(db, "owner-signer", "mandate.revoke_failed", agent, { agent, proposal_id: proposalId, error: (e as Error).message, note: "its resume did not go through; the agent is paused in Purser and signs nothing; the revoke is retried by npm run pause -- sync" }, now);
      }
    }
  };
  const unknown = (agent: string, error: string) => audit(db, "owner-signer", "mandate.resume_unknown", agent, { agent, proposal_id: proposalId, error, note: "its mandate may be bound on chain; the agent stays paused in Purser; npm run pause -- sync reads the chain and settles it" }, now);

  // Only a restart that carries on what a crash cut off: a second call while the first still runs is refused and closes nothing.
  const pending = db.prepare("SELECT status, terms_json FROM proposals WHERE proposal_id = ?").get(proposalId) as { status: string; terms_json: string } | undefined;
  const cutOff = pending?.status === "EXECUTING" && resuming.has(db, proposalId);
  let terms: PolicyChangeTerms;
  try {
    terms = beginExecution<PolicyChangeTerms>(db, proposalId, (t) => {
      if (t.kind !== "policy_change") throw new Error(`${proposalId} is not a policy change`);
      // A lift of the alarm pause riding along: the owner's passkey only (src/policy/alarmPause.ts). A resume, or a lift of a
      // stop riding along, ends only the one it was signed for (./emergencyStop.ts).
      const lift = alarmLiftRefusal(db, proposalId, t.changes) ?? personStopLiftRefusal(db, proposalId, t.changes) ?? stopLiftRefusal(db, proposalId, t);
      if (lift) throw new Error(lift);
      checkChanges(db, t.changes, now);
    }, now);
  } catch (e) {
    // Refused for good, or it would stand EXECUTING at every start with its mandate live and no alarm. The agent it was
    // at when the runner died (its first without a row) may have been bound too.
    const agents = cutOff ? resumedIn(JSON.parse(pending.terms_json) as PolicyChangeTerms) : [];
    if (agents.length) {
      const at = agents.find((a) => !answered(db, proposalId, a));
      if (at) unknown(at, "the runner stopped while its resume ran");
      await notResumed((e as Error).message);
    }
    throw e;
  }
  const resumes = resumedIn(terms);
  const pauses = terms.changes.filter((c) => c.key.startsWith("pause.") && c.to === "on").map((c) => agentOf(c.key));

  // Resume: the chain first. Until the mandate is back, the agent stays paused in Purser too.
  for (const agent of resumes) {
    try {
      const r = await chain.resume(agent);
      bound.push(agent);
      if (r.bound === false) {
        // The pause's revoke never landed: the old mandate is still bound, nothing new was bound, nothing re-granted.
        audit(db, "owner-signer", "mandate.resume_not_needed", agent, { agent, proposal_id: proposalId, credential_hash: r.credential_hash, note: "its mandate was still bound: the revoke had not happened" }, now);
        continue;
      }
      audit(db, "owner-signer", "mandate.resumed", agent, {
        agent, proposal_id: proposalId, tx: r.tx, credential_hash: r.credential_hash,
        ...(r.spent_before !== undefined ? { spent_before: r.spent_before } : {}), ...(r.budget !== undefined ? { budget: r.budget } : {}),
      }, now);
    } catch (e) {
      // Its answer was lost, now or in the run a crash cut off: the chain may have bound it.
      if ((cutOff || !(e instanceof NothingAsked)) && !answered(db, proposalId, agent)) unknown(agent, (e as Error).message);
      await notResumed(`resume ${agent}: ${(e as Error).message}`);
      throw e;
    }
  }

  // The chain took its time: a stop set meanwhile (an incident) is not the one signed for, and nothing is switched off.
  const later = resumes.length ? stopLiftRefusal(db, proposalId, terms) : null;
  if (later) {
    await notResumed(later);
    throw new Error(later);
  }

  // The switch, in one transaction with the rest of the change.
  applyPolicyChanges(db, proposalId, terms, now);

  // Pause: the switch is on, so Purser signs nothing for the agent; now the mandate goes on chain too.
  for (const agent of pauses) {
    try {
      const r = await chain.revoke(agent);
      audit(db, "owner-signer", "mandate.revoked", agent, { agent, proposal_id: proposalId, tx: r.tx, credential_hash: r.credential_hash, reason: "paused by the CFO" }, now);
    } catch (e) {
      audit(db, "owner-signer", "mandate.revoke_failed", agent, { agent, proposal_id: proposalId, error: (e as Error).message, note: "the agent is paused in Purser and signs nothing; the revoke is retried by npm run pause -- sync" }, now);
      throw e;
    }
  }
}

/**
 * Finishes a pause whose revoke failed (npm run pause -- sync): for each agent paused in Purser whose mandate is not
 * revoked (pausesNotRevoked), revokes it now. The chain's own check makes a second revoke a no-op. Then each resume whose
 * answer was lost (resumesUnknown), where the chain can be read: a mandate it bound is recorded with what was spent
 * before it, and revoked; none bound, once a late bind can no longer land, is recorded as that. Returns the agents revoked.
 */
export async function syncPauses(db: DB, chain: PauseChain, now = new Date()): Promise<string[]> {
  const done: string[] = [];
  const revoke = async () => {
    for (const agent of pausesNotRevoked(db)) {
      const r = await chain.revoke(agent);
      audit(db, "owner-signer", "mandate.revoked", agent, { agent, tx: r.tx, credential_hash: r.credential_hash, reason: "paused by the CFO (finished by the sync)" }, now);
      done.push(agent);
    }
  };
  await revoke();
  for (const { agent, since, proposal_id } of chain.look ? resumesUnknown(db) : []) {
    const r = await chain.look!(agent);
    if (r) audit(db, "owner-signer", "mandate.resumed", agent, { agent, proposal_id, tx: null, credential_hash: r.credential_hash, spent_before: r.spent_before, budget: r.budget, note: "read from the chain by the sync: the answer to its resume was lost, and the agent stays paused" }, now);
    else if (now.getTime() - Date.parse(since) >= LATE_BIND_MS) audit(db, "owner-signer", "mandate.resume_settled", agent, { agent, proposal_id, note: "read from the chain by the sync: its resume bound nothing" }, now);
  }
  await revoke();
  return done;
}

/** Whether this agent's mandate was ever resumed after a pause (its spend on chain then restarted at nothing). */
export function resumedSince(db: DB, agent: string): boolean {
  return !!db.prepare("SELECT 1 FROM audit_log WHERE event = 'mandate.resumed' AND subject = ?").get(agent);
}


// Block 6: a rebalance after a resume. A resume binds a fresh mandate whose spend starts at nothing (Metal cannot
// replace a revoked one), so what the agent spent before the pause is no longer on chain. The CFO's budgets are lifetime
// budgets: plans work on chain + carried, and a new credential gets the lifetime target minus what was carried. The
// 20.00 total then holds over the agent's whole life, as before a pause.

/** What every resume of this agent carried off chain: its spend before each pause, in cents. */
export function carriedCents(db: DB, agent: string): number {
  const rows = db.prepare("SELECT payload_json FROM audit_log WHERE event = 'mandate.resumed' AND subject = ?").all(agent) as { payload_json: string }[];
  return rows.reduce((sum, r) => {
    const v = (JSON.parse(r.payload_json) as { spent_before?: unknown }).spent_before;
    if (typeof v !== "string" || !/^\d+\.\d{2}$/.test(v)) throw new Error(`${agent}: a mandate.resumed row has no readable spent_before; a rebalance cannot count it`);
    return sum + toCents(v);
  }, 0);
}

/** An agent's mandate as plans see it: lifetime budget and lifetime spend (chain + carried). */
export function lifetime<T extends { budgetCents: number; spentCents: number }>(now: T, carried: number): T {
  return { ...now, budgetCents: now.budgetCents + carried, spentCents: now.spentCents + carried };
}

/** The budget a new credential gets on chain for a lifetime target; it must stay above what the chain carries over. */
export function chainBudgetCents(targetCents: number, carried: number, chainSpentCents: number): number {
  const b = targetCents - carried;
  if (b <= chainSpentCents) throw new Error(`the budget on chain (${fromCents(b)} = ${fromCents(targetCents)} − ${fromCents(carried)} spent before a pause) must stay above the ${fromCents(chainSpentCents)} spent since`);
  return b;
}

/** At execution: no resume may have happened since the proposal, or its chain budgets are wrong. */
export function checkCarried(db: DB, steps: { agent: string; spent_before_pause?: string }[]): void {
  for (const s of steps) {
    const atProposal = s.spent_before_pause ? toCents(s.spent_before_pause) : 0;
    if (carriedCents(db, s.agent) !== atProposal) throw new Error(`${s.agent} was resumed since this proposal: its budgets on chain would be wrong; a new proposal is needed`);
  }
}

/**
 * The targets for moving an amount of lifetime budget from one agent to another, caps unchanged (the giver's at most its
 * new budget) and the others as they
 * are (block 6's dry-run step: a rebalance right after a resume). The giver must keep more than it already spent.
 */
export function moveTargets(current: { agent: Agent; capCents: number; budgetCents: number; spentCents: number }[], m: { from: Agent; to: Agent; cents: number }): { agent: Agent; capCents: number; budgetCents: number }[] {
  if (!Number.isSafeInteger(m.cents) || m.cents <= 0) throw new Error("the amount to move must be a positive whole number of cents");
  if (m.from === m.to) throw new Error("a move needs two different agents");
  const from = current.find((c) => c.agent === m.from);
  if (!from || !current.some((c) => c.agent === m.to)) throw new Error(`no mandate for ${!from ? m.from : m.to}`);
  if (from.budgetCents - m.cents <= from.spentCents) throw new Error(`${m.from} must keep a budget above what it spent (${fromCents(from.spentCents)})`);
  // The giver's cap may not exceed its smaller budget (dry-95: Treasury at cap 4.00 = budget 4.00); it comes down with it,
  // which only tightens. Everyone else keeps cap and budget.
  return current.map((c) => {
    const budgetCents = c.budgetCents + (c.agent === m.to ? m.cents : c.agent === m.from ? -m.cents : 0);
    return { agent: c.agent, capCents: Math.min(c.capCents, budgetCents), budgetCents };
  });
}
