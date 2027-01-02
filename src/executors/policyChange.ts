// A CFO policy change (tier 2 item 6): proposed like any other change, approved by a person's passkey (until
// 22 December also by a typed hash), then applied in one transaction. Each change carries the value it replaces; if that moved meanwhile,
// nothing is applied and the proposal stays approved but unexecuted.

import { audit, type Actor } from "../audit/log.js";
import { PROPOSAL_TTL_MS } from "../config/policy.js";
import type { DB } from "../db/open.js";
import { type Terms } from "../lib/terms.js";
import { termsEnvelopeV3 } from "../policy/termsV3.js";
import { beginExecution, closeAsStale, createProposal, finishExecution, nextProposalId, type ProposalRow } from "../policy/approvals.js";
import { DEVICE_BOUND_KEY, deviceBoundSwitchRefusal } from "../policy/deviceBound.js";
import { neverCompleted } from "../policy/paymentControlsRule.js";
import { SELF_PAY_KEY } from "../policy/selfPayRule.js";
import { sodChanges } from "../policy/policySod.js";
import { sendBackSynced } from "../policy/sendBack.js";
import { policyValue, ruleFor, validateChange } from "../policy/rules.js";
import { autonomyOn } from "../config/agents.js";
import { publish, type AgentName } from "../autonomy/bus.js";
import { personName } from "../lib/personName.js";
import { approvalMethod, learnedRefusal, type LearnedTerms } from "../learning/guard.js";
import { SECURE_TIME_REQUIRED, secureTimes, secureTimeUnavailable } from "../time/secureClock.js";
import { BROWSER_CONFIRMED_KEY, browserConfirmedRefusal, pqRuleWithBrowserConfirmedRefusal } from "../policy/browserConfirmed.js";
import { ALARM_PAUSE_KEY, alarmLiftRefusal, liftAlarmPause } from "../policy/alarmPause.js";
import { liftTerms, stopKeysLifted, stopLiftRefusal } from "../policy/emergencyStop.js";
import { newWait, policyWaitRefusal, waitExpiry, waitingChanges, type AskedWait } from "../policy/loosenWait.js";
import { liftPersonStop, PERSON_STOP_KEY, personStopLiftRefusal } from "../policy/personStop.js";

export type PolicyChange = {
  key: string;
  label: string;
  from: string;
  to: string;
};

export interface PolicyChangeTerms extends Terms {
  kind: "policy_change";
  changes: PolicyChange[];
  reason: string;
  // lifts_stop (a string, only on a lift of the emergency stop): which stop (src/policy/emergencyStop.ts emergencyStopRef).
  // lifts_agent_stops (only on a lift of an agent's stop or pause): which one, per key (stop.*, pause.*; the same file).
  // learned (a learned suggestion that loosens the policy, src/learning/guard.ts LearnedTerms): its cooling-off and evidence.
  // wait (src/policy/loosenWait.ts LoosenWait): a loosening by one person starts a day later, or when a second one confirms.
  // proposed_by (a string, only when a person is named): who proposed it, never its approver (src/policy/policySod.ts);
  // proposed_by_id beside it in the Cloud: that signed-in person's user id, whose keys never approve it (src/engine/host.ts).
}

/** A person's name as a passkey is enrolled under (src/passkey/ledger.ts openEnrolment). */
const PERSON = /^[a-z][a-z0-9-]{1,30}$/;
/** Names of agents and parts of the system, never a person (as src/passkey/ledger.ts keeps them apart). */
const NOT_PEOPLE = new Set(["system", "claude", "sourcing", "support", "treasury", "customer", "human", "owner-signer", "awx-executor", "payer", "checker", "learning", "controller"]);

/**
 * A signed-in person's name, as the Cloud labels their approval passkey (their display name, 1 to 120 characters), read
 * the way approvals.ts reads an approver (personName: normalised, the part before " (", trimmed). So "Jane Doe (Finance)" proposes as "Jane Doe",
 * whom her passkey's approval ("Jane Doe (Finance) (passkey …)") is compared as. Asked only where segregation of duties
 * applies; there an agent's or the system's name, or one joining people (" + "), is refused: no proposer passes as a person.
 */
function signedInName(name: string): string {
  const n = personName(name);
  if (!n || name.length > 120 || [...name].some((ch) => ch.charCodeAt(0) < 0x20 || ch.charCodeAt(0) === 0x7f) || n.includes(" + ") || NOT_PEOPLE.has(n.toLowerCase()) || n.toLowerCase().startsWith("ext:")) {
    throw new Error(`not a signed-in person's name: ${JSON.stringify(name)}`);
  }
  return n;
}

/** Every change must be valid against the current policy, and no key may appear twice. */
export function checkChanges(db: DB, changes: PolicyChange[], now = new Date()): void {
  if (changes.length === 0) throw new Error("no change");
  const keys = new Set<string>();
  for (const c of changes) {
    if (keys.has(c.key)) throw new Error(`${c.key} is changed twice`);
    keys.add(c.key);
    const label = ruleFor(db, c.key)?.label;
    if (label !== undefined && c.label !== label) throw new Error(`${c.key} is labelled ${JSON.stringify(c.label)}, not ${JSON.stringify(label)}`);
    const problem = validateChange(db, c);
    if (problem) throw new Error(problem);
    // 4 Dec review (B1): where nothing measures the time (Purser Cloud's engine), secure time is never switched on.
    const never = c.key === SECURE_TIME_REQUIRED && c.to === "on" ? secureTimeUnavailable(db) : null;
    if (never) throw new Error(`${c.label} cannot be switched on here: ${never}`);
    // 1 Jan 2027: nor a control whose second half no page or command reaches: what it holds would wait for ever.
    const stuck = neverCompleted(c);
    if (stuck) throw new Error(`${c.label} cannot be switched on: ${stuck}`);
    // The browser's payment dialog and a post-quantum leg exclude each other (src/policy/browserConfirmed.ts).
    const both = c.key === BROWSER_CONFIRMED_KEY ? browserConfirmedRefusal(db, c.to) : null;
    if (both) throw new Error(both);
    // Never on while no key may approve after it: nobody could approve anything after it, nor switch it off.
    const none = c.key === DEVICE_BOUND_KEY ? deviceBoundSwitchRefusal(db, c.to, now) : null;
    if (none) throw new Error(none);
  }
  const apart = pqRuleWithBrowserConfirmedRefusal(db, changes);
  if (apart) throw new Error(apart);
}

/**
 * Who proposes it, signed into the terms as proposed_by, so that person can never approve it (segregation of duties,
 * src/policy/policySod.ts): proposedBy, a person's name as enrolled with a passkey (the command line's --by), or
 * signedInAs, the authenticated session's person as the Cloud labels their passkey (the engine passes it; recorded as the
 * proposer only where segregation of duties applies, so the CFO alone still asks for and approves a tightening). Left
 * out, the terms are as before; but a person's change (createdBy "human") that loosens the policy above the threshold
 * is refused without one, since nobody could then tell its proposer from its approver. An agent's proposal is its own.
 * `wait`: the company has another owner or CFO, so a loosening waits a day or for a second person (src/policy/loosenWait.ts);
 * who asked, or "nobody". Not where segregation of duties already asks for two people.
 */
export function proposePolicyChange(db: DB, req: { changes: { key: string; to: string }[]; reason: string; ttlMs?: number; proposedBy?: string; signedInAs?: string; signedInId?: string; learned?: LearnedTerms; wait?: AskedWait }, createdBy: Actor, now = new Date()): ProposalRow {
  const changes = req.changes.map((c) => ({ key: c.key, label: ruleFor(db, c.key)?.label ?? c.key, from: policyValue(db, c.key), to: c.to }));
  checkChanges(db, changes, now);
  // That invoices are paid by themselves is asked for by a person on its own page, never drafted by a model or an agent.
  if (createdBy !== "human" && changes.some((c) => c.key === SELF_PAY_KEY)) throw new Error(`${SELF_PAY_KEY} is changed by a person only, never by an agent or a model`);
  if (req.proposedBy !== undefined && !PERSON.test(req.proposedBy)) throw new Error(`not a person's name: ${JSON.stringify(req.proposedBy)} (lower-case letters, digits and dashes)`);
  const sod = sodChanges(db, JSON.stringify({ changes }), now);
  // The signed-in person is the proposer where segregation of duties needs one, and only there is the name read: below
  // the threshold (or with it off), and for any tightening such as pulling the stop, a change asked for in the Cloud
  // stays one person's to ask for and approve, and no name ever refuses it.
  const signedIn = sod.length && req.signedInAs !== undefined ? signedInName(req.signedInAs) : undefined;
  const by = req.proposedBy ?? signedIn;
  // The Cloud's id for the signed-in person (red team round 2, finding B): a display name is free text that may change
  // after a key was labelled with it, so the engine also refuses that person's key by id (src/engine/host.ts approve).
  const byId = signedIn !== undefined && req.signedInId !== undefined && /^[\x21-\x7e]{1,200}$/.test(req.signedInId) ? req.signedInId : undefined;
  if (by === undefined && createdBy === "human" && sod.length) {
    throw new Error(`segregation of duties applies (${sod.map((c) => `${c.key}: ${c.why}`).join("; ")}): name who proposes it, who then cannot approve it (--by <person> on the command line; in Purser Cloud, the signed-in person)`);
  }
  const signMs = req.ttlMs ?? PROPOSAL_TTL_MS;
  // Segregation of duties makes two people of who asks and who signs, unless who asks may not count as the second one yet.
  const wait = req.wait !== undefined && (!sod.length || req.wait === "nobody") && waitingChanges(changes).length ? newWait(now, signMs, req.wait === "nobody" ? undefined : req.wait) : null;
  const terms: PolicyChangeTerms = {
    ...termsEnvelopeV3(db), kind: "policy_change", proposal_id: nextProposalId(db),
    expires_at: wait ? waitExpiry(wait) : new Date(now.getTime() + signMs).toISOString().replace(/\.\d{3}Z$/, "Z"),
    changes, reason: req.reason, ...liftTerms(db, { changes }), ...(wait ? { wait } : {}), ...(req.learned ? { learned: req.learned } : {}), ...(by !== undefined ? { proposed_by: by } : {}), ...(byId !== undefined ? { proposed_by_id: byId } : {}),
  };
  return createProposal(db, { terms, createdBy }, now);
}

/** Whether a policy change pauses or resumes an agent: that one needs the chain (src/policy/pause.ts). */
export function touchesPause(t: { changes?: { key: string }[] }): boolean {
  return (t.changes ?? []).some((c) => c.key.startsWith("pause."));
}

export function executePolicyChange(db: DB, proposalId: string, now = new Date()): void {
  const pending = JSON.parse((db.prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(proposalId) as { terms_json: string } | undefined)?.terms_json ?? "{\"changes\":[]}") as PolicyChangeTerms;
  // A pause without the chain would leave the mandate live, a resume would leave it revoked: refuse, before anything.
  if (touchesPause(pending)) throw new Error(`${proposalId} pauses or resumes an agent: it runs with the chain (executePauseChange), not here`);
  const terms = beginExecution<PolicyChangeTerms>(db, proposalId, (t) => {
    if (t.kind !== "policy_change") throw new Error(`${proposalId} is not a policy change`);
    // A learned loosening (posture review, 4 Dec): not before its cooling-off, and only on the CFO's passkey approval,
    // checked here again so an approval written around decide() is refused all the same (src/learning/guard.ts).
    const row = db.prepare("SELECT proposal_id, kind, terms_json, created_at FROM proposals WHERE proposal_id = ?").get(proposalId) as { proposal_id: string; kind: string; terms_json: string; created_at: string };
    const learned = learnedRefusal(row, approvalMethod(db, proposalId), now);
    if (learned) throw new Error(learned);
    // The alarm pause (src/policy/alarmPause.ts) is lifted early only on the owner's passkey, never a typed hash.
    const lift = alarmLiftRefusal(db, proposalId, t.changes) ?? personStopLiftRefusal(db, proposalId, t.changes) ?? stopLiftRefusal(db, proposalId, t);
    if (lift) throw new Error(lift);
    // What one person loosened waits its day, or for a second person (src/policy/loosenWait.ts), on the verified clock.
    const waits = policyWaitRefusal(db, proposalId, secureTimes(db, now).waiting);
    if (waits) throw new Error(waits);
    checkChanges(db, t.changes, now);
  }, now);
  applyPolicyChanges(db, proposalId, terms, now);
}

/** A stop (the emergency stop, an agent's stop or pause) was set or lifted: every other lift of it still waiting, signed or not, was for a stop that is over. */
function closeOldLifts(db: DB, key: string, by: string, now: Date): void {
  const open = db.prepare("SELECT proposal_id, terms_json FROM proposals WHERE kind = 'policy_change' AND proposal_id <> ? AND status IN ('PENDING_APPROVAL', 'APPROVED', 'FAILED')").all(by) as { proposal_id: string; terms_json: string }[];
  for (const p of open) if (stopKeysLifted(JSON.parse(p.terms_json) as PolicyChangeTerms).includes(key)) closeAsStale(db, p.proposal_id, { error: "the stop it was asked for is over: a lift ends only the stop it names" }, {}, now);
}

/** Applies an approved, begun policy change in one transaction and marks it executed. */
export function applyPolicyChanges(db: DB, proposalId: string, terms: PolicyChangeTerms, now = new Date()): void {
  db.transaction(() => {
    for (const c of terms.changes) {
      // The alarm pause and a person's stop are no settings: a lift ends exactly the one signed for (it is the change's from);
      // the CFO's emergency stop is another key and is left as it is.
      if (c.key === ALARM_PAUSE_KEY || c.key === PERSON_STOP_KEY) {
        if (c.key === ALARM_PAUSE_KEY) liftAlarmPause(db, { pause_id: c.from, proposal_id: proposalId }, now);
        else liftPersonStop(db, { ref: c.from, proposal_id: proposalId }, now);
        audit(db, "human", "policy.changed", c.key, { key: c.key, label: c.label, from: c.from, to: c.to, proposal_id: proposalId }, now);
        continue;
      }
      db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
        .run(c.key, c.to, now.toISOString());
      audit(db, "human", "policy.changed", c.key, { key: c.key, label: c.label, from: c.from, to: c.to, proposal_id: proposalId }, now);
      if (stopKeysLifted({ changes: [{ key: c.key, to: "" }] }).length) closeOldLifts(db, c.key, proposalId, now);
    }
    finishExecution(db, proposalId, "EXECUTED", { changes: String(terms.changes.length) }, now);
    // From here the guard refuses what a synced key signed: what has not begun goes back with the switch, to be signed again.
    if (terms.changes.some((c) => c.key === DEVICE_BOUND_KEY && c.to === "on")) sendBackSynced(db, now);
  }).immediate();
  // D19: with the autonomous agents on, an agent hears that the CFO changed its card's limit (it may now buy).
  if (autonomyOn()) {
    for (const c of terms.changes) {
      const m = /^card\.(sourcing|support|treasury)\.per_tx$/.exec(c.key);
      if (m) publish(db, "card.limit_changed", { agent: m[1], per_purchase: c.to, was: c.from, proposal_id: proposalId }, m[1] as AgentName, "human", now);
    }
  }
}
