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
// ./cardHooks.ts hookSignatureOk) and its signed timestamp must be fresh (REPLAY_MS: an old signed request replayed is
// declined; the same transaction asked again within it gets the answer already given), then it is parsed with zod;
// nothing in it is an instruction, and no amount from it is ever written as paid. It only asks; the decision is
// Purser's, from its own ledger. One window approves ONE purchase: the decision and its record are one immediate
// transaction, and an approval already given in this window (card.remote_auth, before Airwallex's webhook brings the
// card transaction) counts as the window used. The charge must be the window's merchant and an exact amount in cents.
// A decision that comes after the deadline, however it was reached, is DECLINED. Every decision is audited
// (card.remote_auth with the reason), never the request's text beyond the merchant's name, clipped.
//
// As Airwallex asks it (docs read 25 December 2026: issuing/card-controls/remote-authorization, payload version 2,
// documented for the sandbox): answerCardAsk. Its signature is over the x-nonce header alone, never over the body, so a
// signed request seen once could carry any other body: a nonce is good for one request, ever. An answer is given to one
// event; a second event of the same charge (an increase) is no purchase a window expects. Cash and loading money onto
// something are declined. Airwallex waits 2.5 s and then takes its default action, which Purser sets to DECLINED and
// checks (src/airwallex/remoteAuthConfig.ts); the relay answers DECLINED for a runner that does not answer in time
// (worker/src/cardAsk.ts), and such an approval, given too late, does not use the window (LATE_EVENT).
import { allRailsRefusal } from "./allRails.js";
import { createHmac, createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { fromCents } from "../lib/money.js";
import { outsideCardHours, policyAllowsCard, WINDOW_SKEW_MS, type CardWindow } from "./cards.js";
import { hookSignatureOk, type RelayedHook } from "./cardHooks.js";

/** How long Purser takes at most before it answers; past it the answer is DECLINED (the rail's own wait is longer). */
export const REMOTE_AUTH_DEADLINE_MS = 1_500;
/** How old a signed request may be (its x-timestamp, milliseconds), either way: an older one is a replay. */
export const REPLAY_MS = 5 * 60_000;
export const REMOTE_AUTH_EVENT = "card.remote_auth";
/** An answer the rail did not take: the relay had declined already. The charge did not go through. */
const LATE_EVENT = "card.remote_auth_late";

// An exact amount in cents: a number with no more than two decimals (19.004 is refused, not rounded), or such a string.
const amount = z.union([z.number().finite().refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6 && Math.abs(n) < 1e12, "not an exact amount in cents"), z.string().regex(/^-?\d{1,12}(\.\d{1,2})?$/)]);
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
  // Exact by the schema above: toFixed only writes what is there.
  const s = typeof v === "number" ? Math.abs(v).toFixed(2) : v.replace(/^-/, "");
  const [whole, frac = ""] = s.split(".");
  return Number(whole) * 100 + Number(frac.padEnd(2, "0"));
};

/** A merchant's name as compared with the window's: letters and digits, lower case (the sandbox pads with underscores). */
const merchantKey = (m: string) => m.toLowerCase().replace(/[^a-z0-9]/g, "");

type Decided = RemoteAuthDecision & { event_id?: string; nonce_sha256?: string; agent?: string; transaction_id?: string; amount?: string; currency?: string; merchant?: string };

/**
 * Whether an open window of this card expects this charge NOW, its use counted from the ledger: the approved card
 * transactions Airwallex reported and the approvals given here (card.remote_auth) that no transaction reported yet.
 * Run inside the transaction that records the decision, so two requests at once cannot both take one window.
 */
export function windowExpects(db: DB, agent: string, transactionId: string, amountCents: number, merchant: string, at: Date): boolean {
  const rows = db.prepare("SELECT ts, payload_json FROM audit_log WHERE subject = ? AND event = 'card.window_opened' AND ts <= ? ORDER BY seq DESC LIMIT 20")
    .all(agent, new Date(at.getTime() + WINDOW_SKEW_MS).toISOString()) as { ts: string; payload_json: string }[];
  const fits = rows.filter((r) => {
    const w = JSON.parse(r.payload_json) as CardWindow;
    return w.amount === fromCents(amountCents) && Date.parse(w.until) + WINDOW_SKEW_MS >= at.getTime() && merchantKey(w.merchant) !== "" && merchantKey(w.merchant) === merchantKey(merchant);
  });
  if (!fits.length) return false;
  const from = new Date(Math.min(...fits.map((r) => Date.parse(r.ts))) - WINDOW_SKEW_MS).toISOString();
  const to = new Date(at.getTime() + WINDOW_SKEW_MS).toISOString();
  const reported = db.prepare("SELECT transaction_id FROM card_transactions WHERE agent = ? AND amount_cents = ? AND (approved = 1 OR status IN ('REVERSED', 'EXPIRED')) AND transaction_id <> ? AND occurred_at >= ? AND occurred_at <= ?")
    .all(agent, amountCents, transactionId, from, to) as { transaction_id: string }[];
  const seen = new Set(reported.map((r) => r.transaction_id));
  const given = (db.prepare("SELECT subject, payload_json FROM audit_log a WHERE event = ? AND ts >= ? AND subject IS NOT NULL AND subject <> ? AND NOT EXISTS (SELECT 1 FROM audit_log l WHERE l.event = ? AND l.subject = a.subject AND l.seq > a.seq)").all(REMOTE_AUTH_EVENT, from, transactionId, LATE_EVENT) as { subject: string; payload_json: string }[])
    .filter((r) => { const p = JSON.parse(r.payload_json) as { decision?: string; agent?: string; amount?: string }; return p.decision === "APPROVED" && p.agent === agent && p.amount === fromCents(amountCents) && !seen.has(r.subject); });
  return seen.size + new Set(given.map((g) => g.subject)).size < fits.length;
}

/** The decision itself, synchronous over the ledger: APPROVED only for the charge a window expects. */
export function decideRemoteAuth(db: DB, raw: unknown, now: Date): Decided {
  const p = RemoteAuthRequest.safeParse(raw);
  if (!p.success) return { decision: "DECLINED", reason: "the request is not a card authorisation Purser reads" };
  const r = p.data;
  const card = db.prepare("SELECT agent, currency, status FROM cards WHERE card_id = ?").get(r.card_id) as { agent: string; currency: string; status: string } | undefined;
  const base = { transaction_id: r.transaction_id, currency: r.transaction_currency, merchant: (r.merchant?.name ?? "").replace(/_+$/, "").trim().slice(0, 80) };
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
  if (!windowExpects(db, card.agent, r.transaction_id, amountCents, base.merchant, now)) return { ...out, decision: "DECLINED", reason: "no purchase window Purser opened expects this charge (its merchant, its amount, its time, or used already)" };
  const together = allRailsRefusal(db, { rail: "card", amount: fromCents(amountCents), currency: r.transaction_currency, card: { agent: card.agent, cents: amountCents, transactionId: r.transaction_id } }, now);
  if (together) return { ...out, decision: "DECLINED", reason: together };
  return { ...out, decision: "APPROVED", reason: "the purchase a window Purser opened expects" };
}

const auditDecision = (db: DB, d: Decided, at: Date) => audit(db, "system", REMOTE_AUTH_EVENT, d.transaction_id ?? null, { decision: d.decision, reason: d.reason, ...(d.event_id ? { event_id: d.event_id } : {}), ...(d.nonce_sha256 ? { nonce_sha256: d.nonce_sha256 } : {}), ...(d.agent ? { agent: d.agent } : {}), ...(d.amount ? { amount: d.amount } : {}), ...(d.currency ? { currency: d.currency } : {}), ...(d.merchant ? { merchant: d.merchant } : {}) }, at);

/**
 * The same transaction id asked again (review, 12 Dec): an earlier answer is repeated only when it is younger than
 * REPLAY_MS and the request is the same charge (the card's agent, the amount in cents, the currency, the merchant), and,
 * for an approval, only while the policy still allows the card (no pause, stop or hours since). Anything else with an
 * id already answered is DECLINED. Null: no earlier answer, decide afresh. Run inside the transaction that records.
 */
function repeatOf(db: DB, req: unknown, now: Date): Decided | null {
  const p = RemoteAuthRequest.safeParse(req);
  if (!p.success) return null;
  const r = p.data;
  const before = db.prepare("SELECT seq, ts, payload_json FROM audit_log WHERE event = ? AND subject = ? ORDER BY seq DESC LIMIT 1").get(REMOTE_AUTH_EVENT, r.transaction_id) as { seq: number; ts: string; payload_json: string } | undefined;
  // An approval that came too late let nothing through, and its window may be another charge's by now: decided afresh.
  if (!before || db.prepare("SELECT 1 FROM audit_log WHERE event = ? AND subject = ? AND seq > ?").get(LATE_EVENT, r.transaction_id, before.seq)) return null;
  const was = JSON.parse(before.payload_json) as { decision?: string; reason?: string; agent?: string; amount?: string; currency?: string; merchant?: string };
  const card = db.prepare("SELECT agent FROM cards WHERE card_id = ?").get(r.card_id) as { agent: string } | undefined;
  const merchant = (r.merchant?.name ?? "").replace(/_+$/, "").trim().slice(0, 80);
  const now_ = { transaction_id: r.transaction_id, currency: r.transaction_currency, merchant, ...(card ? { agent: card.agent } : {}), amount: fromCents(cents(r.transaction_amount)) };
  if (!(now.getTime() - Date.parse(before.ts) < REPLAY_MS)) return { ...now_, decision: "DECLINED", reason: "this transaction was answered more than five minutes ago: not answered again" };
  const same = card !== undefined && was.agent === card.agent && was.amount === now_.amount && was.currency === r.transaction_currency && merchantKey(was.merchant ?? "") === merchantKey(merchant);
  if (!same) return { ...now_, decision: "DECLINED", reason: "this transaction id was answered for another charge (card, amount, currency or merchant): declined" };
  if (was.decision !== "APPROVED") return { ...now_, decision: "DECLINED", reason: `answered before: ${String(was.reason ?? "declined").slice(0, 200)}` };
  if (!policyAllowsCard(db, card.agent, now) || outsideCardHours(db, card.agent, now)) return { ...now_, decision: "DECLINED", reason: "answered before, but the policy has frozen the card since (a stop, a pause or its hours): declined" };
  return { ...now_, decision: "APPROVED", reason: `answered before: ${String(was.reason ?? "").slice(0, 200)}` };
}

/**
 * One remote authorisation request as the relay passed it on: the signature and its freshness, then the decision and
 * its record in one immediate transaction, within the deadline. Never throws: whatever goes wrong answers DECLINED.
 * `decide` is replaceable for tests (a slow, synchronous or failing decision); `clock` is the real time the deadline is
 * measured on (Date.now), apart from `now`, the ledger's time.
 */
export async function answerRemoteAuth(db: DB, h: RelayedHook, secret: string, o: AnswerOptions = {}): Promise<RemoteAuthDecision> {
  const now = o.now ?? (() => new Date());
  if (!hookSignatureOk(h, secret)) return recorder(db, now, {})({ decision: "DECLINED", reason: "bad signature" });
  const signedAt = /^\d{10,16}$/.test(h.ts) ? Number(h.ts) : NaN;
  if (!(Math.abs(now().getTime() - signedAt) <= REPLAY_MS)) return recorder(db, now, {})({ decision: "DECLINED", reason: "the signed request is not fresh (a replay, or a clock far off): declined" });
  let raw: unknown;
  try { raw = JSON.parse(h.body); } catch { return recorder(db, now, {})({ decision: "DECLINED", reason: "not JSON" }); }
  // Airwallex nests the resource under data.object (or data); a bare request is read as it is.
  const obj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
  return decideInTime(db, obj(raw) && obj(raw.data) ? (obj(raw.data.object) ? raw.data.object : raw.data) : raw, o, {});
}

interface AnswerOptions { now?: () => Date; deadlineMs?: number; clock?: () => number; decide?: (db: DB, raw: unknown, now: Date) => RemoteAuthDecision | Promise<RemoteAuthDecision> }
/** What a record names beside the decision, and a refusal asked inside the transaction that records it. */
interface Asked { event_id?: string; nonce_sha256?: string; refuse?: () => string | null }

const recorder = (db: DB, now: () => Date, about: Asked) => (d: Decided): RemoteAuthDecision => {
  const { refuse: _refuse, ...names } = about;
  try { auditDecision(db, { ...names, ...d }, now()); } catch { /* the answer stands: a ledger that cannot take the row does not turn a decline into an approval */ }
  return { decision: d.decision, reason: d.reason };
};

/** The decision and its record in one immediate transaction, within the deadline; anything that goes wrong is DECLINED. */
async function decideInTime(db: DB, req: unknown, o: AnswerOptions, about: Asked): Promise<RemoteAuthDecision> {
  const now = o.now ?? (() => new Date());
  const clock = o.clock ?? Date.now;
  const started = clock();
  const deadline = o.deadlineMs ?? REMOTE_AUTH_DEADLINE_MS;
  const record = recorder(db, now, about);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<{ late: true }>((resolve) => { timer = setTimeout(() => resolve({ late: true }), deadline); });
  const lateWords = `no decision within ${deadline} ms: declined (fail safe)`;
  try {
    const candidate = await Promise.race([Promise.resolve().then(() => (o.decide ?? decideRemoteAuth)(db, req, now())), late]);
    if ("late" in candidate) return record({ decision: "DECLINED", reason: lateWords });
    // Decided and recorded at once, in one immediate transaction: an earlier answer to this transaction id is looked up
    // here (so a second request with the same id at once sees the first's record), the window's use is counted again,
    // and a decision reached after the deadline (a busy synchronous one Promise.race could not cut short) declines.
    return db.transaction((): RemoteAuthDecision => {
      const d = candidate as Decided;
      const no = about.refuse?.() ?? null;
      let final: Decided = no !== null ? { ...d, decision: "DECLINED", reason: no } : repeatOf(db, req, now()) ?? (d.decision !== "APPROVED" ? { ...d, decision: "DECLINED", reason: d.reason ?? "declined" } : o.decide ? d : decideRemoteAuth(db, req, now()));
      if (clock() - started > deadline) final = { ...final, decision: "DECLINED", reason: lateWords };
      auditDecision(db, { ...final, ...(about.event_id ? { event_id: about.event_id } : {}), ...(about.nonce_sha256 ? { nonce_sha256: about.nonce_sha256 } : {}) }, now());
      return { decision: final.decision, reason: final.reason };
    }).immediate();
  } catch {
    return record({ decision: "DECLINED", reason: "the decision failed: declined (fail safe)" });
  } finally {
    clearTimeout(timer);
  }
}

/** One request as Airwallex sends it: two headers and the body, byte for byte. */
interface CardAsk { nonce: string; signature: string; body: string }
export interface CardAnswer { card_transaction_event_id: string; response_status: "AUTHORIZED" | "DECLINED"; status_reason: string }

const id = z.string().min(1).max(128);
/** Payload version 2; anything Purser does not read is stripped. */
const Ask = z.object({ version: z.literal(2), card_id: id, card_transaction_event_id: id, card_transaction_id: id, transaction_type: z.enum(["AUTHORIZATION", "CLEARING"]), transaction_category: z.string().max(60).optional(),
  transaction_amount: amount, transaction_currency: z.string(), merchant: z.object({ name: z.string().max(200).nullish(), category_code: z.string().max(8).nullish() }).nullish() });

/** The time in the nonce when the signature is Airwallex's over it (HMAC-SHA256, base64), else null. */
/** `secret`: Airwallex's, or during a change both (../lib/secretOverlap.ts). */
function askSignedAt(a: Pick<CardAsk, "nonce" | "signature">, secret: string | readonly string[]): number | null {
  const m = /^(\d{13})\.[\x21-\x7e]{8,200}$/.exec(a.nonce);
  const secrets = (typeof secret === "string" ? [secret] : secret).filter(Boolean);
  if (!m || !secrets.length) return null;
  const got = /^[A-Za-z0-9+/]{43}=$/.test(a.signature) ? Buffer.from(a.signature, "base64") : Buffer.alloc(0);
  return secrets.map((s) => createHmac("sha256", s).update(a.nonce).digest()).some((want) => got.length === want.length && timingSafeEqual(got, want)) ? Number(m[1]) : null;
}

/**
 * Airwallex's question about one charge, answered in its own words. Never throws. Null: the request names no event, so
 * there is nothing to answer under (Airwallex then takes its default action, DECLINED).
 */
export async function answerCardAsk(db: DB, a: CardAsk, secret: string | readonly string[], o: AnswerOptions = {}): Promise<CardAnswer | null> {
  const now = o.now ?? (() => new Date());
  let raw: unknown = null;
  try { raw = JSON.parse(a.body); } catch { /* no event to name */ }
  const named = z.object({ card_transaction_event_id: id }).safeParse(raw);
  if (!named.success) return null;
  const event = named.data.card_transaction_event_id, nonce = createHash("sha256").update(a.nonce).digest("hex");
  const say = (d: RemoteAuthDecision): CardAnswer => ({ card_transaction_event_id: event, response_status: d.decision === "APPROVED" ? "AUTHORIZED" : "DECLINED", status_reason: d.reason.slice(0, 200) });
  const no = (reason: string) => say(recorder(db, now, { event_id: event })({ decision: "DECLINED", reason }));
  const at = askSignedAt(a, secret);
  if (at === null) return no("bad signature");
  if (!(Math.abs(now().getTime() - at) <= REPLAY_MS)) return no("the signed request is not fresh (a replay, or a clock far off): declined");
  const p = Ask.safeParse(raw);
  if (!p.success) return no("the request is not a card authorisation Purser reads");
  const r = p.data;
  if (r.transaction_category && r.transaction_category !== "PURCHASE" && r.transaction_category !== "BILL_PAYMENT") return no(`a card pays for purchases only, not ${r.transaction_category.replace(/[^A-Z_]/g, "").slice(0, 40)}`);
  const earlier = (json: string, value: string) => db.prepare(`SELECT json_extract(payload_json, '$.event_id') AS event FROM audit_log WHERE event = ? AND json_extract(payload_json, '${json}') = ? LIMIT 1`).get(REMOTE_AUTH_EVENT, value) as { event: string | null } | undefined;
  const refuse = (): string | null => {
    // The signature covers the nonce, not the body: one seen before says nothing about this body.
    if (earlier("$.nonce_sha256", nonce)) return "this signed request was answered already: declined";
    const other = db.prepare("SELECT json_extract(payload_json, '$.event_id') AS event FROM audit_log WHERE event = ? AND subject = ? ORDER BY seq LIMIT 1").get(REMOTE_AUTH_EVENT, r.card_transaction_id) as { event: string | null } | undefined;
    return other && other.event !== event ? "another request about a charge that was answered already (an increase, or a second take): declined" : null;
  };
  return say(await decideInTime(db, { transaction_id: r.card_transaction_id, card_id: r.card_id, transaction_amount: r.transaction_amount, transaction_currency: r.transaction_currency, transaction_type: r.transaction_type,
    ...(r.merchant ? { merchant: { ...(r.merchant.name ? { name: r.merchant.name } : {}), ...(r.merchant.category_code ? { category_code: r.merchant.category_code } : {}) } } : {}) }, o, { event_id: event, nonce_sha256: nonce, refuse }));
}

/**
 * The relay had answered DECLINED before this answer reached it: the approval let nothing through, so it used no window.
 * Unless the same event was approved more than once since: then another of those answers may have gone through, and the
 * window stays used.
 */
export function answeredTooLate(db: DB, eventId: string, now: Date): void {
  const r = db.prepare("SELECT subject FROM audit_log WHERE event = ? AND json_extract(payload_json, '$.event_id') = ? ORDER BY seq DESC LIMIT 1").get(REMOTE_AUTH_EVENT, eventId) as { subject: string | null } | undefined;
  if (!r?.subject) return;
  const given = db.prepare(`SELECT COUNT(*) AS n FROM audit_log WHERE event = ? AND subject = ? AND json_extract(payload_json, '$.decision') = 'APPROVED'
    AND seq > COALESCE((SELECT MAX(seq) FROM audit_log WHERE event = ? AND subject = ?), 0)`).get(REMOTE_AUTH_EVENT, r.subject, LATE_EVENT, r.subject) as { n: number };
  if (given.n !== 1) return;
  audit(db, "system", LATE_EVENT, r.subject, { event_id: eventId, note: "the relay had declined it already: the charge did not go through" }, now);
}
