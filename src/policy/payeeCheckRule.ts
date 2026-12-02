// The Verification of Payee policy setting (v1.7.0), on its own with no imports, so the CFO policy's rules
// (src/policy/rules.ts) and what loosens them (src/policy/loosens.ts, pure) read it without the ledger's code.

/** The CFO policy setting: how many hours a signed payee check (terms v2, payee_check.checked_at) stays good for execution. */
export const PAYEE_CHECK_AGE_KEY = "approval.payee_check_max_age_hours";
/** The ages the CFO may choose, in hours; a shorter one tightens, a longer one loosens. */
export const PAYEE_CHECK_AGE_CHOICES = ["1", "4", "24", "72"] as const;
/** The default: a day. */
export const PAYEE_CHECK_AGE_DEFAULT = "24";

/** Whether a change of the age loosens the policy: longer, or anything that is not a whole number of hours. */
export function payeeCheckAgeLoosens(from: string, to: string): boolean {
  const whole = (v: string) => (/^\d{1,5}$/.test(v) ? Number(v) : null);
  const [f, t] = [whole(from), whole(to)];
  return t === null || f === null || t > f;
}
