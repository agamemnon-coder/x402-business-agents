// The CFO policy setting of shared fraud intelligence (docs/security/fraud-intel.md), on its own with no imports, so the
// policy's rules (src/policy/rules.ts) and what loosens them (src/policy/loosens.ts, pure; the relay Worker reads it)
// read it without the client's code.
//
//   fraud_intel.check  "on": a payment code would pay alone is first checked against shared fraud intelligence, and
//                      goes to the CFO when its payee was reported (a match) or when no check is on record for its exact
//                      terms. "off" (the default, per company): nothing is checked, and nothing changes. A match
//                      recorded for a payment holds it either way.

export const FRAUD_INTEL_KEY = "fraud_intel.check";
export const FRAUD_INTEL_CHOICES = ["off", "on"] as const;
export const FRAUD_INTEL_DEFAULT = "off";

/** Turning the check off, or anything that is not "on", loosens (Face ID); turning it on tightens. */
export function fraudIntelLoosens(from: string, to: string): boolean {
  return from === "on" && to !== "on";
}
