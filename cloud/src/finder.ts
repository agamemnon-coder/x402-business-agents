// The Finder's page (24 Dec 2026; docs/finder.md): money and missing paper in the company's own invoices.
//   GET  /v1/finder            what the company's engine found in its own documents (src/finder/), less what a person
//                              answered, and the euros: confirmed by a person, and still open, each euro once
//   POST /v1/finder/answers    a signed-in person says "right", "not this one", or takes an answer back
// Both only concern the page: nothing here approves, pays, holds, changes an invoice or writes to a supplier, and no
// check reads an answer. The company is the caller's own (its engine, and TenantDb on every query: invariant 4). What a
// finding is worth comes from the engine each time, never from the request. Supplier text in it is data (invariant 6).
import { z } from "zod";
import type { FinderResult } from "../../src/finder/ledger.js";
import type { Found } from "../../src/finder/find.js";
import { totals } from "../../src/finder/totals.js";
import { AuthError, type Caller } from "./auth.js";
import { sha256Hex } from "./crypto.js";
import type { TenantDb } from "./tenant.js";

/** Findings of one kind and supplier a person turned down before the Finder stops raising that kind for that supplier. */
export const QUIET_AFTER = 2;
/** The most the page lists, open and answered each. */
export const FINDER_LIST_CAP = 100;
/** The most answers one company keeps: every one is counted, so there is an end to them. */
const ANSWERS_MAX = 20_000;
const FinderAnswer = z.object({ id: z.string().regex(/^[0-9a-f]{64}$/), answer: z.enum(["right", "wrong", "open"]) }).strict();
export const FINDER_BODIES: Record<string, z.ZodType> = { "POST /v1/finder/answers": FinderAnswer };

interface AnswerRow { id: string; scope: string; kind: string; answer: "right" | "wrong" | "open"; currency: string; basis: "once" | "year" | null; cents: number | null; claims_json: string; at: string }
const Claims = z.array(z.object({ id: z.string(), cents: z.number().int().nonnegative() }));
const claimsOf = (raw: string) => { try { const p = Claims.safeParse(JSON.parse(raw)); return p.success ? p.data : []; } catch { return []; } };

type Named = Omit<Found, "key"> & { id: string };
/** Keys and claims name a supplier: outside the engine they are hashes, made with the company's own id. */
async function named(tenantId: string, f: Found): Promise<Named> {
  const h = (s: string) => sha256Hex(`purser/finder/v1|${tenantId}|${s}`), { key, ...rest } = f;
  return { ...rest, id: await h(key), scope: await h(f.scope), claims: await Promise.all(f.claims.map(async (c) => ({ id: `${c.id.slice(0, 1)}|${await h(c.id)}`, cents: c.cents }))) };
}

interface FinderCtx { db: TenantDb | null; now: Date; caller: Caller | null; env: { engine?: (tenantId: string) => { finder(paid: string[], refused?: string[]): Promise<FinderResult> } | null } }

async function look(c: FinderCtx): Promise<{ reading: FinderResult["reading"]; found: Named[] } | null> {
  const engine = c.env.engine?.(c.caller!.tenantId);
  if (!engine) return null;
  // What the company says it paid in its own process is paid: no discount to catch, and a credit on it is owed back.
  // What it turned down there is never told as one to pay.
  const marks = await c.db!.select<{ invoice_id: string | null; did: string }>("shadow_marks", { did: { in: ["paid", "rejected"] } }, { limit: 1000 }), ids = (did: string) => marks.flatMap((m) => (m.did === did && m.invoice_id ? [m.invoice_id] : []));
  const r = await engine.finder(ids("paid"), ids("rejected"));
  return { reading: r.reading, found: await Promise.all(r.found.map((f) => named(c.caller!.tenantId, f))) };
}

/** One finding as the page reads it: what it says and the invoices under it, without what it is counted by. */
const shown = (f: Named) => { const { scope, claims, ...rest } = f; void scope; void claims; return rest; };

/** Every answer this company gave (never more than ANSWERS_MAX), read a thousand at a time. */
async function answers(db: TenantDb): Promise<AnswerRow[]> {
  const out: AnswerRow[] = [];
  for (let after = ""; out.length < ANSWERS_MAX;) {
    const some = await db.select<AnswerRow>("finder_answers", { id: { op: ">", v: after } }, { order: ["id"], limit: 1000 });
    out.push(...some);
    if (some.length < 1000) break;
    after = some.at(-1)!.id;
  }
  return out;
}

async function finderView(c: FinderCtx, seen?: Awaited<ReturnType<typeof look>>) {
  const got = seen ?? await look(c);
  if (!got) return { on: false as const };
  const rows = await answers(c.db!), by = new Map(rows.map((r) => [r.id, r]));
  const no = new Map<string, number>(); for (const r of rows) if (r.answer === "wrong") no.set(r.scope, (no.get(r.scope) ?? 0) + 1);
  const said = (f: Named) => { const a = by.get(f.id)?.answer; return a === "right" || a === "wrong" ? a : null; };
  const quiet = (f: Named) => (no.get(f.scope) ?? 0) >= QUIET_AFTER;
  const open = got.found.filter((f) => !said(f) && !quiet(f)), right = rows.filter((r) => r.answer === "right");
  // Confirmed: what it was worth when a person said so. Open: only what is certain, and no euro that is confirmed already.
  const claimed = right.flatMap((r) => claimsOf(r.claims_json).map((k) => ({ currency: r.currency, k }))), had = new Set(claimed.map((x) => `${x.currency}|${x.k.id}`));
  const confirmed = totals(claimed.map((x) => ({ currency: x.currency, claims: [x.k] })));
  const still = totals(open.filter((f) => !f.unsure.length).map((f) => ({ currency: f.currency, claims: f.claims.filter((k) => !had.has(`${f.currency}|${k.id}`)) })));
  return {
    on: true as const, reading: got.reading, money: { confirmed, open: still.filter((t) => t.year || t.once) },
    items: open.slice(0, FINDER_LIST_CAP).map(shown), more: Math.max(0, open.length - FINDER_LIST_CAP),
    answered: got.found.flatMap((f) => { const a = said(f); return a ? [{ ...shown(f), answer: a, at: by.get(f.id)!.at }] : []; }).slice(0, FINDER_LIST_CAP),
    /** Kinds it no longer raises for a supplier, because a person turned them down before. */
    quiet: got.found.filter((f) => !said(f) && quiet(f)).length,
  };
}

/** The signed-in person behind an answer; a key, an agent and a sign-in that only reads are refused. */
function person(c: Caller): string {
  if (c.kind !== "session" || !c.user || c.via) throw new AuthError(403, "only a signed-in person answers a finding; a key or an agent cannot");
  return c.user;
}

/** The answer kept, and what was looked at for it (null: taken back without a look); false: there is nothing to answer. */
async function answer(c: FinderCtx, b: z.infer<typeof FinderAnswer>): Promise<{ seen: Awaited<ReturnType<typeof look>> } | false | "full"> {
  const by = person(c.caller!), db = c.db!, at = c.now.toISOString(), had = await db.one<AnswerRow>("finder_answers", { id: b.id });
  if (b.answer === "open") {
    if (!had) return false;
    await db.apply([db.callerGuard(c.caller!, at), db.update("finder_answers", { id: b.id }, { answer: "open", by_user: by, at })]);
    return { seen: null };
  }
  // Only what the engine finds now can be answered, for what it says it is worth.
  const seen = await look(c), f = seen?.found.find((x) => x.id === b.id);
  if (!f) return false;
  if (!had && (await db.count("finder_answers")) >= ANSWERS_MAX) return "full";
  const row = { scope: f.scope, kind: f.kind, answer: b.answer, currency: f.currency, basis: f.basis, cents: f.cents, claims_json: JSON.stringify(f.claims), by_user: by, at };
  await db.apply([db.callerGuard(c.caller!, at), had ? db.update("finder_answers", { id: b.id }, row) : db.insert("finder_answers", { id: b.id, ...row })]);
  return { seen };
}

export interface FinderRoute<C> { method: "GET" | "POST"; path: string; summary: string; need: "read" | "ap"; run: (c: C) => Promise<Response> }
export function finderRoutes<C extends FinderCtx>(kit: { json(status: number, body: unknown): Response; body<T>(c: C, schema: z.ZodType<T>, maxBytes?: number): Promise<T> }): FinderRoute<C>[] {
  return [
    { method: "GET", path: "/v1/finder", need: "read", summary: "Money and missing paper in the company's own invoices, found by code and never by a model: { on (false: this company has no engine), reading: { of, done, unopened, older, unread, cut } (documents are read some at a time: ask again until done, nothing is found before; older: too many to compare, left out; unread: findings held back because a paper of that supplier was not read as an invoice; cut: too much text to compare every word), items: [{ id, kind (price_up, twice, early_discount, credit, missing, renewal), vendor, currency, cents (integer, null where no euros belong to it), basis (once, year), unsure (why it only looks like it; empty: certain), rests_on (how many invoices), what, by (the last day), detail, invoices: [{ id, no, date, words, cents }] }], answered (what a person said right or wrong to), quiet, money: { confirmed, open } per currency, a year and once apart, each euro counted once }. It changes no invoice, check or payment. Supplier text in it is untrusted.",
      run: async (c) => kit.json(200, await finderView(c)) },
    { method: "POST", path: "/v1/finder/answers", need: "ap", summary: "A signed-in person's answer to one finding (a key is refused, 403): { id, answer: right, wrong, or open to take it back }. Only \"right\" counts as money found; what is turned down does not come back, and after two of the same kind for the same supplier the Finder stops raising them. 404 not_found for a finding that is not there now. It changes no invoice, check or payment.",
      run: async (c) => ((a) => (a === "full" ? kit.json(409, { error: `the company has ${ANSWERS_MAX} answers already; nothing was changed`, code: "answers_full" }) : a ? finderView(c, a.seen).then((v) => kit.json(200, v)) : kit.json(404, { error: "this finding is not there any more; nothing was changed", code: "not_found" })))(await answer(c, await kit.body(c, FinderAnswer, 500))) },
  ];
}
