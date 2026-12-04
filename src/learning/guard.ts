// The guard on a learned suggestion that loosens the policy (posture review, 4 Dec). Precedent learning turns "the CFO
// signed every one of three or more" into a suggested policy change (./precedent.ts). That opens a slow ramp: a supplier
// gets small amounts signed, then a suggestion to raise a limit arrives, and the CFO's trust in the pattern does the
// rest. So a suggestion that loosens (a higher limit, a wider tolerance, a payee or merchant allowed: whatever
// src/policy/loosens.ts calls loosening) is filed with a cooling-off in its signed terms (`learned`), and:
//   - it cannot be approved, nor carried out, sooner than its cooling_until: LEARNED_COOLING_HOURS (24) after it was
//     proposed, or longer when the operator sets PURSER_LEARNED_COOLING_HOURS (24 to 720; never shorter);
//   - only the CFO's own passkey (Face ID) approves it: never a typed hash, the web page's prefix or code;
//   - both are checked when it is approved (src/policy/approvals.ts decide) and again by the execution guard
//     (src/executors/policyChange.ts), so an approval written around decide() is refused all the same.
// Why 24 hours: a full day puts at least one night and one fresh look between the pattern and the signature, the same
// as the delay before a new alert target hears anything (cloud/src/activation.ts) and the production floor of a new
// approval key's cooling-off (APPROVAL_KEY_COOLING_HOURS). A suggestion is never urgent: nothing waits on it to pay.
// A suggestion that tightens the policy is filed as before, without either.

import type { DB } from "../db/open.js";

export const LEARNED_COOLING_HOURS = 24;
/** The operator's longer cooling-off, in hours (24 to 720); anything else is the default. */
export const LEARNED_COOLING_ENV = "PURSER_LEARNED_COOLING_HOURS";
const MAX_COOLING_HOURS = 720;
/** How long a learned loosening stays open for the CFO after its cooling-off ends. */
export const LEARNED_DECIDE_WINDOW_MS = 7 * 24 * 60 * 60_000;

/** What a learned loosening carries in its signed terms. */
// A type, not an interface: it sits in terms, whose values must all be Json (src/lib/terms.ts).
export type LearnedTerms = {
  /** The signed cases it was learned from (P-0003, ...). */
  evidence: string[];
  loosens: true;
  /** Whole hours, as a string: terms carry no JSON numbers (src/lib/terms.ts). */
  cooling_hours: string;
  /** ISO, whole seconds: not approved or carried out before this. */
  cooling_until: string;
};

/** The cooling-off in force: the operator's, when it is a whole number of hours from 24 to 720; else 24. */
export function learnedCoolingHours(env: Record<string, string | undefined> = typeof process !== "undefined" ? process.env : {}): number {
  const v = env[LEARNED_COOLING_ENV];
  const n = v !== undefined && /^\d{1,4}$/.test(v) ? Number(v) : NaN;
  return n >= LEARNED_COOLING_HOURS && n <= MAX_COOLING_HOURS ? n : LEARNED_COOLING_HOURS;
}

const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");

/** The `learned` terms of a loosening suggestion proposed at `now`. */
export function learnedTerms(evidence: string[], now: Date, hours = learnedCoolingHours()): LearnedTerms {
  return { evidence: evidence.slice(0, 50), loosens: true, cooling_hours: String(hours), cooling_until: iso(now.getTime() + hours * 60 * 60_000) };
}

/**
 * Why a learned loosening may not be approved or carried out now by this method, or null: it may (or it is no learned
 * loosening). Its cooling-off is the later of what its signed terms say and the default from when it was proposed, so
 * terms written with a shorter one gain nothing.
 */
export function learnedRefusal(p: { proposal_id: string; kind: string; terms_json: string; created_at: string }, method: string | null, now: Date): string | null {
  if (p.kind !== "policy_change") return null;
  let learned: Partial<LearnedTerms> | undefined;
  try { learned = (JSON.parse(p.terms_json) as { learned?: Partial<LearnedTerms> }).learned; } catch { return `${p.proposal_id}: its terms cannot be read`; }
  if (!learned) return null;
  const signed = typeof learned.cooling_until === "string" ? Date.parse(learned.cooling_until) : NaN;
  const floor = Date.parse(p.created_at) + LEARNED_COOLING_HOURS * 60 * 60_000;
  const until = Math.max(Number.isFinite(signed) ? signed : Infinity, Number.isFinite(floor) ? floor : Infinity);
  if (!(now.getTime() >= until)) {
    return `${p.proposal_id} is a learned suggestion that loosens the policy: it is in its cooling-off until ${Number.isFinite(until) ? iso(until) : "a time that cannot be read"}, and nothing approves or applies it before then`;
  }
  if (method !== "passkey") return `${p.proposal_id} is a learned suggestion that loosens the policy: only the CFO's own passkey (Face ID) approves it, never a typed hash or code`;
  return null;
}

/** The method of a proposal's approval, as recorded; null when it has none. */
export function approvalMethod(db: DB, proposalId: string): string | null {
  return (db.prepare("SELECT method FROM approvals WHERE proposal_id = ? AND decision = 'APPROVED'").get(proposalId) as { method: string } | undefined)?.method ?? null;
}
