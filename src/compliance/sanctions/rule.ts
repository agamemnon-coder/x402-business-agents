// The CFO policy's settings of the sanctions screening (src/compliance/sanctions/gate.ts), on their own with no imports,
// so the policy's rules (src/policy/rules.ts) and what loosens them (src/policy/loosens.ts, pure) read them.
//
//   sanctions.match_threshold  how close a name must come to a listed one to hold the payment for a person (0.85 to
//                              0.95; 0.88 by default). Higher holds fewer: a loosening.
//   sanctions.max_age_days     the list is stale once its last update is older than this (7 days by default). More days
//                              is a loosening.
//   sanctions.stale_hold       what a stale (or missing) list holds: "above_limit" (the default) holds every payment
//                              above the limit to pay alone until the list is updated; "all" holds every payment; "off"
//                              only warns. Each step towards "off" is a loosening.

export const SANCTIONS_THRESHOLD_KEY = "sanctions.match_threshold";
export const SANCTIONS_MAX_AGE_KEY = "sanctions.max_age_days";
export const SANCTIONS_STALE_HOLD_KEY = "sanctions.stale_hold";

export const SANCTIONS_THRESHOLD_CHOICES = ["0.85", "0.88", "0.90", "0.92", "0.95"] as const;
export const SANCTIONS_THRESHOLD_DEFAULT = "0.88";
export const SANCTIONS_MAX_AGE_CHOICES = ["1", "2", "3", "7", "14", "30"] as const;
export const SANCTIONS_MAX_AGE_DEFAULT = "7";
export const SANCTIONS_STALE_HOLD_CHOICES = ["all", "above_limit", "off"] as const;
export const SANCTIONS_STALE_HOLD_DEFAULT = "above_limit";

/** Whether a change of a sanctions setting loosens the policy; null for any other key. Unreadable values loosen. */
export function sanctionsLoosens(key: string, from: string, to: string): boolean | null {
  // An unset (or empty) value is the default in force, as src/policy/fraudDefenseRule.ts reads it: from "" to a looser
  // value than the default loosens.
  const fallback = key === SANCTIONS_THRESHOLD_KEY ? SANCTIONS_THRESHOLD_DEFAULT : key === SANCTIONS_MAX_AGE_KEY ? SANCTIONS_MAX_AGE_DEFAULT : SANCTIONS_STALE_HOLD_DEFAULT;
  if (from.trim() === "") from = fallback;
  const num = (v: string) => (/^\d+(\.\d+)?$/.test(v) ? Number(v) : null);
  if (key === SANCTIONS_THRESHOLD_KEY || key === SANCTIONS_MAX_AGE_KEY) {
    const [a, b] = [num(from), num(to)];
    return b === null || (a !== null && b > a);
  }
  if (key === SANCTIONS_STALE_HOLD_KEY) {
    const order = SANCTIONS_STALE_HOLD_CHOICES as readonly string[];
    const [a, b] = [order.indexOf(from), order.indexOf(to)];
    return b < 0 || (a >= 0 && b > a);
  }
  return null;
}
