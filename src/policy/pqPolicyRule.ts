// The post-quantum approval's two policy keys (4 Dec review, M1 and L1), on their own with no imports, so the CFO
// policy's rules (src/policy/rules.ts) and what loosens them (src/policy/loosens.ts, pure; the relay Worker reads it)
// read them without the passkey code.
//
//   approval.pq_required      "on": every passkey approval also needs its bound post-quantum leg's signature over the
//                             same terms, in force from the company's first leg (src/passkey/pqLegGuard.ts pqRequired).
//                             On for a new company by default; switched on or off only by a CFO-signed policy change.
//                             Since 10 Dec 2026 (X-PLAN-029) also Purser Cloud's default for every real company
//                             (src/policy/companyDefaults.ts CLOUD_COMPANY_DEFAULTS, REAL_COMPANY_PQ_REQUIRED_DEFAULT),
//                             written at its engine's seed or next start where it has no value; since 21 Dec 2026 on for the public
//                             demo too (DEMO_PQ_REQUIRED_DEFAULT). Its absence is the CFO's recorded exception: a signed change to
//                             "off", a loosening (from the written "on", approved with the passkey and, while in force,
//                             the leg).
//   approval.pq_pin_fallback  "on": a leg that says it was unlocked with a PIN (purser-uv "pin") counts. Off by default;
//                             counts only when the CFO's signed policy change that switched it on verifies (pinFallbackAllowed).

export const PQ_REQUIRED_KEY = "approval.pq_required";
export const PQ_PIN_FALLBACK_KEY = "approval.pq_pin_fallback";

/**
 * The requirement for a real company in Purser Cloud (X-PLAN-029): on. The public demo's: on too since 21 Dec 2026 (the
 * owner: "Face ID combined with PQC was the thing"; off before). It is in force from a company's first leg, so a visitor
 * whose device makes none still signs with the passkey alone; one whose device made one can no longer leave it out.
 */
export const REAL_COMPANY_PQ_REQUIRED_DEFAULT = "on";
export const DEMO_PQ_REQUIRED_DEFAULT = "on";

/**
 * Whether a change of one of these keys loosens the policy, or null for any other key: the requirement from "on" to
 * anything else; the PIN fallback to "on" from anything else. A real company's default is written as "on"
 * (X-PLAN-029), so switching it off is a loosening like any "on" to "off".
 */
export function pqPolicyLoosens(key: string, from: string, to: string): boolean | null {
  if (key === PQ_REQUIRED_KEY) return from === "on" && to !== "on";
  if (key === PQ_PIN_FALLBACK_KEY) return from !== "on" && to === "on";
  return null;
}
