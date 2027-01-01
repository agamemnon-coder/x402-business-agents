// One Security settings area per company (X-PLAN-098, X-PLAN-099): the CFO policy's own keys that decide who may pay
// what and how an approval is made, gathered in one place in Purser Cloud (the console's #/security-settings page,
// GET and POST /v1/engine/policy/security). No setting of its own: every entry is an existing policy key, read and
// written where the rest of the policy is (src/policy/rules.ts), so the runner, the engine and the guard read the
// same value.
//
//   - limits per agent (ap.alone_eur, what an agent pays a supplier alone; cap.<agent>, its most per payment), per card
//     (card.<agent>.per_tx, .monthly) and per payee (approval.anomaly_first_eur, approval.anomaly_new_payee_eur,
//     payee.cooling_small_eur);
//   - four eyes (approval.four_eyes_eur); cooling-off (payee.cooling_hours, the CFO's cancel window
//     approval.cooldown_minutes); the post-quantum leg (approval.pq_required, approval.pq_large_eur: src/policy/pqPolicyRule.ts); the
//     call-back (payee.callback_verify: src/policy/fraudDefenseRule.ts); and the second person for a loosening above
//     a threshold (approval.policy_sod_eur: src/policy/policySod.ts);
//   - since 25 Dec 2026 (X-PLAN-101, X-PLAN-102): the name check at the payee's bank (payee.vop and what a "not possible"
//     answer does, src/policy/vop.ts); an unusual amount (approval.anomaly_multiple, approval.two_people_multiple); and
//     the bank key that opens only for a payment the company's co-signers signed too (bank_key.quorum, src/bankkey/).
//     That last one is offered only to a company that has co-signers, and "on" only once a bank key is sealed to them:
//     without either it would stop every payout.
//
// What a change does is decided by Purser's one rule of what loosens (src/policy/loosens.ts, fail closed: anything it
// cannot read loosens):
//   - a change that only tightens applies at once: written, audited (policy.changed, method tightened_at_once, by whom);
//     except the limit an agent pays alone (ap.alone_eur), which counts only once the CFO signed it
//     (src/policy/aloneLimit.ts aloneLimitInForce): any change of it, even lower, is a policy change for the CFO's
//     passkey, and the area shows the limit in force, never an unsigned value;
//   - a change that loosens never applies here: it needs a fresh passkey assertion from the person who asks (the route
//     refuses it without one), and then goes as a policy_change through the existing signed path
//     (src/executors/policyChange.ts proposePolicyChange): nothing changes until the CFO signs SHA-256 of its exact
//     terms with the passkey, and above approval.policy_sod_eur a second person signs too (decide(), src/policy/
//     policySod.ts); whoever asked never approves it.
// One request that both tightens and loosens writes the tightening and files the policy change in one transaction; a
// request refused for any change (an unknown key, a value the rule refuses, a loosening without the fresh passkey, a
// policy change its own checks refuse) changes nothing at all.

import { audit } from "../audit/log.js";
import { AGENTS } from "../config/policy.js";
import { BANK_KEY_QUORUM_KEY } from "../bankkey/rule.js";
import { bankKeyManifest } from "../bankkey/vault.js";
import type { DB } from "../db/open.js";
import { proposePolicyChange } from "../executors/policyChange.js";
import { notaryRequirement, policyRefusal } from "../notary/guard.js";
import { ALONE_KEY, aloneLimitInForce } from "./aloneLimit.js";
import type { ProposalRow } from "./approvals.js";
import type { AskedWait } from "./loosenWait.js";
import { COOLDOWN_KEY } from "./cooldownRule.js";
import { pqRuleWithBrowserConfirmedRefusal } from "./browserConfirmed.js";
import { CALLBACK_KEY, VOP_KEY, VOP_NOT_POSSIBLE_KEY } from "./fraudDefenseRule.js";
import { loosens } from "./loosens.js";
import { COOLING_HOURS_KEY, COOLING_SMALL_KEY } from "./paymentControlsRule.js";
import { POLICY_SOD_KEY } from "./policySod.js";
import { PQ_LARGE_KEY, PQ_REQUIRED_KEY } from "./pqPolicyRule.js";
import { policyValue, ruleFor, validateChange } from "./rules.js";
import { selfPayInForce, TIGHTENED } from "./selfPayInForce.js";
import { SELF_PAY_KEY } from "./selfPayRule.js";

export const SECURITY_GROUPS = ["agent_limits", "card_limits", "payee_limits", "four_eyes", "cooling_off", "pq_leg", "callback", "second_person", "name_check", "unusual_amount", "self_pay", "cosigners"] as const;
export type SecurityGroup = (typeof SECURITY_GROUPS)[number];

/** The keys of each group, in the order the page shows them: existing policy keys only. */
export const SECURITY_KEYS: Readonly<Record<SecurityGroup, readonly string[]>> = {
  agent_limits: [ALONE_KEY, ...AGENTS.map((a) => `cap.${a}`)],
  card_limits: AGENTS.flatMap((a) => [`card.${a}.per_tx`, `card.${a}.monthly`]),
  payee_limits: ["approval.anomaly_first_eur", "approval.anomaly_new_payee_eur", COOLING_SMALL_KEY],
  four_eyes: ["approval.four_eyes_eur"],
  cooling_off: [COOLING_HOURS_KEY, COOLDOWN_KEY],
  pq_leg: [PQ_REQUIRED_KEY, PQ_LARGE_KEY],
  callback: [CALLBACK_KEY],
  second_person: [POLICY_SOD_KEY],
  name_check: [VOP_KEY, VOP_NOT_POSSIBLE_KEY],
  unusual_amount: ["approval.anomaly_multiple", "approval.two_people_multiple"],
  cosigners: [BANK_KEY_QUORUM_KEY],
  self_pay: [SELF_PAY_KEY],
};
const ALL: ReadonlySet<string> = new Set(Object.values(SECURITY_KEYS).flat());
export const isSecurityKey = (key: string): boolean => ALL.has(key);

/**
 * Settings that count only once the CFO signed them, whichever way they move: the limit an agent pays alone
 * (aloneLimitInForce reads it only from an executed, passkey-approved policy change). A tightening of one goes as a
 * policy change too, without the fresh-passkey requirement of a loosening.
 */
const SIGNED_ONLY: ReadonlySet<string> = new Set([ALONE_KEY]);

/** A setting's value as it governs payments now: for ap.alone_eur and ap.self_pay what the CFO signed, "" when that is nothing. */
function inForce(db: DB, key: string): string {
  return key === SELF_PAY_KEY ? selfPayInForce(db).value : key === ALONE_KEY ? aloneLimitInForce(db)?.amount ?? "" : policyValue(db, key);
}

export interface SecuritySetting { key: string; label: string; unit: string; kind: string; choices?: readonly string[]; min?: number; max?: number; value: string }
/** The company's co-signers outside Purser (src/notary/guard.ts): how many there are, and how many sign above which amount. */
export interface CoSigners { count: number; currency: string; tiers: { above: string; sign: number }[]; /** They do not stand now (a chain that does not verify, or one not yet counting): payments out wait. */ stands: boolean }
export interface SecurityArea { groups: { id: SecurityGroup; settings: SecuritySetting[] }[]; second_person_eur: string; cosigners: CoSigners | null }

function coSigners(db: DB, now: Date): CoSigners | null {
  const n = notaryRequirement(db);
  if (!n) return null;
  if (n.problem) return { count: 0, currency: "", tiers: [], stands: false };
  return { count: n.doc.quorum.notaries.length, currency: n.doc.policy.currency, tiers: n.doc.quorum.tiers.map((t) => ({ above: t.above, sign: Number(t.k) })), stands: policyRefusal(n, now) === null };
}

/** The area as the company's policy stands: each key with its rule's label, unit, bounds and the value in force. */
export function securityArea(db: DB, now = new Date()): SecurityArea {
  const cosigners = coSigners(db, now);
  const groups = SECURITY_GROUPS.filter((id) => id !== "cosigners" || cosigners).map((id) => ({
    id,
    settings: SECURITY_KEYS[id].flatMap((key): SecuritySetting[] => {
      const r = ruleFor(db, key);
      if (!r) return [];
      return [{ key, label: r.label, unit: r.unit, kind: r.kind, ...(r.choices ? { choices: r.choices } : {}), ...(r.min !== undefined ? { min: r.min } : {}), ...(r.max !== undefined ? { max: r.max } : {}), value: inForce(db, key) }];
    }),
  }));
  return { groups, second_person_eur: policyValue(db, POLICY_SOD_KEY), cosigners };
}

export interface SecurityChange { key: string; label: string; from: string; to: string }
/** tighten: written at once; loosen: the fresh passkey, then the CFO's; signed: a tightening of a SIGNED_ONLY key, the CFO's passkey. */
type SecurityPlan = { ok: true; tighten: SecurityChange[]; loosen: SecurityChange[]; signed: SecurityChange[] } | { ok: false; code: "unknown_setting" | "refused" | "nothing_changes"; reason: string };

/** What a request would do, against the policy as it stands: which changes tighten, which loosen; or why it is refused. */
export function planSecurityChange(db: DB, changes: readonly { key: string; to: string }[]): SecurityPlan {
  const seen = new Set<string>();
  const real: SecurityChange[] = [];
  for (const c of changes) {
    if (!isSecurityKey(c.key) || !ruleFor(db, c.key)) return { ok: false, code: "unknown_setting", reason: `${c.key} is not a security setting` };
    if (seen.has(c.key)) return { ok: false, code: "refused", reason: `${c.key} is changed twice` };
    seen.add(c.key);
    if (c.key === BANK_KEY_QUORUM_KEY && !notaryRequirement(db)) return { ok: false, code: "refused", reason: "this company has no co-signers yet: with this on, nothing would be paid" };
    if (c.key === BANK_KEY_QUORUM_KEY && c.to === "on" && !bankKeyManifest(db)) return { ok: false, code: "refused", reason: "no bank key is sealed to your co-signers yet: with this on, nothing would be paid" };
    const from = policyValue(db, c.key);
    if (from === c.to && inForce(db, c.key) === c.to) continue;
    const problem = validateChange(db, { key: c.key, from, to: c.to });
    if (problem) return { ok: false, code: "refused", reason: problem };
    real.push({ key: c.key, label: ruleFor(db, c.key)!.label, from, to: c.to });
  }
  if (!real.length) return { ok: false, code: "nothing_changes", reason: "nothing changes: the settings already say this" };
  return { ok: true, tighten: real.filter((c) => !loosens(c) && !SIGNED_ONLY.has(c.key)), loosen: real.filter((c) => loosens(c)), signed: real.filter((c) => !loosens(c) && SIGNED_ONLY.has(c.key)) };
}

export type SecurityChangeResult =
  | { ok: true; applied: SecurityChange[]; proposed: SecurityChange[]; proposal: ProposalRow | null }
  | { ok: false; code: "unknown_setting" | "refused" | "nothing_changes" | "fresh_passkey_required"; reason: string };

/**
 * Applies a request (see the head of this file) in one transaction, all or nothing: the tightening written at once; the
 * loosening (and any change of a SIGNED_ONLY key) as one policy change for the CFO's passkey, a loosening only with
 * `freshPasskey` (the person who asks checked their passkey just now). `by`, `byId`: the signed-in person, signed into
 * the terms where segregation of duties needs a proposer, who then never approves it. `wait`: as proposePolicyChange's. Everything is weighed again
 * inside the write, against the policy as it stands; anything refused rolls the whole request back.
 */
export function changeSecuritySettings(db: DB, changes: readonly { key: string; to: string }[], a: { by: string; byId?: string; freshPasskey: boolean; wait?: AskedWait }, now = new Date()): SecurityChangeResult {
  // A rule for paying by itself that no signature stands behind (written by hand, or by a key that was stopped since) is taken
  // away first: it is off already, and a new one is then weighed, and signed, as what it is: switched on.
  if (changes.some((c) => c.key === SELF_PAY_KEY) && selfPayInForce(db).unsigned) {
    db.transaction(() => {
      const from = policyValue(db, SELF_PAY_KEY);
      db.prepare("UPDATE settings SET value = '', updated_at = ? WHERE key = ?").run(now.toISOString(), SELF_PAY_KEY);
      audit(db, "human", "policy.changed", SELF_PAY_KEY, { key: SELF_PAY_KEY, label: ruleFor(db, SELF_PAY_KEY)!.label, from, to: "", method: TIGHTENED, by: a.by.slice(0, 120) }, now);
    }).immediate();
  }
  const plan = planSecurityChange(db, changes);
  if (!plan.ok) return plan;
  if (plan.loosen.length && !a.freshPasskey) {
    return { ok: false, code: "fresh_passkey_required", reason: `loosening ${plan.loosen.map((c) => c.key).join(", ")} needs a fresh passkey check, then the CFO's passkey over the exact change: nothing was changed` };
  }
  const apart = pqRuleWithBrowserConfirmedRefusal(db, plan.tighten);
  if (apart) return { ok: false, code: "refused", reason: `${apart}: nothing was changed` };
  const proposed = [...plan.loosen, ...plan.signed];
  try {
    const proposal = db.transaction((): ProposalRow | null => {
      for (const c of plan.tighten) {
        const from = policyValue(db, c.key);
        if (loosens({ key: c.key, from, to: c.to })) throw new Error(`${c.key} no longer tightens (it is ${from || "not set"})`);
        db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at").run(c.key, c.to, now.toISOString());
        audit(db, "human", "policy.changed", c.key, { key: c.key, label: c.label, from, to: c.to, method: TIGHTENED, by: a.by.slice(0, 120) }, now);
      }
      if (!proposed.length) return null;
      return proposePolicyChange(db, { changes: proposed.map((c) => ({ key: c.key, to: c.to })), reason: `Security settings: ${proposed.map((c) => `${c.label} ${c.from || "not set"} → ${c.to || "not set"}`).join("; ")}`, signedInAs: a.by, ...(a.byId !== undefined ? { signedInId: a.byId } : {}), ...(a.wait !== undefined ? { wait: a.wait } : {}) }, "human", now);
    }).immediate();
    return { ok: true, applied: plan.tighten, proposed, proposal };
  } catch (e) {
    return { ok: false, code: "refused", reason: `${e instanceof Error ? e.message : String(e)}: nothing was changed` };
  }
}
