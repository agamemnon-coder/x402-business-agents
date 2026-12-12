// A real-time authorisation decision for an agent's card (P13-026): where the card rail asks the card's owner before it
// approves a charge (a remote authorisation request: the network waits for the answer), Purser answers APPROVED only
// for a charge it expects, and DECLINED for everything else, including when it cannot decide in time. Fail safe: the
// answer on a timeout, an error, a request that does not parse, a bad signature, or an unknown card is DECLINED.
//
// Freeze by default (src/policy/cards.ts) stays the first line: an agent's card is INACTIVE at the rail except inside
// a purchase window Purser opened, so a charge outside one is declined by the rail before it asks. This is the second
// line, for the charge that reaches the card while it is thawed: it must be the purchase the window was opened for (the
// window's exact amount, in the card's currency, within the window's time, not used by an earlier authorisation), and
// the policy must still allow the card (no emergency stop, alarm pause, velocity stop, pause, revoked identity, outside
// the card's hours).
//
// The request is data: its HMAC is checked first (the webhook secret, as for every relayed Airwallex event:
// ./cardHooks.ts hookSignatureOk), then it is parsed with zod; nothing in it is an instruction, and no amount from it
// is ever written as paid. It only asks; the decision is Purser's, from its own ledger. Every decision is audited
// (card.remote_auth with the reason), never the request's text beyond the merchant's name, clipped.
import { z } from "zod";
import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { fromCents } from "../lib/money.js";
import { expectedByWindow, outsideCardHours, policyAllowsCard } from "./cards.js";
import { hookSignatureOk, type RelayedHook } from "./cardHooks.js";

/** How long Purser takes at most before it answers; past it the answer is DECLINED (the rail's own wait is longer). */
export const REMOTE_AUTH_DEADLINE_MS = 1_500;

const amount = z.union([z.number().finite(), z.string().regex(/^-?\d{1,12}(\.\d{1,2})?$/)]);
/** The fields Purser reads; anything else in the request is ignored (stripped), never acted on. */
export const RemoteAuthRequest = z.object({
  transaction_id: z.string().min(1).max(128),
  card_id: z.string().min(1).max(128),
  transaction_amount: amount,
  transaction_currency: z.string().regex(/^[A-Z]{3}$/),
  transaction_type: z.string().max(40).optional(),
  merchant: z.object({ name: z.string().max(200).optional(), category_code: z.string().max(8).optional() }).optional(),
});

export type RemoteAuthDecision = { decision: "APPROVED" | "DECLINED"; reason: string };

const cents = (v: string | number): number => {
  const s = typeof v === "number" ? Math.abs(v).toFixed(2) : v.replace(/^-/, "");
  const [whole, frac = ""] = s.split(".");
  return Number(whole) * 100 + Number(frac.padEnd(2, "0"));
};

/** The decision itself, synchronous over the ledger: APPROVED only for the charge a window expects. */
export function decideRemoteAuth(db: DB, raw: unknown, now: Date): RemoteAuthDecision & { agent?: string; transaction_id?: string; amount?: string; merchant?: string } {
  const p = RemoteAuthRequest.safeParse(raw);
  if (!p.success) return { decision: "DECLINED", reason: "the request is not a card authorisation Purser reads" };
  const r = p.data;
  const card = db.prepare("SELECT agent, currency, status FROM cards WHERE card_id = ?").get(r.card_id) as { agent: string; currency: string; status: string } | undefined;
  const base = { transaction_id: r.transaction_id, merchant: (r.merchant?.name ?? "").replace(/_+$/, "").trim().slice(0, 80) };
  if (!card) return { ...base, decision: "DECLINED", reason: "not an agent's card" };
  const amountCents = cents(r.transaction_amount);
  const out = { ...base, agent: card.agent, amount: fromCents(amountCents) };
  if (/REFUND|REVERSAL|CREDIT/i.test(r.transaction_type ?? "")) return { ...out, decision: "DECLINED", reason: "only a purchase is authorised here; a refund is not a charge" };
  if (card.status === "CLOSED") return { ...out, decision: "DECLINED", reason: "the card is closed" };
  if (r.transaction_currency !== card.currency) return { ...out, decision: "DECLINED", reason: `the charge is in ${r.transaction_currency}, the card pays ${card.currency}` };
  if (!(amountCents > 0)) return { ...out, decision: "DECLINED", reason: "no amount" };
  if (!policyAllowsCard(db, card.agent, now)) return { ...out, decision: "DECLINED", reason: "the policy has the card frozen (a stop, a pause or a revoked identity)" };
  if (outsideCardHours(db, card.agent, now)) return { ...out, decision: "DECLINED", reason: "outside the card's hours" };
  if (card.agent.startsWith("task:")) return { ...out, decision: "DECLINED", reason: "a task card is authorised by its own single-use limit, not here" };
  if (!expectedByWindow(db, card.agent, r.transaction_id, amountCents, now)) return { ...out, decision: "DECLINED", reason: "no purchase window Purser opened expects this charge (its amount, its time, or used already)" };
  return { ...out, decision: "APPROVED", reason: "the purchase a window Purser opened expects" };
}

/**
 * One remote authorisation request as the relay passed it on: the signature, then the decision, within the deadline.
 * Never throws: whatever goes wrong answers DECLINED. `decide` is replaceable for tests (a slow or failing decision).
 */
export async function answerRemoteAuth(db: DB, h: RelayedHook, secret: string, o: { now?: () => Date; deadlineMs?: number; decide?: (db: DB, raw: unknown, now: Date) => RemoteAuthDecision | Promise<RemoteAuthDecision> } = {}): Promise<RemoteAuthDecision> {
  const now = o.now ?? (() => new Date());
  const deadline = o.deadlineMs ?? REMOTE_AUTH_DEADLINE_MS;
  const record = (d: RemoteAuthDecision & { agent?: string; transaction_id?: string; amount?: string; merchant?: string }): RemoteAuthDecision => {
    try {
      audit(db, "system", "card.remote_auth", d.transaction_id ?? null, { decision: d.decision, reason: d.reason, ...(d.agent ? { agent: d.agent } : {}), ...(d.amount ? { amount: d.amount } : {}), ...(d.merchant ? { merchant: d.merchant } : {}) }, now());
    } catch { /* the answer stands: a ledger that cannot take the row does not turn a decline into an approval */ }
    return { decision: d.decision, reason: d.reason };
  };
  if (!hookSignatureOk(h, secret)) return record({ decision: "DECLINED", reason: "bad signature" });
  let raw: unknown;
  try { raw = JSON.parse(h.body); } catch { return record({ decision: "DECLINED", reason: "not JSON" }); }
  // Airwallex nests the resource under data.object (or data); a bare request is read as it is.
  const obj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
  const req = obj(raw) && obj(raw.data) ? (obj(raw.data.object) ? raw.data.object : raw.data) : raw;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<RemoteAuthDecision & { late: true }>((resolve) => { timer = setTimeout(() => resolve({ decision: "DECLINED", reason: `no decision within ${deadline} ms: declined (fail safe)`, late: true }), deadline); });
  try {
    const decided = Promise.resolve().then(() => (o.decide ?? decideRemoteAuth)(db, req, now()));
    const d = await Promise.race([decided, late]);
    // Only a well-formed APPROVED approves; anything else the decision returned is a decline.
    if (!("late" in d) && d.decision === "APPROVED") return record({ ...(d as object), decision: "APPROVED", reason: d.reason });
    return record({ ...(d as object), decision: "DECLINED", reason: d.reason ?? "declined" });
  } catch {
    return record({ decision: "DECLINED", reason: "the decision failed: declined (fail safe)" });
  } finally {
    clearTimeout(timer);
  }
}
