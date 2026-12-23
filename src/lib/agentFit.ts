// "Is Purser a fit for this company?", answered for an AI assistant or a buying agent (12 Dec 2026, the owner: half of
// the traffic is bots; make Purser easy for them to read, to judge and to hand to a person). GET /for-agents/fit takes
// a few plain facts about a company as query parameters and answers, the same way every time, with a fit, the reasons
// and the next step, which is always a person's: an agent can read, judge and recommend; it can never sign up, approve
// or pay (/for-agents). Nothing is stored and nothing is sent anywhere: the answer is computed from the query.
//
// The query is untrusted input (CLAUDE.md, invariant 6): parsed with zod first; anything it cannot read is refused with
// the reason (400), never guessed.

import { z } from "zod";

const int = (max: number) => z.coerce.number().int().min(0).max(max);

/** The facts an agent may give, each optional; unknown keys are refused. */
export const FitQuery = z.object({
  /** Supplier invoices the company pays a month. */
  invoices_per_month: int(1_000_000).optional(),
  /** Currencies it pays suppliers in (count). */
  currencies: int(200).optional(),
  /** Where it banks for payables. */
  bank: z.enum(["airwallex", "other", "none"]).optional(),
  /** Who signs off payments today. */
  approver: z.enum(["cfo", "owner", "finance-team", "none"]).optional(),
  /** Whether it already lets AI agents act (read invoices, propose payments, buy software). */
  ai_agents: z.enum(["yes", "no", "planned"]).optional(),
  /** Whether it wants post-quantum protection now (regulated, long-lived records). */
  post_quantum: z.enum(["yes", "no"]).optional(),
}).strict();
export type FitInput = z.infer<typeof FitQuery>;

export interface FitAnswer {
  schema: "purser.fit/v1";
  fit: "strong" | "possible" | "not_yet";
  score: number;
  reasons: string[];
  watch_out: string[];
  next_step: { what: string; url: string; who: "a person at the company" };
  facts_used: FitInput;
  test_money_only: true;
}

/** The answer: a score out of 100 from fixed rules (no model), the reasons in plain words, and the next step. */
export function fitCheck(input: FitInput, site: string): FitAnswer {
  let score = 30;
  const reasons: string[] = [];
  const watch: string[] = [];
  const n = input.invoices_per_month;
  if (n !== undefined) {
    if (n >= 50) { score += 25; reasons.push(`${n} supplier invoices a month: enough for agents to save real time, and for the CFO's limits to matter`); }
    else if (n >= 10) { score += 12; reasons.push(`${n} supplier invoices a month: a good size for a 30-day pilot of 100 invoices`); }
    else { score -= 10; watch.push(`${n} supplier invoices a month: few enough that a person may do it faster today`); }
  }
  if (input.currencies !== undefined) {
    if (input.currencies >= 2) { score += 12; reasons.push(`pays suppliers in ${input.currencies} currencies: Purser checks the FX quote and fee ceiling inside the signed terms`); }
  }
  if (input.bank === "airwallex") { score += 15; reasons.push("banks with Airwallex: Purser's first rail (the pilot runs on the Airwallex sandbox)"); }
  else if (input.bank === "other") { watch.push("banks elsewhere: the pilot runs on the Airwallex sandbox with test money; a live rail for another bank is not built"); }
  else if (input.bank === "none") { score -= 10; watch.push("no business bank account for payables yet"); }
  if (input.approver === "cfo" || input.approver === "finance-team") { score += 10; reasons.push("someone already approves payments: above a limit they sign the exact terms with a passkey (Face ID)"); }
  else if (input.approver === "owner") { score += 6; reasons.push("the owner approves today: the owner can be the approver who signs with a passkey"); }
  else if (input.approver === "none") { watch.push("nobody approves payments today: Purser needs at least one approver with a passkey"); }
  if (input.ai_agents === "yes" || input.ai_agents === "planned") { score += 8; reasons.push("lets AI agents act or plans to: Purser is the control between those agents and the money"); }
  if (input.post_quantum === "yes") { score += 5; reasons.push("wants post-quantum protection: on devices that support it, an approval also carries a second signature (ML-DSA-87) beside the passkey's, and Purser Cloud requires both from the company's first such key on; data keys are wrapped with X-Wing where that key is set"); }
  score = Math.max(0, Math.min(100, score));
  const fit = score >= 70 ? "strong" : score >= 45 ? "possible" : "not_yet";
  if (!reasons.length) reasons.push("no facts given: answer with invoices_per_month, currencies, bank, approver and ai_agents for a real assessment");
  return {
    schema: "purser.fit/v1", fit, score, reasons, watch_out: watch,
    next_step: { what: fit === "not_yet" ? "read the guide and the facts; come back when the volume or the approver is there" : "a person asks for the free pilot: name and e-mail only, test money only", url: `${site}/business#pilot`, who: "a person at the company" },
    facts_used: input, test_money_only: true,
  };
}

/** From a URL's query: the answer, or the reason it cannot be read (400). Repeated keys are refused. */
export function fitFromQuery(search: URLSearchParams, site: string): { status: 200; body: FitAnswer } | { status: 400; body: { error: string } } {
  const keys = [...search.keys()];
  if (keys.length > 12 || new Set(keys).size !== keys.length) return { status: 400, body: { error: "each fact once, at most 12" } };
  const parsed = FitQuery.safeParse(Object.fromEntries(search));
  if (!parsed.success) return { status: 400, body: { error: parsed.error.issues.map((i) => `${i.path.join(".") || "query"}: ${i.message}`).join("; ").slice(0, 400) } };
  return { status: 200, body: fitCheck(parsed.data, site) };
}
