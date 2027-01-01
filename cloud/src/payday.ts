// The company's payment day (31 Dec 2026; docs/payday.md): an owner chooses a weekday and an hour once; that day the page shows
// what can be paid, what can wait and what needs a person first, and one message says how many are ready.
//   GET  /v1/payday   the list, and the setting
//   POST /v1/payday   an owner sets the day, the hour and the short message on other working days
// Nothing here files, approves or pays: the page files with the batch route that exists, and the CFO signs as always. A clock
// that needs the engine gets PaydayEngine: two calls and no more, so a call that proposes or pays does not compile.
//
// The clock (paydayClock, every five minutes from ./worker.ts, never while the platform freeze stands):
//   a lapse       a request nobody signed in time is told once, to the people who heard of the request; all of one company
//                 that lapsed in one look are one message. The log of the company says that it lapsed; only when it says
//                 nothing yet is that company's engine opened and asked to follow its payments.
//   the day       at the company's hour, or later that day when the hour was missed: on a payment day what is ready; on
//                 another bank day a short message, and only when something was stopped or lapsed since the last look.
// A row of told_messages is written before anything is sent, so two clocks, or a stop in between, give one message or none.
// A message holds counts, totals, one invoice's own number and one link to Purser: no supplier's word, no account, no way to
// approve. A company of /try, the demo company and a closed one hear nothing, and a target in its first day neither.
import { z } from "zod";
import { addBankDays, isBankDay } from "../../src/lib/bankDays.js";
import { BUSINESS_ZONE, businessDay } from "../../src/lib/businessDay.js";
import { fromCents, toCents } from "../../src/lib/money.js";
import { isNoted, isStopped, paydayList, paydayOf, paydayOnOrBefore, type PaydayInvoice, type PaydayRow } from "../../src/payouts/paydayList.js";
import { dispatchTold, liveTargetsOf, type AlertProviders } from "./alerts.js";
import { AuthError, type Caller } from "./auth.js";
import { pendingUntil, type ActivationId } from "./activation.js";
import { ofMany } from "./billState.js";
import { heldReason, TODAY_WORDS, type HeldInvoice } from "./consoleToday.js";
import type { EngineApi } from "./engine/api.js";
import { raisesEvents } from "./engine/events.js";
import { logEvent } from "./log.js";
import type { Outbound } from "./monitor.js";
import { askedTurns } from "./questions.js";
import { doublesOf } from "./sameBill.js";
import { mayBeOut, unsure } from "./stands.js";
import type { Sql } from "./store.js";
import { ENGINE_MS, within } from "./within.js";
import { TenantDb, WriteConflict } from "./tenant.js";

const Payday = z.object({ weekday: z.number().int().min(1).max(5).nullable(), hour: z.number().int().min(7).max(18), brief: z.boolean() }).strict();
export const PAYDAY_BODIES: Record<string, z.ZodType> = { "POST /v1/payday": Payday };

export type PaydayEngine = Pick<EngineApi, "invoices" | "sync">;
type Engines = (tenantId: string) => PaydayEngine;
export interface PaydayCtx { db: TenantDb | null; now: Date; caller: Caller | null; env: { sql: Sql; engine?: Engines; alerts?: AlertProviders | undefined; outbound?: Outbound | undefined } }

type Lang = "en" | "nl";
interface Setting { weekday: number | null; hour: number; brief: number; set_by: string; set_at: string }
interface Total { currency: string; total: string }

/** The signed-in owner who sets it; a key, an agent, another role and a sign-in that only reads are refused. */
function owner(c: Caller): string {
  if (c.kind !== "session" || !c.user || c.via || c.role !== "owner") throw new AuthError(403, "only a signed-in owner sets the payment day; a key or an agent cannot");
  return c.user;
}

// --- The page ----------------------------------------------------------------------------------------------------------

/** One of Purser's own sentences (./consoleToday.ts) in both languages: the page shows its reader's. */
function sentence(key: string, of = ""): { en: string; nl: string } {
  const say = (l: Lang) => { const w = TODAY_WORDS[l] as unknown as Record<string, string>; return (w[key] ?? w.w_person!).replace("{id}", /^[A-Za-z0-9_.:-]{1,64}$/.test(of) ? of : "?"); };
  return { en: say("en"), nl: say("nl") };
}
const reason = (i: PaydayInvoice) => { const { key, of } = heldReason(i as unknown as HeldInvoice); return sentence(key, of); };
/** Why a ready one is not ticked: another invoice may be the same bill, its supplier collects it, a twin of it, or what a check noted. */
const note = (i: PaydayInvoice) => (i.double && !i.double.answered ? i.double.says : i.debit_hold ? sentence("w_debit") : i.same_invoice?.held ? sentence("b_copy") : isNoted(i) ? reason(i) : null);

/** Whether somebody hears a message now: a target past its first day, on a channel this cloud can send on. */
async function heard(sql: Sql, tenantId: string, now: Date, p: AlertProviders | undefined): Promise<boolean> {
  return (await liveTargetsOf(sql, tenantId, now)).some((t) => t.target !== null && (t.channel === "whatsapp" ? !!p?.twilio : t.channel === "email" ? !!p?.email : true));
}

/** Whether a request for a signature goes to anybody now: a target, or the webhook or a chat channel past its first day. */
async function asks(c: PaydayCtx, tenantId: string, hears: boolean): Promise<boolean> {
  if (!raisesEvents(tenantId)) return false;
  if (hears || !c.env.outbound) return hears;
  type Hook = { id: string; disabled_at: string | null };
  for (const [table, kind] of [["chat_hooks", "chat"], ["webhooks", "webhook"]] as const) for (const h of await c.db!.select<Hook>(table, {}))
    if (!h.disabled_at && !(await pendingUntil(c.env.sql, tenantId, `${kind}.${h.id}` as ActivationId, c.now))) return true;
  return false;
}

const withSupplier = (t: { since: string; turn: string } | undefined) => (t?.turn === "supplier" ? { with_supplier: t.since } : {});

/** What is paid or refused is in no group here, so nothing more is looked up about it. */
const DONE = ["paid", "paid_elsewhere", "rejected"];
/** The company's open invoices for that day, each with what the page and the message go by: whether a payment of it may be out, whether its supplier has to answer, and whether it may be the same bill as another one. */
async function listed(db: TenantDb, engine: Pick<EngineApi, "invoices">, now: Date) {
  const all = await engine.invoices({ without: DONE }), open = await mayBeOut(db, all), turns = await askedTurns(db, now), two = await doublesOf(db, now);
  return { all, turns, by: new Map(all.map((i) => { const double = two.get(i.id); return [i.id, { ...i, uncertain: open.has(i.id), ...withSupplier(turns.get(i.id)), ...(double ? { double } : {}) } as PaydayInvoice]; })) };
}

async function paydayView(c: PaydayCtx) {
  const who = c.caller!, id = who.tenantId, engine = c.env.engine?.(id), s = await c.db!.one<Setting>("payday_settings", {});
  const person = who.kind === "session" && !who.via, today = businessDay(c.now), day = s?.weekday ?? null, hears = await heard(c.env.sql, id, c.now, c.env.alerts);
  const base = { setting: s && { weekday: s.weekday, hour: s.hour, brief: !!s.brief }, may_set: person && !!who.user && who.role === "owner", may_file: person && who.scopes.has("admin"), heard: hears, told: await asks(c, id, hears), today };
  if (!engine) return { on: false, ...base, next_payday: null, payday: null, now: [], later: [], maybe: [], first: [], first_all: 0, asked: [], totals: [], waiting: 0, requests: [], quiet: false };
  const { all, by } = await listed(c.db!, engine, c.now);
  // What was filed and nobody signed yet: it is in no group, and the page says that it is there. One whose time is over is free again
  // once its engine looked (POST /v1/engine/sync): the page asks for that itself (./everyone.ts ranOut).
  const requests = all.flatMap((i) => (i.status === "waiting_cfo" && i.proposal?.status === "PENDING_APPROVAL" ? [{ id: i.proposal.id, status: i.proposal.status, expires_at: i.proposal.expires_at ?? "" }] : []));
  const waiting = requests.filter((p) => !(p.expires_at && Date.parse(p.expires_at) <= c.now.getTime())).length;
  const l = paydayList([...by.values()], today, day), row = (r: PaydayRow) => ({ ...r, note: note(by.get(r.id)!) });
  const last = day === null ? null : paydayOnOrBefore(today, day);
  return {
    on: true, ...base, next_payday: l.next,
    // The payment day it is about: today, or the one before until the next bank day is over. Home has its line then.
    payday: last && addBankDays(last, 1) >= today ? last : null,
    now: l.now.map(row), later: l.later.map(row), maybe: l.maybe.map(row),
    first: l.first.map((i) => ({ id: i.id, vendor: i.vendor, invoice_no: i.invoice_no, amount: i.total, currency: i.currency, says: reason(i) })), first_all: l.first_all, totals: l.totals,
    asked: l.asked.map((i) => ({ id: i.id, vendor: i.vendor, invoice_no: i.invoice_no, amount: i.total, currency: i.currency, since: i.with_supplier! })),
    waiting, requests, quiet: l.quiet && !waiting,
  };
}

/** What is ready on the company's payment day, once its hour is there, for who shows it elsewhere (the chat in Teams on the Node host); null: no such day, too early, or `had` is that day. The same list and the same hour as the day's message. */
export async function paydayToday(sql: Sql, tenantId: string, engine: PaydayEngine, now: Date, had: string | null): Promise<{ day: string; ready: string[] } | null> {
  const db = new TenantDb(sql, tenantId), day = businessDay(now), s = day === had ? null : await db.one<Setting>("payday_settings", {});
  if (!s || !paydayOf(day, s.weekday) || hourOf(now) < s.hour) return null;
  await engine.sync();
  return { day, ready: paydayList([...(await listed(db, engine, now)).by.values()], day, s.weekday).now.map((r) => r.id) };
}

async function setPayday(c: PaydayCtx, b: z.infer<typeof Payday>, by: string): Promise<void> {
  const db = c.db!, row = { weekday: b.weekday, hour: b.hour, brief: b.brief ? 1 : 0, set_by: by, set_at: c.now.toISOString() };
  if (await db.change(db.update("payday_settings", {}, row))) return;
  try { await db.apply([db.insert("payday_settings", row)]); } catch (e) {
    // Another tab of an owner wrote the first one in between.
    if (!(e instanceof WriteConflict)) throw e;
    await db.change(db.update("payday_settings", {}, row));
  }
}

interface Kit<C> { json(status: number, body: unknown): Response; body<T>(c: C, schema: z.ZodType<T>, maxBytes?: number): Promise<T> }
export interface PaydayRoute<C> { method: "GET" | "POST"; path: string; summary: string; need: "read" | "admin"; run: (c: C) => Promise<Response> }
export function paydayRoutes<C extends PaydayCtx>(kit: Kit<C>): PaydayRoute<C>[] {
  return [
    { method: "GET", path: "/v1/payday", need: "read", summary: "What the company can pay now, worked out by code: { on (false: this company has no engine), setting ({ weekday: 1 Monday to 5 Friday or null, hour, brief }, or null), may_set, may_file, heard (somebody gets the message), told (somebody is told when a payment waits for a signature), today, next_payday, now (ready, and due before the next payment day), later (ready, can wait), maybe (ready, and it may have been paid already: look at the bank first; the batch route refuses it), first (held: a person looks first), asked (held, and its supplier has to answer: { id, vendor, invoice_no, amount, currency, since }), totals: [{ currency, total }], waiting (how many wait for a signature), requests (each of those that nobody signed: { id, status, expires_at }), quiet (nothing waits, is stopped or is due) }. It files, approves and pays nothing.",
      run: async (c) => kit.json(200, await paydayView(c)) },
    { method: "POST", path: "/v1/payday", need: "admin", summary: "A signed-in owner sets the payment day (a key is refused, 403): { weekday: 1 Monday to 5 Friday, or null for no fixed day, hour: 7 to 18 in Amsterdam, brief: a short message on other working days when something was stopped or not signed in time }. It only says when the company is told: nothing is filed, approved or paid by it.",
      run: async (c) => { const by = owner(c.caller!); await setPayday(c, await kit.body(c, Payday, 500), by); return kit.json(200, await paydayView(c)); } },
  ];
}

// --- The messages ------------------------------------------------------------------------------------------------------

/** An amount as the message's language writes it: EUR 14.220,50 or EUR 14,220.50. */
const money = (l: Lang, t: Total): string => { const [w, c] = t.total.split("."), g = w!.replace(/\B(?=(\d{3})+(?!\d))/g, l === "nl" ? "." : ","); return `${t.currency} ${g}${l === "nl" ? "," : "."}${c}`; };
const sums = (l: Lang, ts: readonly Total[]): string => ts.map((t) => money(l, t)).join(l === "nl" ? " en " : " and ");
const LAST = { nl: "Dit bericht keurt niets goed. Dat kan alleen met de passkey, in Purser.", en: "This message approves nothing. Only the passkey, in Purser, can." } as const;
const DAYS = { nl: ["zondag", "maandag", "dinsdag", "woensdag", "donderdag", "vrijdag", "zaterdag"], en: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] } as const;
const named = (test: boolean, l: Lang, words: string): string => `${test ? (l === "nl" ? "[TESTGELD] " : "[TEST MONEY] ") : ""}Purser: ${words}`;
/** "Since yesterday", the weekday within a week, else the day itself. */
function sinceWord(l: Lang, since: string, today: string): string {
  const d = Math.round((Date.parse(today) - Date.parse(since)) / 86_400_000);
  if (d <= 1) return l === "nl" ? "gisteren" : "yesterday";
  return d < 7 ? DAYS[l][new Date(`${since}T00:00:00Z`).getUTCDay()]! : since;
}

export interface Message { subject: string; text: string }
export interface DayFacts { link: string; test: boolean; payday: boolean; ready: number; totals: readonly Total[]; held: number; stopped: number; lapsed: number; /** Of what lapsed, a payment may be out all the same. */ unsure?: boolean; fresh: number; since: string; today: string; questions: number; off: boolean }
/** The one message of a day, or null when there is nothing to say. */
export function dayMessage(l: Lang, f: DayFacts): Message | null {
  const nl = l === "nl", lines: string[] = [];
  if (f.payday) {
    if (!f.ready && !f.held) return null;
    const ready = !f.ready ? (nl ? "Er staat niets klaar." : "Nothing is ready.") : `${nl ? (f.ready === 1 ? "1 factuur staat klaar" : `${f.ready} facturen staan klaar`) : f.ready === 1 ? "1 invoice is ready" : `${f.ready} invoices are ready`}${f.totals.length ? `: ${sums(l, f.totals)}` : ""}.`;
    lines.push([ready, f.held ? (nl ? `${f.held} ${f.held === 1 ? "wacht" : "wachten"} nog op jou.` : `${f.held} still ${f.held === 1 ? "needs" : "need"} you.`) : ""].filter(Boolean).join(" "));
  } else {
    if (!f.stopped && !f.lapsed) return null;
    const w = sinceWord(l, f.since, f.today);
    lines.push([f.stopped ? (nl ? `Sinds ${w} tegengehouden: ${f.stopped}.` : `Stopped since ${w}: ${f.stopped}.`) : "",
      f.lapsed ? f.unsure ? (nl ? `Niet op tijd getekend: ${f.lapsed}. Er kan al een betaling van lopen, kijk eerst in Purser.` : `Not signed in time: ${f.lapsed}. There may already be a payment of it, look in Purser first.`)
        : (nl ? `Niet op tijd getekend: ${f.lapsed}, er is niets betaald.` : `Not signed in time: ${f.lapsed}, nothing was paid.`) : "",
      f.fresh ? (nl ? `Nieuwe leverancier: ${f.fresh}.` : `New supplier: ${f.fresh}.`) : ""].filter(Boolean).join(" "));
  }
  if (f.questions) lines.push(nl ? `Tijd om een leverancier opnieuw te vragen: ${f.questions}.` : `Time to ask a supplier again: ${f.questions}.`);
  if (f.off) lines.push(nl ? "Een webhook of kanaal heeft zichzelf uitgezet na twintig mislukte berichten. Zet het weer aan bij Koppelingen." : "A webhook or channel switched itself off after twenty failed messages. Set it again under Connections.");
  lines.push(`${nl ? "Bekijk ze in Purser" : "See them in Purser"}: ${f.link}`, LAST[l]);
  return { subject: named(f.test, l, f.payday ? (nl ? "betaaldag" : "payment day") : f.stopped ? (nl ? "er is iets tegengehouden" : "something was stopped") : nl ? "niet op tijd getekend" : "not signed in time"), text: lines.join("\n") };
}
/** What lapsed in one look, as one message: the invoice when it is one, else how many. `unsure`: of how many a payment may be
 *  out all the same, and then it never says that nothing was paid; `look`: how many cannot be asked for as they stand now. */
export function lapseMessage(l: Lang, f: { link: string; test: boolean; id: string; n: number; totals: readonly Total[]; look?: number; unsure?: number }): Message {
  const nl = l === "nl", what = f.n === 1 ? f.id : nl ? `${f.n} facturen` : `${f.n} invoices`, sum = f.totals.length ? `, ${sums(l, f.totals)}` : "", one = f.n === 1;
  const next = f.unsure ? (nl ? `${one ? "Er kan al een betaling van lopen" : `Van ${f.unsure} ervan kan al een betaling lopen`}. Kijk eerst in Purser.` : `There may already be a payment of ${one ? "it" : `${f.unsure} of them`}. Look in Purser first.`)
    : `${nl ? "Er is niets betaald" : "Nothing was paid"}. ${f.look ? (nl ? (one ? "Kijk er eerst naar" : `Kijk eerst naar ${f.look} ervan`) : `Look at ${one ? "it" : `${f.look} of them`} first`) : nl ? "Vraag het opnieuw met één druk" : "Ask again with one press"}.`;
  return { subject: named(f.test, l, nl ? "niet op tijd getekend" : "not signed in time"), text: [
    `${nl ? "Niet op tijd getekend" : "Not signed in time"}: ${what}${sum}. ${next}`,
    `${nl ? "Bekijk het in Purser" : "See it in Purser"}: ${f.link}`, LAST[l]].join("\n") };
}

// --- The clock ---------------------------------------------------------------------------------------------------------

export interface ClockEnv { sql: Sql; origin?: string; outbound?: Outbound | undefined; alerts?: AlertProviders | undefined; retryDelayMs?: number; engine?: Engines | undefined; /** How long one company's engine is waited for. */ engineMs?: number }

/** A request lives twenty minutes (src/config/policy.ts), and is looked back on for a day. */
const LIVES_MS = 20 * 60_000, LOOK_BACK_MS = 24 * 3_600_000;
/** Companies whose engine one run opens, for each of the two; the others are in the next. */
const COMPANIES = 20;
/** No other engine is opened once a run has taken this long: the guard and the next run wait for it, and the next one begins with others (turned). */
const RUN_MS = 4 * 60_000;

const body = (raw: string): Record<string, unknown> => { try { const v = JSON.parse(raw) as unknown; return v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {}; } catch { return {}; } };
const langOf = (s: string): Lang => (s === "nl" ? "nl" : "en");
/** Another one first in each run, so that some that keep failing never keep the rest waiting. */
const turned = <T>(xs: readonly T[], now: Date): T[] => { const at = xs.length ? (Math.floor(now.getTime() / 300_000) * COMPANIES) % xs.length : 0; return [...xs.slice(at), ...xs.slice(0, at)]; };
const totalsOf = (xs: readonly { currency: string; amount: string }[]): Total[] => {
  const m = new Map<string, number>();
  for (const x of xs) if (/^[A-Z]{3}$/.test(x.currency) && /^\d{1,12}\.\d{2}$/.test(x.amount)) m.set(x.currency, (m.get(x.currency) ?? 0) + toCents(x.amount));
  return [...m].sort(([a], [b]) => (a < b ? -1 : 1)).map(([currency, c]) => ({ currency, total: fromCents(c) }));
};

/** A request the people were told of: its proposal, its invoice and the amount it asked for. */
interface Asked { proposal: string; invoice: string; amount: string; currency: string }
/** One that ran out: the state its invoice is in now, and whether a payment of it may be out all the same (./billState.ts). */
interface Lapsed extends Asked { status: string; unsure: boolean }
const askedOf = (e: { invoice_id: string | null; data_json: string }): Asked | null => {
  const d = body(e.data_json), s = (k: string) => (typeof d[k] === "string" ? d[k] as string : "");
  return /^P-\d{1,12}$/.test(s("proposal_id")) && /^AP-\d{1,12}$/.test(e.invoice_id ?? "") ? { proposal: s("proposal_id"), invoice: e.invoice_id!, amount: s("amount"), currency: s("currency") } : null;
};
/** What ends a request in another way than by its time: signed, decided against, cancelled, or begun. */
const ENDS = ["proposal.approved", "proposal.within_limit", "proposal.executing", "proposal.executed", "proposal.failed", "proposal.rejected", "proposal.superseded", "proposal.cancelled"];
const SINCE_THEN: ReadonlySet<string> = new Set(["paid", "paid_elsewhere", "rejected", "bank_file"]);

/**
 * Of these requests, those the company's log says ran out unsigned, whose invoice nobody paid, refused or asked for again
 * since; `open`: those it says nothing about yet. When a batch runs out the log has a row for each of its lines and one for
 * the batch: the lines are what people were told of, so the batch's own row is not counted beside them.
 */
async function ranOut(db: TenantDb, asked: readonly Asked[]): Promise<{ lapsed: Lapsed[]; open: Asked[] }> {
  const said = new Map<string, Set<string>>();
  for (const r of await ofMany(asked.map((a) => a.proposal), (subject) => db.select<{ subject: string; event: string }>("audit_rows", { subject, event: { in: ["proposal.expired", ...ENDS] } }))) said.set(r.subject, (said.get(r.subject) ?? new Set()).add(r.event));
  const over = asked.filter((a) => { const s = said.get(a.proposal); return s?.size === 1 && s.has("proposal.expired"); });
  const is = new Map((await ofMany([...new Set(over.map((a) => a.invoice))], (id) => db.select<{ id: string; status: string; body_json: string }>("invoices", { id }))).map((i) => [i.id, i]));
  const mine = over.flatMap((a) => { const i = is.get(a.invoice), p = i && body(i.body_json).proposal_id; return i && !SINCE_THEN.has(i.status) && !(i.status === "waiting_cfo" && p !== a.proposal) ? [{ ...a, status: i.status, proposal_id: typeof p === "string" ? p : null }] : []; });
  const out = await unsure(db, [...new Map(mine.map((a) => [a.invoice, { id: a.invoice, status: a.status, proposal_id: a.proposal_id }])).values()]);
  return { open: asked.filter((a) => !said.has(a.proposal)), lapsed: mine.map((a) => ({ ...a, unsure: out.has(a.invoice) })) };
}
const once = <T extends Asked>(xs: readonly T[]): T[] => [...new Map(xs.map((x) => [x.invoice, x])).values()];

/** Written before anything is sent. False: another clock was first. */
async function claim(db: TenantDb, keys: readonly string[], now: Date): Promise<boolean> {
  try { await db.apply(keys.map((key) => db.insert("told_messages", { key, at: now.toISOString() }))); return true; } catch (e) { if (e instanceof WriteConflict) return false; throw e; }
}
const send = (env: ClockEnv, tenantId: string, now: Date, key: string, m: Message, invoice = "") => dispatchTold({ sql: env.sql, tenantId, now, out: env.outbound, providers: env.alerts, retryDelayMs: env.retryDelayMs ?? 0, origin: env.origin ?? "" }, { key, invoice, ...m });
const failed = (what: string, tenant: string, e: unknown): void => { logEvent("error", what, { tenant, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" }); };

/** The open companies, each with its language, at most ninety at a time: what a clock reads names the companies that it reads for. */
async function companies(env: ClockEnv): Promise<Map<string, Lang>[]> {
  const all = (await env.sql.all<{ id: string; language: string }>("SELECT id, language FROM tenants WHERE closed_at IS NULL ORDER BY id")).filter((t) => raisesEvents(t.id)), out: Map<string, Lang>[] = [];
  for (let n = 0; n < all.length; n += 90) out.push(new Map(all.slice(n, n + 90).map((t) => [t.id, langOf(t.language)])));
  return out;
}

/** Requests that ran out unsigned, told to the people who heard of them. */
async function tellLapses(env: ClockEnv, now: Date, late: () => boolean): Promise<number> {
  const iso = (ms: number) => new Date(now.getTime() - ms).toISOString(), of = new Map<string, { lang: Lang; asked: Asked[] }>();
  // Told at its first try, whatever became of the webhook: `attempts`, not `sent_at`, says that the people got it.
  for (const open of await companies(env)) for (const e of await env.sql.all<{ tenant_id: string; invoice_id: string | null; data_json: string }>(`SELECT e.tenant_id, e.invoice_id, e.data_json FROM engine_events e
    WHERE e.tenant_id IN (${[...open].map(() => "?").join(", ")}) AND e.type = 'approval.needed' AND e.attempts > 0 AND e.created_at > ? AND e.created_at <= ?
      AND NOT EXISTS (SELECT 1 FROM told_messages m WHERE m.tenant_id = e.tenant_id AND m.key = 'lapsed|' || json_extract(e.data_json, '$.proposal_id')) ORDER BY e.tenant_id, e.created_at`, [...open.keys(), iso(LOOK_BACK_MS), iso(LIVES_MS)])) {
    const a = askedOf(e), lang = open.get(e.tenant_id); if (!a || !lang) continue;
    const x = of.get(e.tenant_id) ?? { lang, asked: [] }; x.asked.push(a); of.set(e.tenant_id, x);
  }
  let looks = 0, told = 0;
  for (const [id, x] of turned([...of], now)) try {
    const db = new TenantDb(env.sql, id);
    let r = await ranOut(db, x.asked);
    // Also when the log says it and the invoice was not given back yet: whether it can be asked for again is then not known.
    if ((r.open.length || r.lapsed.some((a) => a.status === "waiting_cfo")) && env.engine && looks < COMPANIES && !late()) { looks++; const engine = env.engine(id); await within(env.engineMs ?? ENGINE_MS, () => engine.sync()); r = await ranOut(db, x.asked); }
    if (!r.lapsed.length || !(await claim(db, r.lapsed.map((a) => `lapsed|${a.proposal}`), now))) continue;
    const each = once(r.lapsed), one = each[0]!;
    await send(env, id, now, `lapsed|${one.proposal}`, lapseMessage(x.lang, { test: env.alerts?.testMoney ?? true, id: one.invoice, n: each.length, look: each.filter((a) => a.status !== "ready").length, unsure: each.filter((a) => a.unsure).length, totals: totalsOf(each), link: `${env.origin ?? ""}/#/${each.length === 1 ? `invoices/${one.invoice}` : "payday"}` }), each.length === 1 ? one.invoice : "");
    told++;
  } catch (e) { failed("payday_lapse_failed", id, e); }
  return told;
}

/** What a check stopped after `since` and still stands stopped, and which of those only wait because their supplier is new. */
async function stoppedSince(db: TenantDb, since: string): Promise<{ stopped: number; fresh: number }> {
  const { rows } = await db.upTo<{ id: string; status: string; body_json: string }>("invoices", { status: { in: ["needs_review", "needs_vendor", "blocked"] } }, { order: ["updated_at", "id"], desc: true, max: 500 });
  const here = new Map(rows.flatMap((r) => {
    const b = body(r.body_json), fs = (Array.isArray(b.findings) ? b.findings : []).filter((f): f is { level: string; code: string } => !!f && typeof f === "object");
    return isStopped({ ...b, id: r.id, status: r.status, findings: fs, credit_note: b.credit_note ?? (b.doc_kind === "credit_note" || undefined) } as unknown as PaydayInvoice) ? [[r.id, r.status === "needs_vendor" && fs.every((f) => f.code === "new_supplier" || f.level === "warn" || f.level === "info")] as const] : [];
  }));
  // When each came into the state it is in: the first row of the stretch, as a second reason to stop it is no second time.
  const began = new Map<string, string>();
  for (const r of await ofMany([...here.keys()], (subject) => db.select<{ subject: string; ts: string; event: string; payload_json: string }>("audit_rows", { event: { in: ["ap.received", "ap.status"] }, subject }, { order: ["seq"] }))) {
    const p = body(r.payload_json), to = r.event === "ap.received" ? p.status : p.to;
    if (to !== "needs_review" && to !== "needs_vendor" && to !== "blocked") began.delete(r.subject); else if (!began.has(r.subject)) began.set(r.subject, r.ts);
  }
  const news = [...began].filter(([, ts]) => Date.parse(ts) > Date.parse(since)).map(([id]) => here.get(id)!);
  return { stopped: news.filter((n) => !n).length, fresh: news.filter(Boolean).length };
}
async function lapsedSince(db: TenantDb, since: string): Promise<{ lapsed: number; unsure: boolean }> {
  const day = (r: { ts: string }) => Date.parse(r.ts) > Date.parse(since), ids = new Set((await db.select<{ subject: string; ts: string }>("audit_rows", { event: "proposal.expired", ts: { op: ">=", v: since.slice(0, 10) } })).filter(day).map((r) => r.subject));
  if (!ids.size) return { lapsed: 0, unsure: false };
  const from = new Date(Date.parse(since) - LOOK_BACK_MS).toISOString();
  const asked = (await db.select<{ invoice_id: string | null; data_json: string }>("engine_events", { type: "approval.needed", created_at: { op: ">", v: from } })).map(askedOf).filter((a): a is Asked => !!a && ids.has(a.proposal));
  const each = once((await ranOut(db, asked)).lapsed);
  return { lapsed: each.length, unsure: each.some((a) => a.unsure) };
}

const hourOf = (at: Date): number => Number(new Intl.DateTimeFormat("en-GB", { timeZone: BUSINESS_ZONE, hour: "2-digit", hourCycle: "h23" }).format(at));

/** The one message of the day, for each company whose hour it is. */
async function tellDay(env: ClockEnv, now: Date, late: () => boolean): Promise<number> {
  const today = businessDay(now), hour = hourOf(now), key = `day|${today}`;
  if (!isBankDay(today)) return 0;
  const due = (await Promise.all((await companies(env)).map(async (open) => (await env.sql.all<Setting & { tenant_id: string }>(`SELECT s.tenant_id, s.weekday, s.hour, s.brief, s.set_at FROM payday_settings s
    WHERE s.tenant_id IN (${[...open].map(() => "?").join(", ")}) AND s.hour <= ? AND (s.weekday IS NOT NULL OR s.brief = 1) AND NOT EXISTS (SELECT 1 FROM told_messages m WHERE m.tenant_id = s.tenant_id AND m.key = ?) ORDER BY s.tenant_id`, [...open.keys(), hour, key])).flatMap((s) => { const l = open.get(s.tenant_id); return l ? [{ ...s, l }] : []; })))).flat()
    // An owner who sets it after that hour is on the page now: the first message comes on the next day that has one.
    .filter((s) => (paydayOf(today, s.weekday) || !!s.brief) && !(businessDay(s.set_at) === today && hourOf(new Date(s.set_at)) >= s.hour));
  let told = 0;
  for (const s of turned(due, now).slice(0, COMPANIES)) try {
    if (late()) break;
    const db = new TenantDb(env.sql, s.tenant_id), l = s.l, payday = paydayOf(today, s.weekday);
    const last = (await db.select<{ at: string }>("told_messages", { key: { op: "<", v: key } }, { order: ["key"], desc: true, limit: 1 }))[0]?.at ?? s.set_at;
    let ready = 0, held = 0, totals: Total[] = [], news = { stopped: 0, fresh: 0 }, out = { lapsed: 0, unsure: false };
    // What came by mail in the night is in the lists only once its engine told them.
    const engine = env.engine?.(s.tenant_id), day = engine ? await within(env.engineMs ?? ENGINE_MS, async () => { await engine.sync(); return payday ? listed(db, engine, now) : null; }) : null, turns = day?.turns ?? await askedTurns(db, now);
    if (payday) {
      if (!day) continue;
      // As on the page: one of which a payment may be out is not called ready, and its money is in no total. It waits for a person.
      const list = paydayList([...day.by.values()], today, s.weekday);
      ready = list.now.length; held = list.first_all + list.maybe.length; totals = list.totals;
    } else { news = await stoppedSince(db, last); out = await lapsedSince(db, last); }
    const questions = [...turns.values()].filter((t) => t.next === "again" || t.next === "call").length;
    const off = [...await db.select<{ disabled_at: string | null }>("webhooks", {}), ...await db.select<{ disabled_at: string | null }>("chat_hooks", {})].some((h) => h.disabled_at);
    // The day is taken also when it has nothing to say: what comes in later today is for the next message.
    if (!(await claim(db, [key], now))) continue;
    const m = dayMessage(l, { link: `${env.origin ?? ""}/#/${payday ? "payday" : "overview"}`, test: env.alerts?.testMoney ?? true, payday, ready, totals, held, ...out, ...news, since: businessDay(last), today, questions, off });
    if (!m) continue;
    await send(env, s.tenant_id, now, key, m); told++;
  } catch (e) { failed("payday_day_failed", s.tenant_id, e); }
  return told;
}

/** Every five minutes (./worker.ts), not while the platform freeze stands. One company that fails, or whose engine does not answer in time, is logged and stops no other. */
export async function paydayClock(env: ClockEnv, now: Date): Promise<{ lapsed: number; days: number }> {
  const t0 = performance.now(), late = () => performance.now() - t0 > RUN_MS, lapsed = await tellLapses(env, now, late), days = await tellDay(env, now, late);
  if (lapsed || days) logEvent("info", "payday_told", { lapsed, days });
  return { lapsed, days };
}
