// Agent passports meet the open agent-payment protocols (12 Dec 2026). Purser does not replace them; it decides, before
// a company's agent uses them, whether this payment is within the CFO's passport, and hands the protocol exactly that
// and no more.
//
//   OpenAI and Stripe's Agentic Commerce Protocol (ACP, spec 2026-04-17, Delegate Payment): a credential is tokenized
//   for a merchant under an Allowance: { reason: "one_time", max_amount (minor units), currency (lowercase ISO 4217),
//   checkout_session_id, merchant_id, expires_at }. acpAllowance builds it only from a checkSpend answer that is ok,
//   for exactly the amount and currency that were checked, expiring no later than the passport or fifteen minutes on.
//   Over the passport there is no allowance: the CFO signs on Purser first.
//
// The answer is the input to the agent's own PSP call; Purser holds no card and sends nothing here.

import { z } from "zod";
import type { SpendAnswer, SpendRequest } from "./passport.js";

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
 * The ACP Allowance for a spend that Purser found within the passport, or why there is none. The request must be the
 * one that was checked (same passport); its payee must be the ACP merchant.
 */
export function acpAllowance(answer: SpendAnswer, request: SpendRequest, session: unknown, o: { now: Date; passportValidUntil: string }): { ok: true; allowance: AcpAllowance } | { ok: false; code: string; reason: string } {
  if (!answer.ok) return { ok: false, code: answer.code, reason: answer.code === "needs_cfo" ? "over the passport: the CFO signs this payment on Purser first; no allowance is made" : answer.reason };
  if (answer.passport_sha256 !== request.passport_sha256) return { ok: false, code: "other_request", reason: "the answer is for another passport's request" };
  const s = Session.safeParse(session);
  if (!s.success) return { ok: false, code: "session_malformed", reason: "the checkout session cannot be read" };
  if (s.data.merchant_id !== request.payee) return { ok: false, code: "other_merchant", reason: "the checked payee is not this merchant" };
  const until = Math.min(Date.parse(o.passportValidUntil), o.now.getTime() + 15 * 60_000);
  if (!Number.isFinite(until) || until <= o.now.getTime()) return { ok: false, code: "expired", reason: "the passport ends before an allowance could" };
  return { ok: true, allowance: AcpAllowance.parse({ reason: "one_time", max_amount: request.amount_cents, currency: request.currency.toLowerCase(), checkout_session_id: s.data.checkout_session_id, merchant_id: s.data.merchant_id, expires_at: new Date(until).toISOString() }) };
}
