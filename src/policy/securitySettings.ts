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
//     approval.cooldown_minutes); the post-quantum leg (approval.pq_required: src/policy/pqPolicyRule.ts); the
//     call-back (payee.callback_verify: src/policy/fraudDefenseRule.ts); and the second person for a loosening above
//     a threshold (approval.policy_sod_eur: src/policy/policySod.ts).
//
// What a change does is decided by Purser's one rule of what loosens (src/policy/loosens.ts, fail closed: anything it
// cannot read loosens):
//   - a change that only tightens applies at once: written, audited (policy.changed, method tightened_at_once, by whom);
//   - a change that loosens never applies here: it needs a fresh passkey assertion from the person who asks (the route
//     refuses it without one), and then goes as a policy_change through the existing signed path
//     (src/executors/policyChange.ts proposePolicyChange): nothing changes until the CFO signs SHA-256 of its exact
//     terms with the passkey, and above approval.policy_sod_eur a second person signs too (decide(), src/policy/
//     policySod.ts); whoever asked never approves it.
// One request that both tightens and loosens applies the tightening and proposes the loosening; a request refused for
// any change (an unknown key, a value the rule refuses, a loosening without the fresh passkey) changes nothing at all.

import { audit } from "../audit/log.js";
import { AGENTS } from "../config/policy.js";
import type { DB } from "../db/open.js";
import { proposePolicyChange } from "../executors/policyChange.js";
import type { ProposalRow } from "./approvals.js";
import { COOLDOWN_KEY } from "./cooldownRule.js";
import { CALLBACK_KEY } from "./fraudDefenseRule.js";
import { loosens } from "./loosens.js";
import { COOLING_HOURS_KEY, COOLING_SMALL_KEY } from "./paymentControlsRule.js";
import { POLICY_SOD_KEY } from "./policySod.js";
import { PQ_REQUIRED_KEY } from "./pqPolicyRule.js";
import { policyValue, ruleFor, validateChange } from "./rules.js";

export const SECURITY_GROUPS = ["agent_limits", "card_limits", "payee_limits", "four_eyes", "cooling_off", "pq_leg", "callback", "second_person"] as const;
export type SecurityGroup = (typeof SECURITY_GROUPS)[number];

/** The keys of each group, in the order the page shows them: existing policy keys only. */
export const SECURITY_KEYS: Readonly<Record<SecurityGroup, readonly string[]>> = {
  agent_limits: ["ap.alone_eur", ...AGENTS.map((a) => `cap.${a}`)],
  card_limits: AGENTS.flatMap((a) => [`card.${a}.per_tx`, `card.${a}.monthly`]),
  payee_limits: ["approval.anomaly_first_eur", "approval.anomaly_new_payee_eur", COOLING_SMALL_KEY],
  four_eyes: ["approval.four_eyes_eur"],
  cooling_off: [COOLING_HOURS_KEY, COOLDOWN_KEY],
  pq_leg: [PQ_REQUIRED_KEY],
  callback: [CALLBACK_KEY],
  second_person: [POLICY_SOD_KEY],
};
const ALL: ReadonlySet<string> = new Set(Object.values(SECURITY_KEYS).flat());
export const isSecurityKey = (key: string): boolean => ALL.has(key);

export interface SecuritySetting { key: string; label: string; unit: string; kind: string; choices?: readonly string[]; min?: number; max?: number; value: string }
export interface SecurityArea { groups: { id: SecurityGroup; settings: SecuritySetting[] }[]; second_person_eur: string }

/** The area as the company's policy stands: each key with its rule's label, unit, bounds and value. */
export function securityArea(db: DB): SecurityArea {
  const groups = SECURITY_GROUPS.map((id) => ({
    id,
    settings: SECURITY_KEYS[id].flatMap((key): SecuritySetting[] => {
      const r = ruleFor(db, key);
      if (!r) return [];
      return [{ key, label: r.label, unit: r.unit, kind: r.kind, ...(r.choices ? { choices: r.choices } : {}), ...(r.min !== undefined ? { min: r.min } : {}), ...(r.max !== undefined ? { max: r.max } : {}), value: policyValue(db, key) }];
    }),
  }));
  return { groups, second_person_eur: policyValue(db, POLICY_SOD_KEY) };
}

export interface SecurityChange { key: string; label: string; from: string; to: string }
export type SecurityPlan = { ok: true; tighten: SecurityChange[]; loosen: SecurityChange[] } | { ok: false; code: "unknown_setting" | "refused" | "nothing_changes"; reason: string };

/** What a request would do, against the policy as it stands: which changes tighten, which loosen; or why it is refused. */
export function planSecurityChange(db: DB, changes: readonly { key: string; to: string }[]): SecurityPlan {
  const seen = new Set<string>();
  const real: SecurityChange[] = [];
  for (const c of changes) {
    if (!isSecurityKey(c.key) || !ruleFor(db, c.key)) return { ok: false, code: "unknown_setting", reason: `${c.key} is not a security setting` };
    if (seen.has(c.key)) return { ok: false, code: "refused", reason: `${c.key} is changed twice` };
    seen.add(c.key);
    const from = policyValue(db, c.key);
    if (from === c.to) continue;
    const problem = validateChange(db, { key: c.key, from, to: c.to });
    if (problem) return { ok: false, code: "refused", reason: problem };
    real.push({ key: c.key, label: ruleFor(db, c.key)!.label, from, to: c.to });
  }
  if (!real.length) return { ok: false, code: "nothing_changes", reason: "nothing changes: the settings already say this" };
  return { ok: true, tighten: real.filter((c) => !loosens(c)), loosen: real.filter((c) => loosens(c)) };
}

export type SecurityChangeResult =
  | { ok: true; applied: SecurityChange[]; proposed: SecurityChange[]; proposal: ProposalRow | null }
  | { ok: false; code: "unknown_setting" | "refused" | "nothing_changes" | "fresh_passkey_required"; reason: string };

/**
 * Applies a request (see the head of this file): the tightening at once, the loosening as a policy change for the CFO's
 * passkey, and only with `freshPasskey` (the person who asks checked their passkey just now). `by`, `byId`: the
 * signed-in person, signed into a loosening's terms where segregation of duties needs a proposer, who then never
 * approves it. Everything is weighed again here, against the policy as it stands when it runs.
 */
export function changeSecuritySettings(db: DB, changes: readonly { key: string; to: string }[], a: { by: string; byId?: string; freshPasskey: boolean }, now = new Date()): SecurityChangeResult {
  const plan = planSecurityChange(db, changes);
  if (!plan.ok) return plan;
  if (plan.loosen.length && !a.freshPasskey) {
    return { ok: false, code: "fresh_passkey_required", reason: `loosening ${plan.loosen.map((c) => c.key).join(", ")} needs a fresh passkey check, then the CFO's passkey over the exact change: nothing was changed` };
  }
  let proposal: ProposalRow | null = null;
  // The loosening first: refused (by the policy change's own checks), nothing at all is changed.
  if (plan.loosen.length) {
    try {
      proposal = proposePolicyChange(db, { changes: plan.loosen.map((c) => ({ key: c.key, to: c.to })), reason: `Security settings: ${plan.loosen.map((c) => `${c.label} ${c.from || "not set"} → ${c.to || "not set"}`).join("; ")}`, signedInAs: a.by, ...(a.byId !== undefined ? { signedInId: a.byId } : {}) }, "human", now);
    } catch (e) {
      return { ok: false, code: "refused", reason: e instanceof Error ? e.message : String(e) };
    }
  }
  if (plan.tighten.length) {
    db.transaction(() => {
      for (const c of plan.tighten) {
        // Weighed again inside the write: only a change that still tightens the value as it stands is written.
        const from = policyValue(db, c.key);
        if (loosens({ key: c.key, from, to: c.to })) throw new Error(`${c.key} no longer tightens (it is ${from || "not set"}): the tightening was not written`);
        db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at").run(c.key, c.to, now.toISOString());
        audit(db, "human", "policy.changed", c.key, { key: c.key, label: c.label, from, to: c.to, method: "tightened_at_once", by: a.by.slice(0, 120) }, now);
      }
    }).immediate();
  }
  return { ok: true, applied: plan.tighten, proposed: plan.loosen, proposal };
}
