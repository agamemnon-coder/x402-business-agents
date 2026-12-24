// "Something went wrong" (24 Dec 2026): a case for a payment that was wrong, from any payment's page. It says what to do at
// the bank now and until when (./bankRecall.ts), gives two mails as drafts and the evidence as it stood, stops the supplier
// when a person asks, and stays open until a person closes it with an outcome. The closed cases are the company's register:
// what happened, the cause, the cost and what was changed; the same cause twice puts a question to the owner.
//
//   GET  /v1/cases                      the register, newest first, the causes that came back, and this month in figures
//   POST /v1/cases                      open one: { payment, kind, note? }; one open case per payment
//   GET  /v1/cases/{id}                 one case: its steps, the bank's rules for it, the drafts, what is stopped now
//   GET  /v1/cases/{id}/evidence        the payment's record as it stood when the case was opened, byte for byte
//   GET  /v1/cases/{id}/mail            a draft as an .eml file (?to=bank|supplier&lang=en|nl); the bank's has the evidence
//   POST /v1/cases/{id}/stop-supplier   no payment to this supplier any more (any signed-in person who may see payments)
//   POST /v1/cases/{id}/steps           { step, note? }: a person says what they did (the bank called, the money back)
//   POST /v1/cases/{id}/close           { outcome, cause, cost, changed }: once, for good
//   POST /v1/cases/repeats              an owner answers why a cause came back: { cause, answer }
//
// Nothing here approves, pays or sends: a case is a record, a stop only tightens, and it is lifted elsewhere with a
// passkey. A write takes a signed-in person, never a key. Every read and write carries the tenant id (./tenant.ts). A
// payee's name, a note and an answer are texts: they are shown as text and given to no model.
import { z } from "zod";
import { payeeKey } from "../../src/guard/types.js";
import { AuthError, hasScope, ownAccountGate, type Caller } from "./auth.js";
import { bankAdvice, bankDraft, draftEml, oneLine, supplierDraft, WRONG_KINDS, type BankAdvice, type Draft, type WrongKind, type WrongPayment } from "./bankRecall.js";
import { sha256Hex } from "./crypto.js";
import type { EngineApi } from "./engine/api.js";
import { freezeByPerson, type GuardCloudEnv } from "./guard.js";
import { BadRequest } from "./read.js";
import type { DecisionFile } from "../../src/decision/record.js";
import { WriteConflict, type TenantDb } from "./tenant.js";
import type { Sql } from "./store.js";

export const CAUSES = ["reading", "check", "limit", "person", "supplier", "bank"] as const;
export type Cause = (typeof CAUSES)[number];
/** What a person says they did; the stops write their own step, from what the engine answered. */
export const SAID_STEPS = ["bank_asked", "bank_answered", "supplier_asked", "supplier_answered", "money_back", "note"] as const;
const LIST_MAX = 200, READ_MAX = 1000, EVIDENCE_MAX = 1_500_000, STEPS_MAX = 200;

const Text = (max: number) => z.string().trim().min(1).max(max);
export const OpenCase = z.object({ payment: z.string().regex(/^[A-Za-z0-9_.:-]{1,80}$/), kind: z.enum(WRONG_KINDS), note: Text(2000).optional() }).strict();
export const CaseStep = z.object({ step: z.enum(SAID_STEPS), note: Text(2000).optional() }).strict();
const Money = z.string().regex(/^\d{1,9}(\.\d{1,2})?$/, "an amount like 120.50");
export const CloseCase = z.discriminatedUnion("outcome", [
  z.object({ outcome: z.enum(["all_back", "part_back", "not_back"]), cause: z.enum(CAUSES), cost: Money, changed: Text(2000) }).strict(),
  // Nothing was wrong after all: no cause and no cost, and what was found out is still said.
  z.object({ outcome: z.literal("not_wrong"), changed: Text(2000) }).strict(),
]);
export const RepeatAnswer = z.object({ cause: z.enum(CAUSES), answer: Text(2000) }).strict();
const Nothing = z.object({}).strict();

/** The request bodies the OpenAPI document shows (cloud/src/app.ts BODIES). */
export const CASE_BODIES: Record<string, z.ZodType> = {
  "POST /v1/cases": OpenCase, "POST /v1/cases/{id}/steps": CaseStep, "POST /v1/cases/{id}/close": CloseCase, "POST /v1/cases/{id}/stop-supplier": Nothing, "POST /v1/cases/repeats": RepeatAnswer,
};

export class CaseRefused extends Error { constructor(readonly status: 404 | 409, readonly code: string, message: string) { super(message); } }

interface CaseRow {
  id: string; proposal_id: string; invoice_id: string | null; payee: string; amount: string; currency: string; kind: WrongKind; note: string | null; status: "open" | "closed";
  opened_at: string; opened_by: string; payment_json: string; evidence_sha256: string; closed_at: string | null; closed_by: string | null; outcome: string | null; cause: Cause | null; cost_cents: number | null; changed: string | null;
}
interface StepRow { id: string; case_id: string; at: string; by_user: string; step: string; note: string | null }

/** The signed-in person behind a write to a case: an owner, whoever may sign, or an AP clerk; no key, no agent, no model. */
export function casePerson(c: Caller): string {
  if (c.kind !== "session" || !c.user) throw new AuthError(403, "only a signed-in person opens or changes a case; a key, an agent or a model cannot");
  if (c.via) throw new AuthError(403, "a Google, Microsoft, GitHub or Apple sign-in reads only: sign in with your passkey to work on a case");
  if (c.role !== "owner" && !hasScope(c.scopes, "approve") && !hasScope(c.scopes, "ap")) throw new AuthError(403, "an owner, whoever may sign payments, or an AP clerk works on a case");
  return c.user;
}
/**
 * Who stops one supplier: any signed-in person who may see the company's payments, a viewer or an accountant too. It only
 * adds a stop, every owner is told, and lifting it stays an owner's, with a fresh passkey check. No key, agent or model.
 */
function stopper(c: Caller): string {
  if (c.kind !== "session" || !c.user) throw new AuthError(403, "only a signed-in person stops a supplier; a key, an agent or a model cannot");
  if (c.via) throw new AuthError(403, "a Google, Microsoft, GitHub or Apple sign-in reads only: sign in with your passkey to stop a supplier");
  if (c.role !== "owner" && !hasScope(c.scopes, "read")) throw new AuthError(403, "only a person who may see payments stops a supplier");
  return c.user;
}

const cents = (v: string): number => { const [w, f = ""] = v.split("."); return Number(w) * 100 + Number(f.padEnd(2, "0")); };
const money = (n: number): string => `${Math.floor(n / 100)}.${String(n % 100).padStart(2, "0")}`;
/** A person's or a supplier's text as it is kept: line breaks stay, other control characters do not. */
const kept = (s: string): string => s.replace(/\r\n?/g, "\n").replace(/[^\P{C}\n]/gu, " ").trim();
const last = <T>(xs: readonly T[]): T | undefined => xs[xs.length - 1];

/** The payment as its record says it (src/decision/record.ts): the last transfer, and the first day the rail had it. */
export function wrongPayment(f: DecisionFile): WrongPayment {
  const t = last(f.rail.transfers), terms = f.terms.terms as { iban_last4?: unknown; creditor?: { iban_last4?: unknown } | null };
  const rows = t ? f.decision.bank.filter((b) => b.transfer === t.transfer_id || b.transfer === t.request_id) : [];
  const first = !!rows[0] && f.audit.rows.some((r) => r.seq === rows[0]!.row && (r.event === "transfer.created" || r.event === "bank_file.filed"));
  const named = terms.iban_last4 ?? terms.creditor?.iban_last4, l4 = typeof named === "string" ? named : /([A-Z0-9]{4})\b/i.exec(f.payment.account)?.[1] ?? null;
  return {
    proposal_id: f.payment.proposal_id, kind: f.payment.kind, payee: oneLine(f.payment.payee, 200), amount: f.payment.amount, currency: f.payment.currency, reference: f.payment.reference,
    account_last4: l4, method: t?.method ?? null, status: t?.status ?? null, transfer_id: t?.transfer_id ?? null,
    // The day it went out is known only when the first row is the one that made it. Else it is not said, and a
    // last day is counted from the day it was decided, which is never later; else nothing, and no last day is said (a transfer's `updated_at` is its last word, not its first).
    sent_on: t && first ? rows[0]!.at.slice(0, 10) : null,
    count_from: !t ? null : (first ? rows[0]!.at : f.decision.decided.at)?.slice(0, 10) ?? null,
  };
}

const evidenceName = (r: Pick<CaseRow, "id" | "proposal_id">): string => `purser-evidence-${r.proposal_id.replace(/[^\w-]+/g, "_").slice(0, 60)}-${r.id.slice(-8)}.json`;
const say = (r: CaseRow) => ({
  id: r.id, proposal_id: r.proposal_id, invoice_id: r.invoice_id, payee: r.payee, amount: r.amount, currency: r.currency, kind: r.kind, note: r.note, status: r.status, opened_at: r.opened_at,
  evidence_sha256: r.evidence_sha256, closed_at: r.closed_at, outcome: r.outcome, cause: r.cause, cost: r.cost_cents === null ? null : money(r.cost_cents), changed: r.changed,
});

/** People by name, read now: an erased person is said as such, never by the old name. */
async function namesOf(db: TenantDb, ids: Iterable<string | null>): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const id of new Set(ids)) if (id) {
    const p = await db.one<{ display_name: string; erased_at: string | null }>("users", { id });
    out.set(id, !p ? "a person no longer here" : p.erased_at ? "an erased person" : oneLine(p.display_name, 120));
  }
  return out;
}

const ANSWERED = "repeat_answered";
export interface Repeat { cause: Cause; times: number; last_at: string; cases: string[] }

/** The causes that came back: two or more closed cases with one cause, the newest closed after an owner's last answer. */
export async function repeatsOf(db: TenantDb): Promise<Repeat[]> {
  const closed = await db.select<CaseRow>("wrong_cases", { status: "closed" }, { order: ["closed_at"], desc: true, limit: READ_MAX });
  const cause = new Map(closed.map((r) => [r.id, r.cause]));
  const answers = await db.select<StepRow>("wrong_case_steps", { step: ANSWERED }, { order: ["at"], desc: true, limit: READ_MAX });
  return CAUSES.flatMap((k) => {
    const mine = closed.filter((r) => r.cause === k), answered = answers.find((a) => cause.get(a.case_id) === k);
    if (mine.length < 2 || (answered && mine[0]!.closed_at! <= answered.at)) return [];
    return [{ cause: k, times: mine.length, last_at: mine[0]!.closed_at!, cases: mine.slice(0, 10).map((r) => r.id) }];
  });
}

export interface CaseMonth { opened: number; closed: number; open_now: number; cost: Record<string, string>; causes: Partial<Record<Cause, number>> }
/** One month's cases for the monthly report (./monthlyDigest.ts): opened, closed, the cost of the closed ones per currency, their causes. */
export async function casesOfMonth(db: TenantDb, from: string, to: string): Promise<CaseMonth> {
  const closed = (await db.select<CaseRow>("wrong_cases", { closed_at: { op: ">=", v: from } }, { limit: READ_MAX })).filter((r) => r.closed_at! < to);
  const opened = (await db.select<CaseRow>("wrong_cases", { opened_at: { op: ">=", v: from } }, { limit: READ_MAX })).filter((r) => r.opened_at < to).length;
  const cost = new Map<string, number>(), causes: Partial<Record<Cause, number>> = {};
  for (const r of closed) { if (r.cost_cents !== null) cost.set(r.currency, (cost.get(r.currency) ?? 0) + r.cost_cents); if (r.cause) causes[r.cause] = (causes[r.cause] ?? 0) + 1; }
  return { opened, closed: closed.length, open_now: await db.count("wrong_cases", { status: "open" }), cost: Object.fromEntries([...cost].map(([c, n]) => [c, money(n)])), causes };
}

// ---- The routes -------------------------------------------------------------------------------------------------------

export interface CaseCtx { url: URL; db: TenantDb | null; now: Date; params: string[]; caller: Caller | null; env: Omit<GuardCloudEnv, "engine"> & { sql: Sql; engine?: ((tenantId: string) => EngineApi | undefined) | undefined } }
export interface CaseKit<C extends CaseCtx> { json(status: number, body: unknown): Response; body<T>(c: C, schema: z.ZodType<T>, maxBytes?: number): Promise<T>; tellOwners(c: C, kind: string, detail: Record<string, string | null>): Promise<void> }
export interface CaseRoute<C extends CaseCtx> { method: "GET" | "POST"; path: string; summary: string; need: "read"; run: (c: C) => Promise<Response> }

const file = (body: string, type: string, name: string): Response =>
  new Response(body, { status: 200, headers: { "content-type": type, "content-disposition": `attachment; filename="${name}"`, "cache-control": "no-store", "x-content-type-options": "nosniff" } });

export function caseRoutes<C extends CaseCtx>(kit: CaseKit<C>): CaseRoute<C>[] {
  const on = (run: (c: C) => Promise<Response>) => async (c: C): Promise<Response> => {
    try { return await run(c); } catch (e) { if (e instanceof CaseRefused) return kit.json(e.status, { error: e.message, code: e.code }); throw e; }
  };
  const engineOf = (c: C): EngineApi => {
    const e = c.env.engine?.(c.caller!.tenantId);
    if (!e) throw new CaseRefused(409, "no_engine", "this company's payments are not made here, so there is no payment to open a case on");
    return e;
  };
  const caseOf = async (c: C): Promise<CaseRow> => {
    const r = await c.db!.one<CaseRow>("wrong_cases", { id: c.params[0]! });
    if (!r) throw new CaseRefused(404, "not_found", "no such case");
    return r;
  };
  const openOf = async (c: C): Promise<CaseRow> => {
    const r = await caseOf(c);
    if (r.status !== "open") throw new CaseRefused(409, "closed", "this case is closed; its record is not changed any more");
    return r;
  };
  /** A step is added only while its case is open, in the same statement: a close that comes first wins, and nothing is
   *  added after it but an owner's answer to why its cause came back (POST /v1/cases/repeats), which names its last case. */
  const stepRow = (c: C, caseId: string, step: string, note: string | null, id = `ws_${crypto.randomUUID()}`) => c.db!.insertWhile("wrong_case_steps", { id, case_id: caseId, at: c.now.toISOString(), by_user: c.caller!.user!, step, note }, "wrong_cases", { id: caseId, status: "open" });
  const evidenceOf = async (c: C, r: CaseRow): Promise<string> => {
    ownAccountGate(c.caller!, (JSON.parse(r.payment_json) as WrongPayment).kind);
    const e = await c.db!.one<{ evidence_json: string }>("wrong_case_evidence", { case_id: r.id });
    if (!e) throw new CaseRefused(404, "no_evidence", "the evidence was too large to keep with the case: download the payment's record from its own page");
    return e.evidence_json;
  };
  /** The payment as it stands now; as it stood when the case was opened when the engine does not answer. */
  const paymentNow = async (c: C, r: CaseRow): Promise<WrongPayment> => {
    try { const f = await c.env.engine?.(c.caller!.tenantId)?.decision(r.proposal_id); if (f) return wrongPayment(f); } catch { /* the frozen one below */ }
    return JSON.parse(r.payment_json) as WrongPayment;
  };
  const drafts = (r: CaseRow, p: WrongPayment, a: BankAdvice): Record<"en" | "nl", { bank: Draft; supplier: Draft }> => {
    const ev = { name: evidenceName(r), sha256: r.evidence_sha256 };
    return { en: { bank: bankDraft(r.kind, p, a, "en", ev), supplier: supplierDraft(r.kind, p, "en") }, nl: { bank: bankDraft(r.kind, p, a, "nl", ev), supplier: supplierDraft(r.kind, p, "nl") } };
  };

  return [
    { method: "GET", path: "/v1/cases", need: "read", summary: "The company's register of payments that were wrong (at most 200 listed, `more` beyond), newest first: the payment, what was wrong, the outcome, the cause, the cost and what was changed; `repeats`: the causes that came back and wait for an owner's answer. ?payment=<proposal or invoice id>: that payment's cases only. Test money only.", run: on(async (c) => {
      const want = c.url.searchParams.get("payment");
      if (want !== null && !/^[A-Za-z0-9_.:-]{1,80}$/.test(want)) throw new BadRequest("payment is a proposal's or an invoice's id");
      const rows = want === null ? await c.db!.select<CaseRow>("wrong_cases", {}, { order: ["opened_at"], desc: true, limit: LIST_MAX + 1 })
        : [...await c.db!.select<CaseRow>("wrong_cases", { proposal_id: want }, { limit: LIST_MAX }), ...await c.db!.select<CaseRow>("wrong_cases", { invoice_id: want }, { limit: LIST_MAX })].sort((a, b) => b.opened_at.localeCompare(a.opened_at));
      return kit.json(200, { items: rows.slice(0, LIST_MAX).map(say), more: rows.length > LIST_MAX, open: await c.db!.count("wrong_cases", { status: "open" }), repeats: await repeatsOf(c.db!) });
    }) },
    { method: "POST", path: "/v1/cases", need: "read", summary: "Something went wrong with a payment: open a case, as a signed-in owner, approver or AP clerk (a key is refused, 403): { payment: its proposal's or invoice's id, kind: amount, account, twice, not_owed or fraud, note? }. The payment's record is kept with the case as it stands now, with its SHA-256, and every owner is told. One open case per payment (409 already_open). It stops, approves, pays and sends nothing by itself. Test money only.", run: on(async (c) => {
      const user = casePerson(c.caller!), b = await kit.body(c, OpenCase, 10_000);
      const f = await engineOf(c).decision(b.payment);
      if (!f) throw new CaseRefused(404, "no_payment", "no such payment in this company");
      const p = wrongPayment(f), text = `${JSON.stringify(f, null, 1)}\n`, at = c.now.toISOString(), id = `wc_${crypto.randomUUID()}`;
      const row: CaseRow = {
        id, proposal_id: p.proposal_id, invoice_id: f.decision.read[0]?.invoice_id ?? null, payee: p.payee, amount: p.amount, currency: p.currency, kind: b.kind, note: b.note ? kept(b.note) : null, status: "open",
        opened_at: at, opened_by: user, payment_json: JSON.stringify(p), evidence_sha256: await sha256Hex(text), closed_at: null, closed_by: null, outcome: null, cause: null, cost_cents: null, changed: null,
      };
      try {
        await c.db!.apply([c.db!.callerGuard(c.caller!, at), c.db!.insert("wrong_cases", { ...row }), stepRow(c, id, "opened", null),
          ...(new TextEncoder().encode(text).length <= EVIDENCE_MAX ? [c.db!.insert("wrong_case_evidence", { case_id: id, evidence_json: text })] : [])]);
      } catch (e) {
        if (!(e instanceof WriteConflict)) throw e;
        const had = await c.db!.one<CaseRow>("wrong_cases", { proposal_id: p.proposal_id, status: "open" });
        if (!had) throw e;
        return kit.json(409, { error: "a case is open for this payment already", code: "already_open", id: had.id });
      }
      await kit.tellOwners(c, "case.opened", { case: id, person: user, proposal: p.proposal_id, kind: b.kind });
      return kit.json(201, { case: say(row) });
    }) },
    { method: "GET", path: "/v1/cases/{id}", need: "read", summary: "One case: what was reported, its steps with who and when, what the bank's own rules allow now and until when (`bank`, with its sources and the day they were read; never a promise that the money comes back), two mails as drafts in English and Dutch (nothing is sent), and whether this supplier or all payments are stopped now, as the engine says it. Test money only.", run: on(async (c) => {
      const r = await caseOf(c), steps = await c.db!.select<StepRow>("wrong_case_steps", { case_id: r.id }, { order: ["at"], limit: STEPS_MAX + 20 });
      const names = await namesOf(c.db!, [r.opened_by, r.closed_by, ...steps.map((s) => s.by_user)]);
      const p = await paymentNow(c, r), bank = bankAdvice(r.kind, p), key = payeeKey(r.payee);
      let stopped: { supplier: boolean | null; all: boolean | null } = { supplier: null, all: null };
      try { const e = c.env.engine?.(c.caller!.tenantId); if (e) stopped = { supplier: key ? (await e.guardFrozen()).includes(key) : false, all: !!(await e.status()).person_stop }; } catch { /* not known: null */ }
      return kit.json(200, {
        case: { ...say(r), opened_by: names.get(r.opened_by), closed_by: r.closed_by ? names.get(r.closed_by) : null }, payment: p, bank, drafts: drafts(r, p, bank), evidence: evidenceName(r), stopped, can_stop_supplier: !!key,
        steps: steps.map((s) => ({ at: s.at, by: names.get(s.by_user), step: s.step, note: s.note })),
      });
    }) },
    { method: "GET", path: "/v1/cases/{id}/evidence", need: "read", summary: "The evidence of one case: the payment's record (GET /v1/engine/proposals/{id}/decision) as it stood when the case was opened, byte for byte, so its SHA-256 is the case's evidence_sha256; checked offline with npm run dossier -- --verify. A payment from the company's own bank: only someone who may approve, or an admin, signed in, not a key.", run: on(async (c) => {
      const r = await caseOf(c);
      return file(await evidenceOf(c, r), "application/json; charset=utf-8", evidenceName(r));
    }) },
    { method: "GET", path: "/v1/cases/{id}/mail", need: "read", summary: "One of the case's two drafts as an .eml file that a mail program opens as an unsent message: ?to=bank (with the evidence attached) or supplier (without: it holds the company's own records), &lang=en or nl. It names no recipient, and Purser sends nothing.", run: on(async (c) => {
      const r = await caseOf(c), to = c.url.searchParams.get("to"), lang = c.url.searchParams.get("lang") ?? "en";
      if ((to !== "bank" && to !== "supplier") || (lang !== "en" && lang !== "nl")) throw new BadRequest("to is bank or supplier; lang is en or nl");
      const p = await paymentNow(c, r), d = drafts(r, p, bankAdvice(r.kind, p))[lang][to];
      return file(draftEml(d, to === "bank" ? { name: evidenceName(r), content: await evidenceOf(c, r) } : null), "message/rfc822", `purser-${to}-${r.id.slice(-8)}.eml`);
    }) },
    { method: "POST", path: "/v1/cases/{id}/stop-supplier", need: "read", summary: "Stop every payment to this case's supplier, as any signed-in person who may see payments (a key is refused, 403): also one approved already and waiting. It only tightens: an owner lifts it under Security, with a fresh passkey check. Every owner is told. A supplier whose name has no Latin letter or digit cannot be stopped alone (409 no_key): stop all payments instead.", run: on(async (c) => {
      const user = stopper(c.caller!), r = await openOf(c), key = payeeKey(r.payee);
      await kit.body(c, Nothing, 100);
      if (!key) throw new CaseRefused(409, "no_key", "this supplier's name has no Latin letter or digit, so it cannot be stopped alone: stop all payments instead");
      engineOf(c);
      const done = await freezeByPerson(c.env, { tenant: c.caller!.tenantId, payee: key, case_id: r.id, by: user, why: "a person reported a wrong payment to this supplier and stopped it" }, c.now);
      // The owners first: a stop that stands is told, also when the step after it cannot be written.
      if (done === "stopped") await kit.tellOwners(c, "case.supplier_stopped", { case: r.id, person: user, supplier: key });
      await c.db!.apply([c.db!.callerGuard(c.caller!, c.now.toISOString()), stepRow(c, r.id, "supplier_stopped", null)]);
      return kit.json(200, { stopped: true, already: done === "already" });
    }) },
    { method: "POST", path: "/v1/cases/{id}/steps", need: "read", summary: "What a person did on an open case, in their own words (a key is refused, 403): { step: bank_asked, bank_answered, supplier_asked, supplier_answered, money_back or note, note? }. Added to the case and never changed; at most 200. It moves no money and sends nothing.", run: on(async (c) => {
      casePerson(c.caller!);
      const b = await kit.body(c, CaseStep, 10_000), r = await openOf(c);
      if (b.step === "note" && !b.note) throw new BadRequest("a note needs its text");
      if ((await c.db!.count("wrong_case_steps", { case_id: r.id })) >= STEPS_MAX) throw new CaseRefused(409, "steps_full", `the case has ${STEPS_MAX} steps already`);
      await c.db!.apply([c.db!.callerGuard(c.caller!, c.now.toISOString())]);
      if (!(await c.db!.change(stepRow(c, r.id, b.step, b.note ? kept(b.note) : null)))) throw new CaseRefused(409, "closed", "this case was closed a moment ago");
      return kit.json(201, { ok: true });
    }) },
    { method: "POST", path: "/v1/cases/{id}/close", need: "read", summary: "Close a case, once and for good, as a signed-in person (a key is refused, 403): { outcome: all_back, part_back or not_back, cause: reading, check, limit, person, supplier or bank, cost: what it cost in the payment's currency (\"120.50\"), changed: what was changed so that it does not happen again }, or { outcome: not_wrong, changed }. Every owner is told. It lifts no stop.", run: on(async (c) => {
      const user = casePerson(c.caller!), b = await kit.body(c, CloseCase, 10_000), r = await openOf(c), at = c.now.toISOString();
      const real = b.outcome !== "not_wrong" ? b : null;
      const step = `ws_${crypto.randomUUID()}`;
      // One transaction, and one close wins: the closing step is added, and the case changed, only while it is still open.
      await c.db!.apply([c.db!.callerGuard(c.caller!, at), stepRow(c, r.id, "closed", null, step),
        c.db!.update("wrong_cases", { id: r.id, status: "open" }, { status: "closed", closed_at: at, closed_by: user, outcome: b.outcome, cause: real?.cause ?? null, cost_cents: real ? cents(real.cost) : null, changed: kept(b.changed) })]);
      if (!(await c.db!.one("wrong_case_steps", { id: step }))) throw new CaseRefused(409, "closed", "this case was closed a moment ago");
      await kit.tellOwners(c, "case.closed", { case: r.id, person: user, outcome: b.outcome, cause: real?.cause ?? null });
      return kit.json(200, { case: say((await c.db!.one<CaseRow>("wrong_cases", { id: r.id }))!) });
    }) },
    { method: "POST", path: "/v1/cases/repeats", need: "read", summary: "An owner answers why the same cause came back (signed in; anyone else and a key are refused, 403): { cause, answer }. The question stands until then, and comes back when a later case closes with that cause; 409 nothing_asked when it is not open.", run: on(async (c) => {
      casePerson(c.caller!);
      if (c.caller!.role !== "owner") throw new AuthError(403, "this question is for an owner of the company");
      const b = await kit.body(c, RepeatAnswer, 10_000), q = (await repeatsOf(c.db!)).find((x) => x.cause === b.cause);
      if (!q) throw new CaseRefused(409, "nothing_asked", "no question is open about this cause");
      await c.db!.apply([c.db!.callerGuard(c.caller!, c.now.toISOString()), c.db!.insert("wrong_case_steps", { id: `ws_${crypto.randomUUID()}`, case_id: q.cases[0]!, at: c.now.toISOString(), by_user: c.caller!.user!, step: ANSWERED, note: kept(b.answer) })]);
      return kit.json(201, { repeats: await repeatsOf(c.db!) });
    }) },
  ];
}
