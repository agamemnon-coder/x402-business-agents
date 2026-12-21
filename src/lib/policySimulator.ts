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
// 21 Dec 2026: the rules are src/lib/policySimulatorCore.ts (no import), so a page can run the same text in the browser
// (the WebMCP tool simulate_policy, src/redesign/webMcp.ts); this module is the server's parsing around them.
//
// The query is untrusted input (CLAUDE.md, invariant 6): parsed with zod first; anything it cannot read is refused with
// the reason (400), never guessed. Money is integer cents throughout.

import { z } from "zod";
import { SIM_AMOUNT, SIM_DEFAULTS, SIM_ON_OFF, SIM_PAYEES, SIM_YES_NO, simulatePayment, type SimulateAnswer } from "./policySimulatorCore.js";

export { SIM_DEFAULTS, simulatePayment };
export type { SimulateAnswer, SimulateInput, Verdict } from "./policySimulatorCore.js";

const Amount = z.string().regex(SIM_AMOUNT, "a plain amount such as 1250.00");

export const SimulateQuery = z.object({
  /** The payment's amount in EUR (the defaults are set in EUR). */
  amount_eur: Amount,
  /** The payee: paid before, new, or a known payee whose bank account changed. */
  payee: z.enum(SIM_PAYEES).default("known"),
  /** Whether this is the company's first payment to anyone through Purser. */
  first_payment: z.enum(SIM_YES_NO).default("no"),
  /** The limit the CFO signed for code to pay alone, in EUR; absent means none signed, so the CFO signs every payment. */
  alone_limit_eur: Amount.optional(),
  /** Whether the CFO's emergency stop is on. */
  emergency_stop: z.enum(SIM_ON_OFF).default("off"),
}).strict();

/** From a URL's query: the answer, or the reason it cannot be read (400). Repeated keys are refused. */
export function simulateFromQuery(search: URLSearchParams): { status: 200; body: SimulateAnswer } | { status: 400; body: { error: string } } {
  const keys = [...search.keys()];
  if (keys.length > 8 || new Set(keys).size !== keys.length) return { status: 400, body: { error: "each fact once, at most 8" } };
  const parsed = SimulateQuery.safeParse(Object.fromEntries(search));
  if (!parsed.success) return { status: 400, body: { error: parsed.error.issues.map((i) => `${i.path.join(".") || "query"}: ${i.message}`).join("; ").slice(0, 400) } };
  return { status: 200, body: simulatePayment(parsed.data) };
}
