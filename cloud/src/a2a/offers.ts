// A supplier's early-payment offer (skill early_payment_offer): "2% off if paid by Friday", on one of its own invoices. The agent
// names the task, a percentage and a day, and nothing else: no amount, no account, no words. What it would save is worked
// out by the engine from the invoice on record (src/engine/earlyPayment.ts), when a person looks.
//
// It changes nothing by itself. It becomes a card for a signed-in owner or CFO: the saving in euros, and whether the cash
// is there. Accepted, for the amount that person read, the engine files a NEW invoice for less through the checks and a NEW
// proposal of its payment, never paid alone (channel "ask"): the CFO signs its exact terms with the passkey as always.
// Accepting is no approval, and no key, agent, card or skill can do it.
//
// The answer to the agent is the same whatever holds the invoice (./statement.ts says why).
import { z } from "zod";
import { sha256Hex } from "../crypto.js";
import { liveKey, withinRate, type Caller } from "../auth.js";
import type { EngineApi, InvoiceView, ProposalView } from "../engine/api.js";
import { guardGate } from "../guard.js";
import { logEvent } from "../log.js";
import { pilotPrecheck } from "../pilot.js";
import { freezeState, frozenAnswer } from "../platformFreeze.js";
import { freshPasskey } from "../stepUp.js";
import { WriteConflict, type TenantDb } from "../tenant.js";
import { centsOf } from "../a2aCounterparty.js";
import { A2aFault, type FrontCtx, type Supplier } from "./serve.js";
import type { PartCtx, TaskRow } from "./tasks.js";
import { V1_ERRORS } from "./v1.js";

/** Offers one invoice may get in all, and a supplier may make a day. */
export const OFFERS_PER_INVOICE = 3;
const OFFERS_PER_DAY = 20;
/** Cards on the list, the newest first. */
const CARDS = 50;

type Obj = Record<string, unknown>;
interface OfferRow {
  id: string; counterparty: string; key_id: string; message_id: string; request_sha256: string; task_id: string; invoice_id: string; invoice_no: string; currency: string; original_cents: number; percent_bps: number; agreed_cents: number | null;
  pay_by: string; state: "open" | "accepting" | "accepted" | "declined" | "replaced"; made_at: string; decided_at: string | null; decided_by: string | null; replacement_id: string | null; replacement_no: string | null; proposal_id: string | null; attempt: string | null;
}
const euros = (cents: number): string => `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;
const today = (now: Date): string => now.toISOString().slice(0, 10);

// --- The skill ------------------------------------------------------------------------------------------------------

const DAY = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((s) => { const d = new Date(`${s}T00:00:00Z`); return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s; });
const OfferIn = z.object({ task_id: z.string().regex(/^tsk_[0-9a-f]{32}$/), discount_percent: z.string().regex(/^\d{1,2}(?:\.\d{1,2})?$/), pay_by: DAY }).strict();
const bpsOf = (percent: string): number => { const [a, b = ""] = percent.split("."); return Number(a) * 100 + Number(b.padEnd(2, "0")); };
const bad = (word: string, m: string) => new A2aFault(V1_ERRORS.invalidParams, word, m);

const STATE_WORDS = {
  with_company: "The company has this offer; a person there decides. It changes nothing until then: the invoice stands as it was.",
  accepted: "The company accepted this offer: the invoice for the lower amount takes the place of the one before. This is not a payment yet: it goes through the company's own approval like any other.",
  not_accepted: "This offer was not taken up, and cannot be any more. The invoice stands as it was; while it is open you may make a new offer.",
  replaced: "A later offer on the same invoice took the place of this one.",
} as const;
/** The offer as its supplier's agent may read it: never who decided, or why. */
function forSupplier(o: OfferRow, now: Date): Obj {
  const state = o.state === "accepted" ? "accepted" : o.state === "replaced" ? "replaced" : o.state === "declined" || (o.state === "open" && o.pay_by < today(now)) ? "not_accepted" : "with_company";
  return { offer_id: o.id, task_id: o.task_id, state, discount_percent: euros(o.percent_bps), pay_by: o.pay_by, ...(state === "accepted" ? { agreed_invoice_no: o.replacement_no, amount_cents: o.agreed_cents, currency: o.currency } : {}), words: STATE_WORDS[state] };
}

export async function offerSkill(c: PartCtx, who: Supplier, args: unknown, messageId: string): Promise<Obj> {
  const p = OfferIn.safeParse(args), bps = p.success ? bpsOf(p.data.discount_percent) : 0;
  if (!p.success || bps < 1 || bps > 5_000) throw bad("invalid_params", 'early_payment_offer takes task_id, discount_percent (a text such as "2" or "2.50", at most 50) and pay_by (YYYY-MM-DD), and nothing else: the amount follows from the invoice');
  const db = c.db!, sha = await sha256Hex(JSON.stringify([p.data.task_id, bps, p.data.pay_by]));
  const again = await db.one<OfferRow>("a2a_offers", { counterparty: who.binding, message_id: messageId });
  if (again) {
    if (again.request_sha256 !== sha) throw bad("message_replayed", "this messageId was already used for another offer; a new offer needs a new messageId");
    return forSupplier(again, c.now);
  }
  const row = await db.one<TaskRow>("a2a_tasks", { id: p.data.task_id, counterparty: who.binding });
  if (!row) throw new A2aFault(V1_ERRORS.taskNotFound, "task_not_found", "no such task for this key");
  const engine = c.env.engine?.(who.tenantId);
  const unread = () => new A2aFault(V1_ERRORS.internal, "unavailable", "the company's record cannot be read right now; ask again later");
  if (!engine) throw unread();
  const inv = row.state === "filed" && row.invoice_id ? await engine.invoice(row.invoice_id).catch(() => { throw unread(); }) : null;
  const cents = inv ? centsOf(inv.total) : null;
  if (!inv || inv.status === "paid" || inv.status === "rejected" || cents === null || cents <= 0) throw bad("not_open", "an offer is made on an invoice that is still open");
  if (inv.currency !== "EUR") throw bad("currency", "an offer is made on an invoice in euros");
  if (p.data.pay_by < today(c.now) || !inv.due_date || p.data.pay_by >= inv.due_date) throw bad("pay_by", "pay_by is a day from today on, before the invoice's own due date");

  // One answer for every reason: a different one while a person accepts would tell the supplier that a person does.
  const full = () => bad("no_more_offers", `no further offer is taken on this invoice (at most ${OFFERS_PER_INVOICE}, and none once one was accepted)`);
  const earlier = await db.select<OfferRow>("a2a_offers", { invoice_id: inv.id }, { limit: 100 });
  if (earlier.some((o) => o.state === "accepting" || o.state === "accepted")) throw full();
  if (earlier.length >= OFFERS_PER_INVOICE) throw full();
  if (!(await withinRate(c.env.sql, `a2a-offer:${who.tenantId}:${who.binding}`, c.now, { windowSec: 86_400, max: OFFERS_PER_DAY }))) throw new A2aFault(V1_ERRORS.invalidRequest, "rate_limited", `at most ${OFFERS_PER_DAY} offers a day`);
  const offer: OfferRow = {
    id: `off_${Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("hex")}`, counterparty: who.binding, key_id: who.keyId, message_id: messageId, request_sha256: sha, task_id: row.id, invoice_id: inv.id, invoice_no: inv.invoice_no,
    currency: "EUR", original_cents: cents, percent_bps: bps, agreed_cents: null, pay_by: p.data.pay_by, state: "open", made_at: c.now.toISOString(), decided_at: null, decided_by: null, replacement_id: null, replacement_no: null, proposal_id: null, attempt: null,
  };
  // The new one takes the place of the open one in the same transaction, and both statements hold the cap themselves, so
  // offers sent at the same moment do not pass it. One open offer an invoice (a unique index).
  const room = "(SELECT COUNT(*) FROM a2a_offers r WHERE r.tenant_id = ? AND r.invoice_id = ?) < ? AND NOT EXISTS (SELECT 1 FROM a2a_offers t WHERE t.tenant_id = ? AND t.invoice_id = ? AND t.state IN ('accepting', 'accepted'))";
  const held = [who.tenantId, inv.id, OFFERS_PER_INVOICE, who.tenantId, inv.id], old = db.update("a2a_offers", { invoice_id: inv.id, state: "open" }, { state: "replaced" }), add = db.insert("a2a_offers", { ...offer });
  try { await db.apply([{ sql: `${old.sql} AND ${room}`, params: [...old.params, ...held] }, { sql: add.sql.replace(/^INSERT(.*) VALUES \((.*)\)$/s, `INSERT$1 SELECT $2 WHERE ${room}`), params: [...add.params, ...held] }]); } catch (e) {
    if (e instanceof WriteConflict) throw full();
    throw e;
  }
  if (!(await db.one("a2a_offers", { id: offer.id }))) throw full();
  return forSupplier(offer, c.now);
}

// --- The card, for a person of the company --------------------------------------------------------------------------

export interface OfferCtx extends FrontCtx { params: string[]; env: FrontCtx["env"] & { engine?: (tenantId: string) => EngineApi; sessionSecret: string } }
interface OfferKit<C> { json(status: number, body: unknown): Response; body<T>(c: C, schema: z.ZodType<T>, max?: number): Promise<T> }
interface OfferRoute<C> { method: "GET" | "POST"; path: string; summary: string; need: "read"; run: (c: C) => Promise<Response> }
const Accept = z.object({ amount_cents: z.number().int().min(1).max(100_000_000_00) }).strict();
const Decline = z.object({}).strict();
/** What the two decisions take, for the OpenAPI document (../app.ts BODIES). */
export const OFFER_BODIES: Record<string, z.ZodType> = { "POST /v1/a2a/offers/{id}/accept": Accept, "POST /v1/a2a/offers/{id}/decline": Decline };

/** A declined offer that keeps the amount it was accepted for: a person accepted it, and its agreed invoice did not pass the checks. */
const TAKEN_BACK = "this offer was accepted, but its new invoice did not pass the checks and was taken back: the invoice stands as it was, and the supplier can make a new offer";
/** An accept that has not ended after this long was cut off: an engine action takes seconds. */
const LEFT_BEHIND_MS = 10 * 60_000;
const earlyOf = (o: OfferRow) => ({ offer_id: o.id, percent_bps: o.percent_bps, pay_by: o.pay_by });
const plain = (s: string, max: number) => s.replace(/[\p{Cc}\p{Cf}]/gu, " ").trim().slice(0, max);

/** One offer as a card: figures of code alone; the supplier's name and number are the record's, as text. */
async function card(sql: FrontCtx["env"]["sql"], o: OfferRow, engine: EngineApi, now: Date): Promise<Obj> {
  const state = o.state === "open" && o.pay_by < today(now) ? "expired" : o.state;
  const base = { id: o.id, state, invoice_id: o.invoice_id, invoice_no: plain(o.invoice_no, 40), currency: o.currency, discount_percent: euros(o.percent_bps), pay_by: o.pay_by, made_at: o.made_at, decided_at: o.decided_at, decided_by: o.decided_by, replacement_id: o.replacement_id, proposal_id: o.proposal_id, original_cents: o.original_cents };
  // Being accepted (an answer that was lost): accepted again, for the amount it was accepted for, it is finished, whatever the day.
  if (state !== "open") return { ...base, amount_cents: o.agreed_cents, can_accept: state === "accepting", ...(state === "declined" && o.agreed_cents !== null ? { not_now: TAKEN_BACK } : {}) };
  const r = await engine.earlyPayment(o.invoice_id, earlyOf(o));
  if (!r.ok) return { ...base, can_accept: false, not_now: r.reason };
  const v = r.view, not_now = v.not_now ?? (await stale(sql, o, v.original, now)), amount = centsOf(v.amount)!, saving = centsOf(v.saving)!;
  return {
    ...base, supplier: plain(v.vendor, 80), original_cents: centsOf(v.original), amount_cents: amount, saving_cents: saving, due_date: v.due_date, days_early: v.days_early, yearly_percent: v.yearly_pct, cash: v.cash,
    can_accept: not_now === null, not_now,
    words: `Pay EUR ${v.amount} by ${v.pay_by} in place of EUR ${v.original} by ${v.due_date}: EUR ${v.saving} less. ${v.cash.enough ? "The cash is there." : "The cash is not there: this payment would go below the floor you set."} Accepting files a new payment for the CFO to sign; it approves and pays nothing.`,
  };
}

/** Why an open offer is no longer the one that was made, or null: its invoice's amount changed, or its key works no more. */
async function stale(sql: FrontCtx["env"]["sql"], o: OfferRow, original: string, now: Date): Promise<string | null> {
  if (centsOf(original) !== o.original_cents) return "the invoice's amount changed since this offer was made";
  return liveKey(sql, o.key_id, null, now).then(() => null, () => "the key this offer was made with no longer works; its supplier can make it again with a new one");
}

/** The signed-in owner or CFO behind a decision; never a key, an agent or a sign-in that only reads. */
function decider(caller: Caller | null): string | null {
  return caller?.kind === "session" && caller.user && !caller.via && (caller.role === "owner" || caller.role === "cfo") ? caller.user : null;
}

async function accept(c: OfferCtx, db: TenantDb, engine: EngineApi, o: OfferRow, person: string, amountCents: number): Promise<{ status: number; body: Obj }> {
  const no = (status: number, code: string, error: string) => ({ status, body: { error, code } });
  if (o.state === "accepted") return { status: 200, body: decided(o) };
  if (o.state !== "open" && o.state !== "accepting") return no(409, "decided", "this offer is no longer open");
  const amount = euros(amountCents);
  if (o.state === "open") {
    if (o.pay_by < today(c.now)) return no(409, "expired", `this offer was for payment by ${o.pay_by}, which has passed; nothing was changed`);
    const seen = await engine.earlyPayment(o.invoice_id, earlyOf(o));
    if (!seen.ok) return no(409, "not_now", `${seen.reason}; nothing was changed`);
    const why = seen.view.not_now ?? (await stale(c.env.sql, o, seen.view.original, c.now));
    if (why !== null) return no(409, "not_now", `${why}; nothing was changed`);
    if (centsOf(seen.view.amount) !== amountCents) return no(409, "amount_changed", `this offer is EUR ${seen.view.amount}, not the amount sent; look at the card again. Nothing was changed`);
  } else if (o.agreed_cents !== amountCents) return no(409, "amount_changed", "this offer was accepted for another amount than the one sent; look at the card again. Nothing was changed");
  // The gates of every payment that is filed (../engine/routes.ts, invoices/{id}/pay): the freeze, Sentinel Guard, a pilot's caps.
  const fz = await freezeState(c.env.sql);
  if (fz.on) return { status: 503, body: frozenAnswer(fz) };
  const g = await guardGate(c.env.sql, db.tenantId, { route: "pay", proposal: null, fresh: () => freshPasskey(c.env.sessionSecret, c.req, c.caller!, c.now, { signIn: false }) });
  if (g) return no(g.status, g.code, g.error);
  await pilotPrecheck(c.env.sql, db.tenantId, [amount], c.now);

  // Taken before the engine is asked: a decline or a new offer at the same moment finds it taken. Of two accepts at once
  // the later holds the attempt; only the one that took it from open, or found it left behind, may open it again: while
  // another may still be filing, a refusal here proves nothing about that one.
  const attempt = crypto.randomUUID(), left = o.state === "accepting" && Date.parse(o.decided_at ?? "") < c.now.getTime() - LEFT_BEHIND_MS;
  const taken = await db.change(db.update("a2a_offers", { id: o.id, state: o.state, attempt: o.attempt }, { attempt, state: "accepting", agreed_cents: amountCents, ...(o.state === "open" || left ? { decided_by: person, decided_at: c.now.toISOString() } : {}) }));
  if (taken !== 1) return no(409, "decided", "this offer was just decided; look again");
  const filed = await engine.earlyPaymentAgreed(o.invoice_id, earlyOf(o), amount);
  if (!filed.ok) {
    // Taken back, it is over for good: its supplier reads "not accepted", never why, and may make another.
    if (filed.taken_back) { await db.change(db.update("a2a_offers", { id: o.id, state: "accepting" }, { state: "declined", attempt: null })); return no(409, "not_taken", TAKEN_BACK); }
    if (o.state === "open" || left) await db.change(db.update("a2a_offers", { id: o.id, state: "accepting", attempt }, { state: "open", attempt: null, agreed_cents: null, decided_by: null, decided_at: null }));
    return no(409, "not_taken", filed.reason);
  }
  // Filed for the CFO, never paid alone: who asked is the offer's id (src/engine/requestedBy.ts). One proposal an invoice.
  const p = filed.invoice.proposal ?? await proposed(engine, filed.invoice, o.id);
  const now: OfferRow = { ...o, state: "accepted", agreed_cents: amountCents, replacement_id: filed.invoice.id, replacement_no: filed.invoice.invoice_no, proposal_id: p?.id ?? null };
  // Whatever the row says by now: the invoice was replaced, so the offer was accepted.
  await db.change(db.update("a2a_offers", { id: o.id }, { state: now.state, agreed_cents: now.agreed_cents, replacement_id: now.replacement_id, replacement_no: now.replacement_no, proposal_id: now.proposal_id }));
  logEvent("info", "a2a_offer.accepted", { tenant: db.tenantId, offer: o.id, replacement: filed.invoice.id });
  return { status: 200, body: decided(now) };
}
async function proposed(engine: EngineApi, inv: InvoiceView, offerId: string): Promise<ProposalView | null> {
  const p = await engine.propose(inv.id, { channel: "ask", key_id: offerId });
  // Another accept of the same offer may have filed it a moment ago: then that one is the one.
  return p.ok ? p.proposal : (await engine.invoice(inv.id))?.proposal ?? null;
}
const decided = (o: OfferRow): Obj => ({
  id: o.id, state: o.state, invoice_id: o.replacement_id, invoice_no: o.replacement_no, amount_cents: o.agreed_cents, proposal_id: o.proposal_id, approved: false, paid: false,
  next: o.proposal_id ? "The new payment waits for the CFO's passkey, over its exact terms." : "The new invoice is filed, but its payment was not: open the invoice to see why.",
});

export function offerRoutes<C extends OfferCtx>(kit: OfferKit<C>): OfferRoute<C>[] {
  const session = (c: C): Response | null => (c.caller?.kind === "session" ? null : kit.json(403, { error: "a supplier's offers are for a signed-in person of the company", code: "forbidden" }));
  /** The offer and its engine for the person who may decide, or the refusal. */
  const deciding = async (c: C): Promise<Response | { o: OfferRow; engine: EngineApi; person: string }> => {
    const person = decider(c.caller);
    if (!person) return kit.json(403, { error: "only a signed-in owner or the CFO decides on a supplier's offer; a key, an agent or a model cannot", code: "forbidden" });
    const o = /^off_[0-9a-f]{32}$/.test(c.params[0] ?? "") ? await c.db!.one<OfferRow>("a2a_offers", { id: c.params[0]! }) : null;
    const engine = c.env.engine?.(c.db!.tenantId);
    return o && engine ? { o, engine, person } : kit.json(404, { error: "no such offer", code: "not_found" });
  };
  return [
    { method: "GET", path: "/v1/a2a/offers", need: "read", summary: "The early-payment offers suppliers' agents made (a signed-in person): { items }, each a card with what it saves in euros and whether the cash is there, worked out by code. An offer changes nothing until an owner or the CFO accepts it.", run: async (c) => {
      const no = session(c);
      if (no) return no;
      const engine = c.env.engine?.(c.db!.tenantId), list = (states: string[]) => c.db!.select<OfferRow>("a2a_offers", { state: { in: states } }, { order: ["made_at", "id"], desc: true, limit: CARDS });
      // The ones to decide on first, so that decided ones never push one off the list.
      const rows = engine ? [...await list(["open", "accepting"]), ...await list(["accepted", "declined"])] : [];
      const items: Obj[] = [];
      for (const o of rows) items.push(await card(c.env.sql, o, engine!, c.now).catch(() => ({ id: o.id, state: o.state, invoice_id: o.invoice_id, invoice_no: plain(o.invoice_no, 40), can_accept: false, not_now: "this offer cannot be worked out right now; look again later" })));
      return kit.json(200, { items });
    } },
    { method: "POST", path: "/v1/a2a/offers/{id}/accept", need: "read", summary: "A signed-in owner or the CFO accepts a supplier's early-payment offer (never a key, an agent or a model): { amount_cents (the lower amount the card showed) }. Files a new invoice for that amount in place of the original and a new payment proposal, which waits for the CFO's passkey like any other; approves and pays nothing. 409 when the offer has passed, was decided, or is another amount.", run: async (c) => {
      const d = await deciding(c);
      if (d instanceof Response) return d;
      const b = await kit.body(c, Accept, 1_000), r = await accept(c, c.db!, d.engine, d.o, d.person, b.amount_cents);
      return kit.json(r.status, r.body);
    } },
    { method: "POST", path: "/v1/a2a/offers/{id}/decline", need: "read", summary: "A signed-in owner or the CFO declines a supplier's early-payment offer: {}. The invoice stands as it was; 409 when the offer was decided already.", run: async (c) => {
      const d = await deciding(c);
      if (d instanceof Response) return d;
      await kit.body(c, Decline, 1_000);
      const n = await c.db!.change(c.db!.update("a2a_offers", { id: d.o.id, state: "open" }, { state: "declined", decided_by: d.person, decided_at: c.now.toISOString() }));
      return n === 1 ? kit.json(200, { id: d.o.id, state: "declined" }) : kit.json(409, { error: "this offer is no longer open", code: "decided" });
    } },
  ];
}
