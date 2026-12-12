// Agent passports meet the open agent-payment protocols (12 Dec 2026). Purser does not replace them; it decides, before
// a company's agent uses them, whether this payment is within the CFO's passport, and hands the protocol exactly that
// and no more.
//
//   OpenAI and Stripe's Agentic Commerce Protocol (ACP, spec 2026-04-17, Delegate Payment): a credential is tokenized
//   for a merchant under an Allowance: { reason: "one_time", max_amount (minor units), currency (lowercase ISO 4217),
//   checkout_session_id, merchant_id, expires_at }. acpSpend checks the agent's signed request (which names the checkout
//   session) against the passport and reserves it on Purser's counter, then builds the allowance from what was checked:
//   one reservation, one allowance, for one session (money-path re-review, 12 Dec). It never takes an answer handed in,
//   so no answer can be reused or forged. It expires no later than the passport or fifteen minutes on.
//   Over the passport there is no allowance: the CFO signs on Purser first.
//
// The answer is the input to the agent's own PSP call; Purser holds no card and sends nothing here.

import { z } from "zod";
import { checkSpend, type SpendContext } from "./passport.js";

export const AcpAllowance = z.object({
  reason: z.literal("one_time"),
  max_amount: z.number().int().min(1),
  currency: z.string().regex(/^[a-z]{3}$/),
  checkout_session_id: z.string().min(1).max(200),
  merchant_id: z.string().min(1).max(200),
  expires_at: z.string(),
}).strict();
export type AcpAllowance = z.infer<typeof AcpAllowance>;

const Session = z.object({ checkout_session_id: z.string().min(1).max(200), merchant_id: z.string().min(1).max(200) }).strict();

/**
 * Checks and reserves one spend for one ACP checkout session, and builds its Allowance; or says why there is none.
 * The agent's signed request must name this session, this merchant as payee, and this amount and currency: a request
 * made for another session, or used a second time, is refused before anything is reserved again.
 */
export async function acpSpend(passport: unknown, request: unknown, signature: unknown, o: Omit<SpendContext, "expect"> & { amount_cents: number; currency: string }, session: unknown): Promise<{ ok: true; allowance: AcpAllowance } | { ok: false; code: string; reason: string; ask?: string }> {
  const s = Session.safeParse(session);
  if (!s.success) return { ok: false, code: "session_malformed", reason: "the checkout session cannot be read" };
  const answer = await checkSpend(passport, request, signature, { ...o, expect: { payee: s.data.merchant_id, amount_cents: o.amount_cents, currency: o.currency, checkout_session_id: s.data.checkout_session_id } });
  if (!answer.ok) return answer.code === "needs_cfo" ? { ok: false, code: "needs_cfo", reason: "over the passport: the CFO signs this payment on Purser first; no allowance is made", ...(answer.ask ? { ask: answer.ask } : {}) } : { ok: false, code: answer.code, reason: answer.reason };
  const c = answer.charge;
  const until = Math.min(Date.parse(c.passport_valid_until), o.now.getTime() + 15 * 60_000);
  if (c.checkout_session_id !== s.data.checkout_session_id) return { ok: false, code: "not_this_charge", reason: "the checked request is not for this checkout session" };
  if (!Number.isFinite(until) || until <= o.now.getTime()) return { ok: false, code: "expired", reason: "the passport ends before an allowance could" };
  return { ok: true, allowance: AcpAllowance.parse({ reason: "one_time", max_amount: c.amount_cents, currency: c.currency.toLowerCase(), checkout_session_id: c.checkout_session_id, merchant_id: c.payee, expires_at: new Date(until).toISOString() }) };
}
