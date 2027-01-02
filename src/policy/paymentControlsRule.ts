// The policy keys of the three payment controls of 4 Dec (docs/security/payment-controls.md), on their own with no
// imports, so the CFO policy's rules (src/policy/rules.ts) and what loosens them (src/policy/loosens.ts, pure; the relay
// Worker reads it) read them without the controls' ledger code.
//
//   time.secure_required          "on": nothing begins without a fresh Roughtime quorum (src/time/secureClock.ts)
//   time.secure_max_age_seconds   how old that measurement may be (default 600)
//   approval.second_channel_eur   at or above this, a second confirmation on another channel (src/policy/secondChannel.ts)
//   payee.cooling_hours           a new or changed payee account waits this long (src/policy/payeeCooling.ts)
//   payee.cooling_small_eur       what a cooling account may still be paid
//   payee.micro_verify            "on": a cooling account also needs the one-cent code confirmed

export const SECURE_TIME_REQUIRED = "time.secure_required";
export const SECURE_TIME_MAX_AGE = "time.secure_max_age_seconds";
export const SECOND_CHANNEL_KEY = "approval.second_channel_eur";
export const COOLING_HOURS_KEY = "payee.cooling_hours";
export const COOLING_SMALL_KEY = "payee.cooling_small_eur";
export const MICRO_VERIFY_KEY = "payee.micro_verify";

/**
 * Why a control nobody can complete is not switched on, or made to hold more (1 Jan 2027): it is built and tested, and no
 * page or command reaches its second half, so every payment it holds would wait for ever. Null for any other change. Who
 * has one on keeps it, and may loosen it or switch it off as before.
 */
export function neverCompleted(c: { key: string; from: string; to: string }): string | null {
  if (c.key !== SECOND_CHANNEL_KEY && c.key !== MICRO_VERIFY_KEY) return null;
  if (c.to === "" || c.to === "off" || paymentControlLoosens(c.key, c.from, c.to) !== false) return null;
  return c.key === SECOND_CHANNEL_KEY
    ? "no page or command registers a second device or takes the second confirmation yet, so every payment from this amount up would wait for ever"
    : "no page or command sends the one cent or takes its code yet, so a new or changed account could never be paid";
}

/** The cooling-off periods the CFO may choose, in hours; "0" is off. */
export const COOLING_HOURS_CHOICES = ["0", "24", "48", "72", "120", "168"] as const;
/** The maximum ages of a secure-time measurement the CFO may choose, in seconds. */
export const SECURE_TIME_MAX_AGE_CHOICES = ["60", "300", "600", "1800"] as const;

/**
 * Whether a change of one of these keys loosens the policy, or null for any other key. Off, shorter, higher (an amount
 * a control starts at, or a cooling account may still be paid), older, or anything unreadable loosens.
 */
export function paymentControlLoosens(key: string, from: string, to: string): boolean | null {
  const whole = (v: string) => (/^\d{1,6}$/.test(v) ? Number(v) : null);
  const cents = (v: string) => (/^\d{1,12}\.\d{2}$/.test(v) ? Number(v.replace(".", "")) : null);
  if (key === SECURE_TIME_REQUIRED || key === MICRO_VERIFY_KEY) return from === "on" && to !== "on";
  if (key === SECURE_TIME_MAX_AGE) { const [f, t] = [whole(from), whole(to)]; return t === null || f === null || t > f; }
  if (key === SECOND_CHANNEL_KEY) { const [f, t] = [cents(from), cents(to)]; return f !== null && (t === null || t > f); }
  if (key === COOLING_HOURS_KEY) { const [f, t] = [whole(from), whole(to)]; return t === null || (f !== null && t < f); }
  if (key === COOLING_SMALL_KEY) { const [f, t] = [cents(from), cents(to)]; return t === null || f === null || t > f; }
  return null;
}
