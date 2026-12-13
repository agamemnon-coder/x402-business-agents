// "Would this payment pass?", answered without paying (13 Dec 2026, the owner: a dry-run for companies and their AI
// agents). GET /for-agents/simulate takes one payment's plain facts as query parameters and answers, the same way every
// time, who would have to act before Purser pays it under Purser Cloud's default rules for a company, and why. Nothing
// is stored, sent, proposed or paid: the answer is computed from the query alone, and says so.
//
// It reads the defaults, it does not run the engine. A real company's engine checks more (the execution guard over the
// signed terms, fraud and payee checks, sanctions, FX and fee ceilings, the anomaly model, the pilot cap) and a CFO may
// have signed other limits; so the answer is labelled a simulation, and the decision is only ever the engine's and the
// CFO's. The thresholds are the code's own constants, imported, so the simulator cannot drift from them.
//
// The query is untrusted input (CLAUDE.md, invariant 6): parsed with zod first; anything it cannot read is refused with
// the reason (400), never guessed. Money is integer cents throughout.

import { z } from "zod";

/** src/policy/rules.ts FIRST_PAYMENT_EUR, NEW_PAYEE_EUR and src/policy/companyDefaults.ts FOUR_EYES_DEFAULT_EUR. */
export const SIM_DEFAULTS = { FIRST_PAYMENT_EUR: "250.00", NEW_PAYEE_EUR: "1000.00", FOUR_EYES_DEFAULT_EUR: "10000.00" } as const;
const { FIRST_PAYMENT_EUR, NEW_PAYEE_EUR, FOUR_EYES_DEFAULT_EUR } = SIM_DEFAULTS;

/** "1234.56" as integer cents; at most 12 digits before the point and 2 after. */
const cents = (s: string): number => {
  const [w, f = ""] = s.split(".");
  return Number(w) * 100 + Number(f.padEnd(2, "0"));
};
const Amount = z.string().regex(/^\d{1,12}(\.\d{1,2})?$/, "a plain amount such as 1250.00");

export const SimulateQuery = z.object({
  /** The payment's amount in EUR (the defaults are set in EUR). */
  amount_eur: Amount,
  /** The payee: paid before, new, or a known payee whose bank account changed. */
  payee: z.enum(["known", "new", "changed_account"]).default("known"),
  /** Whether this is the company's first payment to anyone through Purser. */
  first_payment: z.enum(["yes", "no"]).default("no"),
  /** The limit the CFO signed for code to pay alone, in EUR; absent means none signed, so the CFO signs every payment. */
  alone_limit_eur: Amount.optional(),
  /** Whether the CFO's emergency stop is on. */
  emergency_stop: z.enum(["on", "off"]).default("off"),
}).strict();
export type SimulateInput = z.infer<typeof SimulateQuery>;

export type Verdict = "code_pays_alone" | "cfo_face_id" | "two_people" | "held" | "refused";

export interface SimulateAnswer {
  schema: "purser.simulate/v1";
  /** Would it be paid with no person acting (code_pays_alone), or who must act first. */
  verdict: Verdict;
  would_pass_without_a_person: boolean;
  says: string;
  /** Each rule the answer read, in order, and what it gave. */
  checks: { rule: string; result: "pass" | "needs_person" | "needs_two_people" | "held" | "refused"; why: string; source: string }[];
  /** What a real company's engine checks too, which this cannot. */
  not_simulated: string[];
  input: SimulateInput;
  nothing_paid: true;
  simulation: true;
  test_money_only: true;
}

const NOT_SIMULATED = [
  "the execution guard: the CFO's signature over SHA-256 of the exact terms, re-checked with the window before any transfer",
  "fraud, payee and sanctions checks, verification of payee, the anomaly model",
  "FX quote, fee ceiling and the funding balance",
  "limits the CFO signed other than the one given, the hourly and daily caps on paying alone, the pilot cap",
];

const eur = (c: number) => `EUR ${(c / 100).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** The answer from fixed rules (no model), each rule's result, and what it did not check. */
export function simulatePayment(input: SimulateInput): SimulateAnswer {
  const amount = cents(input.amount_eur);
  const checks: SimulateAnswer["checks"] = [];
  const done = (verdict: Verdict, says: string): SimulateAnswer => ({
    schema: "purser.simulate/v1", verdict, would_pass_without_a_person: verdict === "code_pays_alone", says, checks, not_simulated: NOT_SIMULATED, input, nothing_paid: true, simulation: true, test_money_only: true,
  });
  if (amount <= 0) {
    checks.push({ rule: "amount", result: "refused", why: "a payment of nothing is not a payment", source: "src/policy/rules.ts" });
    return done("refused", "Refused: the amount must be above zero.");
  }
  if (input.emergency_stop === "on") {
    checks.push({ rule: "emergency stop", result: "refused", why: "the CFO's emergency stop is on: nothing is paid until the CFO lifts it with Face ID", source: "src/policy/emergencyStop.ts" });
    return done("refused", "Refused: the emergency stop is on. Nothing is paid until the CFO lifts it with Face ID.");
  }
  checks.push({ rule: "emergency stop", result: "pass", why: "off", source: "src/policy/emergencyStop.ts" });
  if (input.payee === "changed_account") {
    checks.push({ rule: "call-back on a changed account", result: "held", why: "a changed bank account is paid nothing until a person has called the supplier back on a contact from before the change and recorded it with their passkey (on by default for a company)", source: "src/policy/callbackVerify.ts" });
    return done("held", "Held: the payee's bank account changed. A person calls the supplier back first; then the CFO signs.");
  }
  const fourEyes = cents(FOUR_EYES_DEFAULT_EUR);
  if (amount > fourEyes) {
    checks.push({ rule: "four eyes", result: "needs_two_people", why: `above ${eur(fourEyes)}: the passkeys of two different people over the same exact terms`, source: "src/policy/fourEyes.ts" });
    return done("two_people", `Two people: above ${eur(fourEyes)}, two different people sign the exact terms with their passkeys (the CFO and one more).`);
  }
  checks.push({ rule: "four eyes", result: "pass", why: `at most ${eur(fourEyes)}`, source: "src/policy/fourEyes.ts" });
  const reasons: string[] = [];
  const first = cents(FIRST_PAYMENT_EUR), fresh = cents(NEW_PAYEE_EUR);
  if (input.first_payment === "yes" && amount > first) { checks.push({ rule: "first payment", result: "needs_person", why: `the company's first payment, above ${eur(first)}`, source: "src/policy/rules.ts FIRST_PAYMENT_EUR" }); reasons.push(`a first payment above ${eur(first)}`); }
  if (input.payee === "new" && amount > fresh) { checks.push({ rule: "new payee", result: "needs_person", why: `a new payee, above ${eur(fresh)}`, source: "src/policy/rules.ts NEW_PAYEE_EUR" }); reasons.push(`a new payee above ${eur(fresh)}`); }
  const alone = input.alone_limit_eur === undefined ? null : cents(input.alone_limit_eur);
  if (alone === null) { checks.push({ rule: "limit to pay alone", result: "needs_person", why: "no limit signed by the CFO: the CFO signs every payment", source: "src/policy/aloneLimit.ts" }); reasons.push("no limit signed for code to pay alone"); }
  else if (amount > alone) { checks.push({ rule: "limit to pay alone", result: "needs_person", why: `above the CFO's signed limit of ${eur(alone)}`, source: "src/policy/aloneLimit.ts" }); reasons.push(`above the CFO's limit of ${eur(alone)}`); }
  else checks.push({ rule: "limit to pay alone", result: "pass", why: `within the CFO's signed limit of ${eur(alone)}`, source: "src/policy/aloneLimit.ts" });
  if (reasons.length) return done("cfo_face_id", `The CFO signs with Face ID: ${reasons.join("; ")}. The passkey signs SHA-256 of the exact terms; one changed cent is refused.`);
  return done("code_pays_alone", `Code would pay it alone: within the CFO's signed limit and no rule asks a person. The engine still runs its own checks first (listed under not_simulated).`);
}

/** From a URL's query: the answer, or the reason it cannot be read (400). Repeated keys are refused. */
export function simulateFromQuery(search: URLSearchParams): { status: 200; body: SimulateAnswer } | { status: 400; body: { error: string } } {
  const keys = [...search.keys()];
  if (keys.length > 8 || new Set(keys).size !== keys.length) return { status: 400, body: { error: "each fact once, at most 8" } };
  const parsed = SimulateQuery.safeParse(Object.fromEntries(search));
  if (!parsed.success) return { status: 400, body: { error: parsed.error.issues.map((i) => `${i.path.join(".") || "query"}: ${i.message}`).join("; ").slice(0, 400) } };
  return { status: 200, body: simulatePayment(parsed.data) };
}
