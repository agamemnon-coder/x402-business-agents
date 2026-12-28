// Spend holds (backend review B1). Before an agent signs a Metal payment or makes a card purchase, its amount is
// reserved here in one exclusive (IMMEDIATE) SQLite transaction that checks, together: the emergency stop and the
// agent's stop, an open mandate replace of its mandate (src/policy/replaceHold.ts), the CFO policy's cap per payment,
// the mandate's cap per payment, the agent's mandate budget, the agents' shared total, the card's month and the velocity
// limits. Two payments racing for the last cents therefore cannot both pass: the second sees the first one's hold. (A
// card's limits are the issuer's to enforce: see below.) The runner, the agent API and the CLIs are separate
// processes on one ledger, so the lock is the database's, not a JavaScript one.
//
// Counting: what the ledger records as spent (paid, or sent and not yet final) plus every HELD hold. A hold becomes
// SETTLED once its payment is in the ledger (then the ledger counts it) or RELEASED when it did not happen. Between
// the ledger write and the settle a payment counts twice: never less than the truth, so never over a limit.

import { allRailsRefusal } from "./allRails.js";
import { originJson } from "../provenance/origin.js";
import { audit } from "../audit/log.js";
import { ledgerRefusal } from "../audit/checkpointer.js";
import { TOTAL_BUDGET_CENTS, type Agent } from "../config/policy.js";
import type { DB } from "../db/open.js";
import { fromCents, toCents } from "../lib/money.js";
import { randomUUID } from "node:crypto";
import type { CardTransaction } from "../airwallex/issuing.js";
import { capRefusal, halt, paused } from "./rules.js";
import { stopped, velocityGate } from "./velocity.js";
import { policyVersion } from "./versions.js";
import { authorize, type Payee } from "./principals.js";
import { replaceHoldRefusal } from "./replaceHold.js";
import { refuseOutsideCardHours } from "./cardHoursGate.js";
import { frozenPayee } from "./guardHold.js";
import { sanctionsSpendRefusal } from "../compliance/sanctions/gate.js";

export type HoldRail = "metal" | "card";
/**
 * payeeName / payeeAddress: who is paid, where the caller knows it (a card's merchant, an Alta payee's address), for the
 * sanctions screening (src/compliance/sanctions/gate.ts): an exact hit is refused, a close one held for a person.
 */
export interface SpendRequest { agent: Agent | `ext:${string}`; rail: HoldRail; cents: number; ref: string; now?: Date; payee?: Payee; payeeName?: string; payeeAddress?: string }

const AGENTS: Agent[] = ["sourcing", "support", "treasury"];

/** What each agent's mandate allows (from the last bind or replace on chain) and what its ledger shows spent. */
export function spendLimits(db: DB, agent: string): { capCents: number | null; budgetCents: number | null; spentCents: number } {
  const last = db.prepare("SELECT payload_json FROM audit_log WHERE event IN ('mandate.bound', 'mandate.replaced') AND subject = ? ORDER BY seq DESC LIMIT 1").get(agent) as { payload_json: string } | undefined;
  const m = last ? (JSON.parse(last.payload_json) as { cap?: unknown; budget?: unknown }) : {};
  const cents = (v: unknown) => (typeof v === "string" && /^\d+(\.\d{1,2})?$/.test(v) ? toCents(v) : null);
  return { capCents: cents(m.cap), budgetCents: cents(m.budget), spentCents: ledgerSpent(db, agent) };
}

/** What the ledger records as gone or on its way: paid, plus pulls sent or held on chain (they may still settle). */
export function ledgerSpent(db: DB, agent: string): number {
  const n = (sql: string) => (db.prepare(sql).get() as { n: number | null }).n ?? 0;
  if (agent === "sourcing") return n("SELECT SUM(price_cents) AS n FROM upstream_purchases WHERE outcome = 'PAID'");
  if (agent === "support") return n("SELECT SUM(amount_cents) AS n FROM refunds WHERE outcome IN ('PAID', 'PENDING', 'HELD')");
  if (agent === "treasury") return n("SELECT SUM(amount_cents) AS n FROM sweeps WHERE outcome IN ('PAID', 'PENDING', 'HELD')");
  return 0;
}

/** The open holds' total, for one agent or all, on one rail (Metal by default). */
export function heldCents(db: DB, agent?: string, rail: HoldRail = "metal"): number {
  // A ledger from before the holds, opened read-only by the dashboard, has none.
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'holds'").get()) return 0;
  const row = (agent
    ? db.prepare("SELECT SUM(cents) AS n FROM holds WHERE status = 'HELD' AND rail = ? AND agent = ?").get(rail, agent)
    : db.prepare("SELECT SUM(cents) AS n FROM holds WHERE status = 'HELD' AND rail = ?").get(rail)) as { n: number | null };
  return row.n ?? 0;
}

/**
 * Reserves a payment's amount, or says why not. Null means reserved: the caller may sign or charge, and must then
 * settle the hold (the payment is in its ledger) or release it (it did not happen). The same ref twice is the same
 * payment: reserved once.
 */
export function reserveSpend(db: DB, r: SpendRequest): string | null {
  const now = r.now ?? new Date();
  if (!Number.isInteger(r.cents) || r.cents <= 0) return `invalid_amount: ${r.cents}`;
  // 19 Nov, fourth round (red team rewrite-history): no agent spends on an audit log that no longer verifies; and, with
  // a checkpoint key configured, on one that no longer matches its latest signed checkpoint (outside audit 1.4).
  const tampered = ledgerRefusal(db, "payment", now);
  if (tampered) return tampered;
  return db.transaction((): string | null => {
    const existing = db.prepare("SELECT status, agent, cents, reason FROM holds WHERE ref = ?").get(r.ref) as { status: string; agent: string; cents: number; reason: string | null } | undefined;
    if (existing && existing.status !== "RELEASED") {
      // The one let-through's hold was made past the cap checks (holdBeyondCap): it never stands for a normal payment.
      if (existing.reason === LET_THROUGH_HOLD) return `hold_conflict: ${r.ref} is the let-through's hold`;
      if (existing.reason === RECORD_PULL_HOLD) return `hold_conflict: ${r.ref} is a record pull's hold`;
      if (existing.agent !== r.agent || existing.cents !== r.cents) return `hold_conflict: ${r.ref} is held for another payment`;
      // A SETTLED ref is a payment already in the ledger: the same payment again, nothing new is sent (idempotent). A
      // HELD ref is a payment not yet made (a resume after a crash): what may still stop it is asked again, the emergency
      // stop, the agent's pause and velocity stop and its identity (outside audit, 22 November: a refund resumed after a
      // crash was paid despite the stop). The hold stays HELD and counting; the restart's recoverHolds resolves it.
      return existing.status === "HELD" ? stopRefusal(db, r.agent, r.rail, r.payee, now) : null;
    }
    const agent = r.agent;
    const ours = (AGENTS as string[]).includes(agent);
    // The agent's identity first (B5): revoked, expired, or not allowed this rail, currency or kind of payee.
    const denied = authorize(db, agent, { rail: r.rail, currency: r.rail === "metal" ? "USDZ" : "EUR", payee: r.payee }, now);
    if (denied) return denied;
    // A payee Sentinel Guard froze (./guardHold.ts): an agent's own card or testnet payment to it is refused too.
    const frozen = frozenPayee(db, { payee: r.payeeName, to: r.payeeAddress });
    if (frozen) return `payee_frozen: Sentinel Guard froze this payee (${frozen}); nothing is paid until a person lifts it with the passkey`;
    // Sanctions screening of the named payee (21 Dec 2026): on every rail, before anything is reserved.
    const sanctioned = sanctionsSpendRefusal(db, { agent, ref: r.ref, payeeName: r.payeeName, payeeAddress: r.payeeAddress, cents: r.cents }, now);
    if (sanctioned) return sanctioned;
    // The CFO's limit over every way of paying together (./allRails.ts), in the same write as this hold and before the velocity counts it.
    const together = allRailsRefusal(db, { rail: r.rail, amount: fromCents(r.cents), currency: r.rail === "metal" ? "USDZ" : "EUR", ref: r.ref }, now);
    if (together) return together;
    if (r.rail === "metal") {
      const refused = ours ? purserRefusal(db, agent as Agent, r.cents, now) : mandateCapRefusal(db, agent, r.cents);
      if (refused) return refused;
      const after = budgetAndVelocity(db, agent, r.cents, r.ref, now, ours);
      if (after) return after;
    } else if (halt(db, now)) {
      // The emergency stop holds for a card purchase too, also in the moments before the card is frozen at Airwallex
      // (or while Airwallex cannot be reached): every other way money leaves asks it before paying. So does the alarm pause.
      return haltRefusal(db, agent, now)!;
    } else if (paused(db, agent)) {
      return `paused_by_cfo: the ${agent} agent is paused by the CFO; it buys nothing until the CFO resumes it with Face ID`;
    } else if (stopped(db, agent)) {
      // A card's limits sit on the card at Airwallex, which authorises each charge against them atomically: the
      // issuer, not this ledger, refuses a purchase over them (and the demo shows its decline). Here a card hold only
      // records the authorisation under way, so what is available counts it; a stopped agent charges nothing.
      return `stopped_by_velocity: the ${agent} agent was stopped automatically (velocity limit); it buys nothing until the CFO lifts the stop with Face ID`;
    }
    const ts = now.toISOString();
    // The policy version this reservation was checked against (backend review B4).
    const policy = policyVersion(db, now).version;
    // A released hold reserved again is a new attempt: it records the origin in force now (D24).
    if (existing) db.prepare("UPDATE holds SET agent = ?, rail = ?, cents = ?, status = 'HELD', reason = NULL, updated_at = ?, policy_version = ?, origin_json = ? WHERE ref = ?").run(agent, r.rail, r.cents, ts, policy, originJson(), r.ref);
    else db.prepare("INSERT INTO holds (ref, agent, rail, cents, status, created_at, updated_at, policy_version, origin_json) VALUES (?, ?, ?, ?, 'HELD', ?, ?, ?, ?)").run(r.ref, agent, r.rail, r.cents, ts, ts, policy, originJson());
    return null;
  }).immediate();
}

/**
 * What stops an agent's payment whatever its amount, read-only: its identity (revoked, expired, or not allowed this rail,
 * currency or payee), then the CFO's emergency stop, the agent's pause and its velocity stop. Asked again right before a
 * payment already reserved (a resume, a retry of a pull in flight, the next refund of a batch) is sent. Null when none.
 */
export function stopRefusal(db: DB, agent: SpendRequest["agent"], rail: HoldRail, payee: Payee | undefined, now = new Date()): string | null {
  const denied = authorize(db, agent, { rail, currency: rail === "metal" ? "USDZ" : "EUR", payee }, now);
  if (denied) return denied;
  const ours = (AGENTS as string[]).includes(agent);
  if (rail === "metal") return ours ? capRefusal(db, agent as Agent, 0, now) : null;
  const held = haltRefusal(db, agent, now);
  if (held) return held;
  if (paused(db, agent)) return `paused_by_cfo: the ${agent} agent is paused by the CFO; it buys nothing until the CFO resumes it with Face ID`;
  if (stopped(db, agent)) return `stopped_by_velocity: the ${agent} agent was stopped automatically (velocity limit); it buys nothing until the CFO lifts the stop with Face ID`;
  return null;
}

/** The emergency stop's or the alarm pause's refusal of an agent's card purchase (halt()), or null when neither holds. */
function haltRefusal(db: DB, agent: string, now: Date): string | null {
  const h = halt(db, now);
  if (!h) return null;
  return h.by === "freeze" ? `frozen_by_cfo: the CFO stopped every agent payment (emergency stop); the ${agent} agent buys nothing until the CFO lifts it with Face ID` : h.words;
}

/** The mandate's cap per payment, as the last bind or replace on chain set it. */
function mandateCapRefusal(db: DB, agent: string, cents: number): string | null {
  const l = spendLimits(db, agent);
  return l.capCents !== null && cents > l.capCents ? `mandate_cap_exceeded: ${fromCents(cents)} is over the ${agent} mandate's ${fromCents(l.capCents)} a payment` : null;
}

/**
 * Purser's own refusals of a Metal payment by one of our agents before its budget is counted, read-only: the CFO's
 * emergency stop, the agent's pause and velocity stop, an open mandate replace that names its mandate (dry-179: the
 * agent may not move what the replacement carries), the CFO policy's cap per payment, the mandate's cap per payment.
 * reserveSpend runs exactly this first; the Sourcing purchase runs it before the agent's own buy policy (dry-179), so
 * when both refuse, the refusal recorded is Purser's. Null when none of these refuses (the budget may still).
 */
export function purserRefusal(db: DB, agent: Agent, cents: number, now = new Date()): string | null {
  return capRefusal(db, agent, 0, now) ?? replaceHoldRefusal(db, agent, now) ?? capRefusal(db, agent, cents, now) ?? mandateCapRefusal(db, agent, cents);
}

/** The checks after the caps: the mandate's budget and the shared total (spent and held), then the velocity limits,
 *  which count this payment now, under its ref (a retry is counted once). */
function budgetAndVelocity(db: DB, agent: string, cents: number, ref: string, now: Date, ours: boolean): string | null {
  const l = spendLimits(db, agent);
  const used = l.spentCents + heldCents(db, agent);
  if (l.budgetCents !== null && used + cents > l.budgetCents) {
    return `budget_exceeded: the ${agent} mandate has ${fromCents(Math.max(0, l.budgetCents - used))} of ${fromCents(l.budgetCents)} left (spent and held), not ${fromCents(cents)}`;
  }
  const total = AGENTS.reduce((s, a) => s + ledgerSpent(db, a), 0) + heldCents(db);
  if (total + cents > TOTAL_BUDGET_CENTS) {
    return `total_budget_exceeded: the agents together have ${fromCents(Math.max(0, TOTAL_BUDGET_CENTS - total))} of ${fromCents(TOTAL_BUDGET_CENTS)} left (spent and held), not ${fromCents(cents)}`;
  }
  if (ours) {
    const fast = velocityGate(db, agent, "metal", cents, now, ref);
    if (fast) return fast;
  }
  return null;
}

/** The reason a let-through's hold carries, so it is never taken for a normal payment's. */
export const LET_THROUGH_HOLD = "let_through";
/**
 * The reason the hold of a pull recording Metal's refusal carries (src/agents/sourcing.ts). Like the let-through's, it is
 * held past the cap checks with every other check applied; it also counts in the velocity limits as a Metal payment of
 * the Sourcing agent (a velocity event), which is the conservative side: it is an over-cap payment sent to Metal.
 */
export const RECORD_PULL_HOLD = "record_pull";

/**
 * Defense in depth, one purchase (src/world/letThrough.ts): the one Sourcing purchase let past the cap checks to Metal,
 * which must refuse it, is still held while it is in flight, so an unexpected acceptance or a lost answer is counted
 * like any payment. Only the two cap comparisons are skipped; every other check applies: the agent's identity, the
 * CFO's emergency stop, its pause and its velocity stop, an open mandate replace of its mandate, the mandate's budget,
 * the shared total and the velocity limits.
 * Null when held; otherwise why not (then nothing is sent).
 */
export function holdBeyondCap(db: DB, r: { agent: "sourcing"; cents: number; ref: string; payee: Payee; now?: Date; reason?: typeof LET_THROUGH_HOLD | typeof RECORD_PULL_HOLD }): string | null {
  const now = r.now ?? new Date();
  if (!Number.isInteger(r.cents) || r.cents <= 0) return `invalid_amount: ${r.cents}`;
  // 19 Nov, fourth round (red team rewrite-history): no agent spends on an audit log that no longer verifies; and, with
  // a checkpoint key configured, on one that no longer matches its latest signed checkpoint (outside audit 1.4).
  const tampered = ledgerRefusal(db, "payment", now);
  if (tampered) return tampered;
  return db.transaction((): string | null => {
    if (db.prepare("SELECT 1 FROM holds WHERE ref = ?").get(r.ref)) return `hold_conflict: ${r.ref} is already held`;
    // An open mandate replace holds it too (dry-179): Metal must refuse it, but if it did not, the agent's spend would move.
    const denied = authorize(db, r.agent, { rail: "metal", currency: "USDZ", payee: r.payee }, now) ?? capRefusal(db, r.agent, 0, now)
      ?? replaceHoldRefusal(db, r.agent, now) ?? allRailsRefusal(db, { rail: "metal", amount: fromCents(r.cents), currency: "USDZ", ref: r.ref }, now) ?? budgetAndVelocity(db, r.agent, r.cents, r.ref, now, true);
    if (denied) return denied;
    const ts = now.toISOString();
    db.prepare("INSERT INTO holds (ref, agent, rail, cents, status, reason, created_at, updated_at, policy_version, origin_json) VALUES (?, ?, 'metal', ?, 'HELD', ?, ?, ?, ?, ?)")
      .run(r.ref, r.agent, r.cents, r.reason ?? LET_THROUGH_HOLD, ts, ts, policyVersion(db, now).version, originJson());
    return null;
  }).immediate();
}

/** The payment is in its ledger now; the ledger counts it from here. */
export function settleHold(db: DB, ref: string, now = new Date()): void {
  db.prepare("UPDATE holds SET status = 'SETTLED', updated_at = ? WHERE ref = ? AND status = 'HELD'").run(now.toISOString(), ref);
}

/** The payment did not happen (refused, declined, never sent): its amount is free again. */
export function releaseHold(db: DB, ref: string, reason: string, now = new Date()): void {
  db.prepare("UPDATE holds SET status = 'RELEASED', reason = ?, updated_at = ? WHERE ref = ? AND status = 'HELD'").run(reason.slice(0, 300), now.toISOString(), ref);
}

/**
 * Charges an agent's card under a hold: reserved before the charge (refused while the agent is stopped), settled when
 * Airwallex approves, released when it declines. When the charge throws, the authorisation may exist or not, so the
 * hold stays and counts until the card's transactions show which (recoverHolds).
 */
export async function chargeUnderHold(db: DB, agent: string, cents: number, now: Date, charge: () => Promise<CardTransaction>, merchantName?: string): Promise<CardTransaction> {
  const ref = `card:${agent}:${now.toISOString()}:${randomUUID().slice(0, 8)}`;
  // Outside the card's hours nothing is reserved or charged (Purser's control; src/policy/cardHoursGate.ts).
  refuseOutsideCardHours(db, agent, { amountCents: cents, merchant: "merchants" }, now);
  const refused = reserveSpend(db, { agent: agent as SpendRequest["agent"], rail: "card", cents, ref, now, payee: "merchants", ...(merchantName ? { payeeName: merchantName } : {}) });
  if (refused) throw new Error(refused.replace(/^[a-z_]+: /, ""));
  const t = await charge();
  if (t.approved) settleHold(db, ref, now);
  else releaseHold(db, ref, `declined by Airwallex${t.failureReason ? `: ${t.failureReason}` : ""}`, now);
  return t;
}

/**
 * On start, after a crash: a hold whose payment the ledger records is settled; one whose payment the ledger records
 * as refused is released; the rest stay held (and keep counting) until the reconciliation or a person resolves them.
 */
export function recoverHolds(db: DB, now = new Date()): { settled: number; released: number; open: number } {
  let settled = 0, released = 0, open = 0;
  const holds = db.prepare("SELECT ref, agent, rail, cents, created_at FROM holds WHERE status = 'HELD'").all() as { ref: string; agent: string; rail: HoldRail; cents: number; created_at: string }[];
  for (const h of holds) {
    if (h.rail === "card") {
      // A card authorisation is found by agent, amount and time: the charge's own id was never returned to us.
      const since = new Date(Date.parse(h.created_at) - 300_000).toISOString();
      const t = db.prepare("SELECT approved FROM card_transactions WHERE agent = ? AND amount_cents = ? AND occurred_at >= ? ORDER BY approved DESC LIMIT 1").get(h.agent, h.cents, since) as { approved: number } | undefined;
      if (t?.approved) { settleHold(db, h.ref, now); settled++; }
      else if (t) { releaseHold(db, h.ref, "declined (found on restart)", now); released++; }
      else open++;
      continue;
    }
    const row = (db.prepare("SELECT outcome FROM refunds WHERE payment_id = ?").get(h.ref) ?? db.prepare("SELECT outcome FROM sweeps WHERE payment_id = ?").get(h.ref)) as { outcome: string } | undefined;
    if (row && ["PAID", "PENDING", "HELD"].includes(row.outcome)) { settleHold(db, h.ref, now); settled++; }
    else if (row && row.outcome === "REFUSED") { releaseHold(db, h.ref, "refused (found on restart)", now); released++; }
    else open++;
  }
  if (holds.length) audit(db, "treasury", "holds.recovered", "holds", { settled, released, open }, now);
  return { settled, released, open };
}
