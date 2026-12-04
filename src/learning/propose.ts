// A suggestion from the CFO's past decisions becomes a policy_change proposal, and nothing more: it waits for the CFO's
// Face ID like any other change (src/executors/policyChange.ts), and only that signature applies it. Learning never
// changes a limit on its own.
//
// 4 Dec (posture review): one that loosens the policy carries a cooling-off in its signed terms and is approved only by
// the CFO's passkey (./guard.ts); one that tightens is filed as before.

import type { Actor } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { proposePolicyChange } from "../executors/policyChange.js";
import type { ProposalRow } from "../policy/approvals.js";
import { loosens } from "../policy/loosens.js";
import { currentPolicy, policyValue } from "../policy/rules.js";
import { LEARNED_DECIDE_WINDOW_MS, learnedTerms } from "./guard.js";
import { suggestions, type Suggestion } from "./precedent.js";
import { labelledCases } from "./records.js";

/** The suggestions this runner's records hold now, against the policy as it stands. */
export function suggestionsNow(db: DB): Suggestion[] {
  return suggestions(labelledCases(db), currentPolicy(db).map((r) => ({ key: r.key, label: r.label, value: r.value })));
}

/**
 * Files a suggestion as a policy_change proposal from its agent, PENDING_APPROVAL. A pattern without a setting is
 * refused. The setting is unchanged until the CFO approves and the change executes; a loosening one not before its
 * cooling-off is over, and only with the CFO's passkey.
 */
export function proposeSuggestion(db: DB, s: Suggestion, now = new Date()): ProposalRow {
  if (!s.key || !s.to) throw new Error("this pattern has no setting to change: nothing to propose");
  const reason = `Learned from the CFO's past decisions: ${s.evidence.join(", ")} were all signed. ${s.text}`;
  if (!loosens({ key: s.key, from: policyValue(db, s.key), to: s.to })) {
    return proposePolicyChange(db, { changes: [{ key: s.key, to: s.to }], reason: reason.slice(0, 500) }, s.agent as Actor, now);
  }
  const learned = learnedTerms(s.evidence, now);
  const said = ` It loosens the policy, so it waits a cooling-off of ${learned.cooling_hours} hours (until ${learned.cooling_until}) and only the CFO's Face ID approves it.`;
  return proposePolicyChange(db, {
    changes: [{ key: s.key, to: s.to }], reason: `${reason.slice(0, 500 - said.length)}${said}`, learned,
    ttlMs: Date.parse(learned.cooling_until) - now.getTime() + LEARNED_DECIDE_WINDOW_MS,
  }, s.agent as Actor, now);
}
