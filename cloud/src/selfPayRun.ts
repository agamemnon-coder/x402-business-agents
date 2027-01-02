// What follows a mail that was filed (1 Jan 2027): an invoice in it is paid without anybody pressing anything, when the
// CFO's own signed rule allows it (../../src/engine/selfPay.ts, docs/security/payment-controls.md "5. Paid by itself"), and
// otherwise it waits and the page says why in one sentence (./selfPayView.ts).
//
// This is the ONLY caller of the engine's selfPay: no route, key, agent, tool or chat starts it (test/self-pay-rule.
// test.ts reads the source). It asks, in order, what the route behind "Pay" asks before the engine (./engine/routes.ts
// POST /v1/engine/invoices/{id}/pay): the platform freeze, Sentinel Guard, an invoice its supplier corrected, a pilot's
// window and caps, and whether another invoice may be the same bill. And one thing more: whose address the mail is from. There a person answers a doubt; here every doubt, and
// everything that cannot be read, is a no.
//
// One row of self_pay_runs for each invoice, written before the engine is asked, holds three things: the invoice is never
// tried a second time, also when the same mail comes twice at once; the day's number and sum are counted here as well as in
// the engine, so an engine put back from a backup does not start the day again; and the page can say why it waits. The place in
// the day is taken last, when nothing speaks against the invoice any more, so what a stranger mails never takes another's. A stop
// between the row and the engine's answer leaves the row as it is: nothing tries it again, a person looks.
import type { SelfPayAnswer, SelfPayState, SelfPayWhy } from "../../src/engine/selfPay.js";
import { FREE_MAIL } from "../../src/compliance/kyb.js";
import { correctionHold } from "./a2aCorrections.js";
import type { EngineApi, InvoiceView } from "./engine/api.js";
import { guardGate } from "./guard.js";
import { logEvent, redact } from "./log.js";
import { centsOf, companyMode, PilotRefused, pilotPrecheck } from "./pilot.js";
import { kybOf } from "./pilotKyb.js";
import { freezeState } from "./platformFreeze.js";
import { doublesOf } from "./sameBill.js";
import type { Sql } from "./store.js";
import { TenantDb } from "./tenant.js";

export type { SelfPayAnswer, SelfPayWhy } from "../../src/engine/selfPay.js";
/** How long one payment may take before its outcome is called not known. The engine goes on; nothing is tried again. */
export const SELF_PAY_ANSWER_MS = 3 * 60_000;

/** cloud/migrations/0167_self_pay.sql, word for word (test/self-pay.test.ts), for a cloud whose migration did not run yet. */
export const SELF_PAY_RUNS_TABLE = "CREATE TABLE IF NOT EXISTS self_pay_runs (tenant_id TEXT NOT NULL, invoice_id TEXT NOT NULL, doc_sha256 TEXT NOT NULL, at TEXT NOT NULL, day TEXT NOT NULL, cents INTEGER NOT NULL, outcome TEXT NOT NULL CHECK (outcome IN ('started', 'paid', 'sent', 'waits')), why TEXT, proposal_id TEXT, PRIMARY KEY (tenant_id, invoice_id))";
/** `started`: the engine was asked and no answer came. */
export interface SelfPayRow { invoice_id: string; doc_sha256: string; at: string; day: string; cents: number; outcome: "started" | "paid" | "sent" | "waits"; why: SelfPayWhy | null; proposal_id: string | null }
export interface SelfPayEnv { sql: Sql; engine(tenantId: string): EngineApi; now?: () => Date; /** Tests only. */ answerMs?: number }

const waits = (why: SelfPayWhy, proposal_id?: string | null): SelfPayAnswer => ({ outcome: "waits", why, ...(proposal_id ? { proposal_id } : {}) });
const noted = (r: SelfPayRow): SelfPayAnswer => (r.outcome === "paid" || r.outcome === "sent" ? { outcome: r.outcome, proposal_id: r.proposal_id ?? "" } : waits(r.why ?? "not_known", r.proposal_id));

/**
 * After a mail's invoices were filed (./edge/inbox.ts), or invoices Purser made itself for a sandbox company. `more`: the
 * mail brought something beside them that was not filed, or that was here already. `sender`: its one address ("" when it is not
 * plainly one), which the mail's own way in says; a mail without one starts nothing. Never throws: the mail is filed either way.
 */
export async function afterFiled(env: SelfPayEnv, tenantId: string, invoiceIds: readonly string[], from: "mail" | "made_here", o: { more?: boolean; sender?: string } = {}): Promise<readonly SelfPayAnswer[]> {
  const ids = [...new Set(invoiceIds)];
  if (!ids.length || tenantId.startsWith("t_try_")) return ids.map(() => waits("off"));
  const failed = (what: string, e: unknown): void => logEvent("error", "self_pay_not_known", { tenant: tenantId, what, error: redact(e instanceof Error ? e.message : String(e)).slice(0, 200) });
  let engine: EngineApi, state: SelfPayState, sandbox = false, no: SelfPayWhy | null = null;
  try {
    engine = env.engine(tenantId);
    state = await inTime(engine.selfPayState(), env.answerMs);
    // Off, as every company starts: nothing is read, written or said.
    if (!state.on) return ids.map(() => waits(state.unsigned ? "not_signed" : "off"));
    await env.sql.exec(SELF_PAY_RUNS_TABLE);
    if (from === "made_here") sandbox = (await companyMode(env.sql, tenantId))?.sandbox === true;
    else if (!o.sender) no = "sender";
    else no = await whoseMail(env.sql, tenantId, o.sender, state.own);
  } catch (e) { failed("the rule", e); return ids.map(() => waits("not_known")); }
  const out: SelfPayAnswer[] = [];
  for (const id of ids) {
    try { out.push(await one(env, tenantId, engine, state, id, from === "made_here" ? (sandbox ? null : "source") : ids.length > 1 || o.more ? "several_in_mail" : no)); } catch (e) { failed(id, e); out.push(waits("not_known")); }
  }
  return out;
}

/** `no`: why it is not tried, known before anything of it is read. */
async function one(env: SelfPayEnv, tenantId: string, engine: EngineApi, state: SelfPayState, id: string, no: SelfPayWhy | null): Promise<SelfPayAnswer> {
  const now = env.now?.() ?? new Date(), inv = await inTime(engine.invoice(id), env.answerMs);
  if (!inv) return waits("not_known");
  // The place of this invoice, once for its life. Until an answer is written it says that nobody knows.
  const mine = await env.sql.run("INSERT OR IGNORE INTO self_pay_runs (tenant_id, invoice_id, doc_sha256, at, day, cents, outcome, why, proposal_id) VALUES (?, ?, ?, ?, ?, 0, 'waits', 'not_known', NULL)", [tenantId, id, inv.doc_sha256, now.toISOString(), state.day]);
  if (mine.changes !== 1) {
    const had = await selfPayRow(env.sql, tenantId, inv);
    return had ? noted(had) : waits("not_known");
  }
  const tell = async (a: SelfPayAnswer, keeps = false): Promise<SelfPayAnswer> => {
    await env.sql.run("UPDATE self_pay_runs SET outcome = ?, why = ?, proposal_id = ? WHERE tenant_id = ? AND invoice_id = ?", [keeps ? "started" : a.outcome, a.outcome === "waits" ? a.why : null, a.proposal_id ?? null, tenantId, id]);
    return a;
  };
  const why = no ?? await asked(env, tenantId, engine, inv, now);
  if (why) return tell(waits(why));
  const cents = centsOf(inv.total);
  if (cents === null) return tell(waits("not_payable"));
  // What the engine has against it, before a place is taken: it is asked again when it is started.
  const refused = (await inTime(engine.selfPayState(id), env.answerMs)).refused;
  if (refused !== null) return tell(waits(refused ?? "not_known"));
  // Its place in the day, in one statement: of two at once the second sees the first.
  const today = "FROM self_pay_runs WHERE tenant_id = ? AND day = ? AND outcome <> 'waits'";
  const room = await env.sql.run(`UPDATE self_pay_runs SET outcome = 'started', why = NULL, cents = ? WHERE tenant_id = ? AND invoice_id = ? AND outcome = 'waits'
    AND (SELECT COUNT(*) ${today}) < ? AND (SELECT COALESCE(SUM(cents), 0) ${today}) + ? <= ?`, [cents, tenantId, id, tenantId, state.day, state.most_a_day, tenantId, state.day, cents, state.day_cents]);
  if (room.changes !== 1) return tell(waits("day_cap"));
  // No answer leaves the row "started": it may have been paid, so it keeps its place and a person looks.
  const a = await inTime(engine.selfPay(id), env.answerMs);
  // Whether it may still pay is the engine's to say: then its place is not given back.
  return tell(a, a.outcome === "waits" && a.may_still_pay === true);
}

/** What the "Pay" route asks before the engine, each doubt a no. Throws where something cannot be read. */
async function asked(env: SelfPayEnv, tenantId: string, engine: EngineApi, inv: InvoiceView, now: Date): Promise<SelfPayWhy | null> {
  // What holds the invoice itself goes first: it is what a person has to do something about. The engine asks it again.
  if (inv.status === "needs_vendor") return "supplier";
  if (inv.credit_note) return "not_payable";
  if (inv.status === "needs_review" || inv.status === "blocked") return "finding";
  // This very document was paid by itself, or begun, under another number: an engine that was put back counts again from there.
  if (await env.sql.first("SELECT 1 AS x FROM self_pay_runs WHERE tenant_id = ? AND doc_sha256 = ? AND invoice_id <> ? AND outcome <> 'waits' LIMIT 1", [tenantId, inv.doc_sha256, inv.id])) return "same_bill";
  if ((await freezeState(env.sql)).on) return "stopped";
  // As for a press of Pay, and as for a signature: where the guard asks for a fresh look of a person, nobody is here to give it.
  for (const route of ["pay", "approve"] as const) if (await guardGate(env.sql, tenantId, { route, proposal: null, fresh: async () => false })) return "stopped";
  const db = new TenantDb(env.sql, tenantId);
  if (await correctionHold(db, engine, now, { invoices: [inv.id] })) return "same_bill";
  try { await pilotPrecheck(env.sql, tenantId, [inv.total], now); } catch (e) {
    if (!(e instanceof PilotRefused)) throw e;
    return e.code !== "pilot_cap" ? "stopped" : /cap per payment/.test(e.message) ? "over_limit" : "day_cap";
  }
  // Also where a person said that they are two bills, or that no other is coming: who signs still reads that, so code does not pay it.
  return (await doublesOf(db, now, { ids: [inv.id], engine })).has(inv.id) ? "same_bill" : null;
}

/** The mail domains that are the company's own, as far as Purser knows: of its members' addresses, of its identity check, and the one the signed rule names. A mail service for everybody is none. */
export async function ownMail(sql: Sql, tenantId: string, named?: string): Promise<string[]> {
  const kyb = await kybOf(sql, tenantId);
  const all = [...(await members(sql, tenantId)).map((m) => m.split("@")[1] ?? ""), ...(kyb ? [kyb.company_domain, kyb.signatory_email_domain] : []), named ?? ""];
  return [...new Set(all.map((d) => (d ?? "").toLowerCase().replace(/^https?:\/\/|\/$/g, "")).filter((d) => d && !FREE_MAIL.has(d)))];
}
const bare = (a: string): string => a.toLowerCase().trim().replace(/\+[^@]*@/, "@");
const members = async (sql: Sql, tenantId: string): Promise<string[]> => (await sql.all<{ email: string | null }>("SELECT email FROM users WHERE tenant_id = ?", [tenantId])).flatMap((u) => (u.email ? [bare(u.email)] : []));

/**
 * Why a mail from this address starts nothing, or null. It is the company's own ("source"): a member's, or one at a domain of its
 * own, or above or under it. Whoever forwards a bill from there is not its supplier, whatever was paid before. And where no domain
 * of its own is known at all ("own_domain") that cannot be told of anybody, so nothing is paid by itself until somebody says which it is.
 */
async function whoseMail(sql: Sql, tenantId: string, address: string, named?: string): Promise<SelfPayWhy | null> {
  const domain = address.split("@")[1]!, domains = await ownMail(sql, tenantId, named);
  if ((await members(sql, tenantId)).includes(bare(address)) || domains.some((d) => domain === d || domain.endsWith(`.${d}`) || d.endsWith(`.${domain}`))) return "source";
  return domains.length ? null : "own_domain";
}

/** The row of this very document; an invoice of the same number in an engine that was put back is another one. */
export async function selfPayRow(sql: Sql, tenantId: string, inv: { id: string; doc_sha256: string | null }): Promise<SelfPayRow | null> {
  const r = await sql.first<SelfPayRow>("SELECT invoice_id, doc_sha256, at, day, cents, outcome, why, proposal_id FROM self_pay_runs WHERE tenant_id = ? AND invoice_id = ?", [tenantId, inv.id]);
  return r && r.doc_sha256 === inv.doc_sha256 ? r : null;
}

/** Invoices as the engine's list gives them, each that was not paid by itself with why (`self_pay`). A list never fails for it: then it says nothing of it. */
export async function withSelfPay<T extends { id: string; doc_sha256: string }>(sql: Sql, tenantId: string, items: readonly T[]): Promise<(T & { self_pay?: { outcome: "waits" | "started"; why: SelfPayWhy | null; at: string } })[]> {
  const rows = await sql.all<Pick<SelfPayRow, "invoice_id" | "doc_sha256" | "at" | "why"> & { outcome: "waits" | "started" }>("SELECT invoice_id, doc_sha256, at, outcome, why FROM self_pay_runs WHERE tenant_id = ? AND outcome IN ('waits', 'started')", [tenantId]).catch(() => []);
  const by = new Map(rows.map((r) => [`${r.invoice_id} ${r.doc_sha256}`, r]));
  return items.map((i) => { const r = by.get(`${i.id} ${i.doc_sha256}`); return r ? { ...i, self_pay: { outcome: r.outcome, why: r.why, at: r.at } } : i; });
}

/** An engine that does not answer is not waited for without end. */
async function inTime<T>(p: Promise<T>, ms = SELF_PAY_ANSWER_MS): Promise<T> {
  let t: ReturnType<typeof setTimeout> | undefined;
  try { return await Promise.race([p, new Promise<never>((_, no) => { t = setTimeout(() => no(new Error("the engine did not answer in time")), ms); })]); } finally { clearTimeout(t); }
}
