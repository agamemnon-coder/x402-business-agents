// Whether two invoices of one supplier may be one bill (31 Dec 2026, docs/supplier-questions.md). A person asked a supplier for a
// corrected invoice; it can come before or after the old one was let go, under another number, amount or spelling of the name, and no
// check calls it a copy then. So wherever one of the two can still be paid while the other can be, or was, this says so in one sentence:
// in the lists and on the invoice's own page (./app.ts), on the payment day, where it gets no tick (./payday.ts), and among the warnings of
// a payment that waits for its signature (./engine/routes.ts), which is where the CFO signs. It only tells: it holds, releases and pays
// nothing. All of it comes from the company's own copy of the record and the rows of supplier_questions; every query names the company.
import { cameAfter, goesOn, sameWords, type AskView, type Same } from "../../src/ap/supplierQuestion.js";
import { maybePaid, ofMany, type Signable } from "./billState.js";
import type { TenantDb } from "./tenant.js";

export interface QuestionRow { invoice_id: string; n: 1 | 2; codes: string; lang: "nl" | "en"; asked_by: string; asked_at: string; ask_again_on: string; closed_at: string | null; closed_by: string | null; closed_why: "released" | "not_paid" | "paid" | "by_person" | null; answer_invoice_id: string | null; not_same: string | null }
/** The invoices a person said are not the corrected one of this one; a value that cannot be read says nothing, so they are asked again. */
export const notSame = (rows: readonly Pick<QuestionRow, "not_same">[]): Set<string> => new Set(rows.flatMap((r) => { try { const v = JSON.parse(r.not_same ?? "[]") as unknown; return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []; } catch { return []; } }));

/** Rows that are read for one company at most, and how long after it was asked for a corrected one is still looked for. */
export const ROWS_MAX = 5000, ASKED_DAYS = 180;

interface CopyRow { id: string; vendor: string; invoice_no: string; due_date: string; currency: string; total: string; status: string; received_at: string; doc_sha256: string | null; body_json: string }
interface CopyFinding { code: string; level: string; detail?: string; of?: string; twin_of?: string; replaced_by?: string; other_supplier?: true }
const text = (x: unknown): string => (typeof x === "string" ? x : "");
/** An invoice of the company's own copy of the record, as the rules read the engine's view of it (../../src/engine/host.ts): the lists, Home and every last line are read from that copy, so whose turn it is comes from the very same rows, and no engine is asked for it. */
export function copyView(r: CopyRow): AskView {
  let b: Record<string, unknown> = {}; try { b = JSON.parse(r.body_json) as Record<string, unknown> ?? {}; } catch { /* nothing is known of its checks: below */ }
  const found = Array.isArray(b["findings"]) ? (b["findings"] as CopyFinding[]).filter((f) => !!f && typeof f.code === "string") : [{ code: "unreadable", level: "review" } as CopyFinding];
  const findings = found.map((f) => ({ level: text(f.level), code: f.code, message: text(f.detail), ...(f.twin_of ? { twin_of: f.twin_of } : {}), ...(f.replaced_by ? { replaced_by: f.replaced_by } : {}), ...(f.of ? { earlier: { id: f.of } } : {}) }));
  const reading = b["reading"] && typeof b["reading"] === "object" ? b["reading"] as Record<string, unknown> : {}, account = text(reading["account_token"]) || text(reading["account_sha256"]);
  // doc_sha256: what a correction by the supplier's own agent is known by (./a2aCorrections.ts). The account is its token or mark, never its number.
  return { ...{ doc_sha256: r.doc_sha256 }, id: r.id, status: r.status, vendor: r.vendor, invoice_no: r.invoice_no, currency: r.currency, total: r.total, due_date: r.due_date, received_at: r.received_at, read_by: text(b["read_by"]), findings,
    hold: { reasons: found.filter((f) => f.level !== "warn" && f.level !== "info").map((f) => ({ code: f.code, detail: text(f.detail), of: f.of ?? f.twin_of ?? null })), next: null },
    reading: { subtotal: text(reading["subtotal"]), tax: text(reading["tax"]) }, ...(account ? { account } : {}),
    ...(b["doc_kind"] === "credit_note" || b["credit_note"] ? { credit_note: true } : {}), ...(found.some((f) => f.other_supplier) ? { same_invoice: { others: [] } } : {}) };
}
export const copiesOf = async (db: TenantDb, ids: readonly string[]): Promise<AskView[]> => (await ofMany([...new Set(ids)], (id) => db.select<CopyRow>("invoices", { id }))).map(copyView);
export const copiesSince = async (db: TenantDb, since: string): Promise<AskView[]> => (await db.select<CopyRow>("invoices", { received_at: { op: ">=", v: since } })).map(copyView);

/**
 * Whether two invoices are of one supplier: the same name as people write it (src/policy/fraudCore.ts sameName: another spelling, case or
 * legal form), or the same account under any name, as the Checker knows a supplier (src/ap/checkerCore.ts sameSupplierAs). The names'
 * rules are loaded on the first question of a company, not at the Worker's start.
 */
export async function sameSupplier(): Promise<Same> {
  const { sameName } = await import("../../src/policy/fraudCore.js"), known = new Map<string, boolean>();
  const names = (a: string, b: string): boolean => {
    if (!a.trim() || !b.trim()) return false;
    const k = `${a}\n${b}`; let is = known.get(k); if (is === undefined) known.set(k, is = sameWords(a, b) || sameName(a, b)); return is;
  };
  return (a, b) => names(a.vendor, b.vendor) || !!a.account && a.account === b.account;
}
/** The engine's own views with the account each asks to be paid to, from the company's copy: the engine's list names none. */
export async function withAccounts(db: TenantDb, views: readonly AskView[]): Promise<AskView[]> {
  const from = views.reduce<string | null>((m, v) => (v.received_at && (m === null || v.received_at < m) ? v.received_at : m), null); if (from === null) return [...views];
  const at = new Map((await copiesSince(db, from)).map((v) => [v.id, v.account]));
  return views.map((v) => { const account = at.get(v.id); return account ? { ...v, account } : v; });
}

/** here: in the very batch that waits. */
type State = "here" | "ready" | "waiting_cfo" | "bank_file" | "paid" | "paid_elsewhere" | "maybe";
/** `id`: the other one. `asked`: the one of the two of which a corrected one was asked for: its question is where a person says that they are two bills. `other_bill`: a person said that they are two bills, so nothing is asked any more; who signs still reads it. */
export interface Double { id: string; asked: string; state: State; other_bill: boolean; says: { en: string; nl: string } }
const IS: Record<"en" | "nl", Record<State, string>> = {
  en: { here: "is in this batch too", ready: "is ready to pay", waiting_cfo: "waits for a signature or is on its way", bank_file: "is in a file for your bank", paid: "is paid", paid_elsewhere: "was paid another way", maybe: "may have been paid already" },
  nl: { here: "zit ook in deze batch", ready: "staat klaar om te betalen", waiting_cfo: "wacht op een handtekening of is onderweg", bank_file: "zit in een bestand voor je bank", paid: "is betaald", paid_elsewhere: "is op een andere manier betaald", maybe: "kan al betaald zijn" },
};
/** The one sentence. `later`: said of the later invoice, about the earlier one of which a corrected one was asked for; else the other way round. */
function saying(other: string, state: State, later: boolean, otherBill: boolean): { en: string; nl: string } {
  const id = /^[A-Za-z0-9_.:-]{1,64}$/.test(other) ? other : "?", open = state === "here" ? { en: "Then take one of the two out.", nl: "Haal er dan één uit." } : state === "ready" || state === "waiting_cfo" ? { en: "Then pay only one of the two.", nl: "Betaal dan maar één van de twee." } : null;
  if (later) return {
    en: `You asked for a corrected ${id}, which ${IS.en[state]}. ${otherBill ? "Somebody said that this is another bill." : `Is this it? ${open?.en ?? "Then do not pay it again."}`}`,
    nl: `Je vroeg om een verbeterde ${id}, en die ${IS.nl[state]}. ${otherBill ? "Iemand zei dat dit een andere factuur is." : `Is dit hem? ${open?.nl ?? "Betaal hem dan niet nog eens."}`}` };
  return {
    en: `You asked for a corrected version of this invoice. ${id} came in after it and ${IS.en[state]}. ${otherBill ? "Somebody said that it is another bill." : `Is that the corrected one? ${open?.en ?? "Then do not pay this one."}`}`,
    nl: `Je vroeg om een verbeterde versie van deze factuur. Daarna kwam ${id} binnen, en die ${IS.nl[state]}. ${otherBill ? "Iemand zei dat het een andere factuur is." : `Is dat de verbeterde? ${open?.nl ?? "Betaal deze dan niet."}`}` };
}

/** Which invoices to look at: these, or all that are ready to pay. `engine`: before a signature they are read as the engine has them now, as the company's copy may be a moment behind. `batch`: they are the lines of one batch. */
interface Look { ids?: readonly string[]; engine?: Read; batch?: boolean }
type Read = (o: { ids?: readonly string[]; since?: string }) => Promise<readonly AskView[]>;
const NOT_SIGNED: ReadonlySet<string> = new Set(["ready", "waiting_cfo"]);
/**
 * Of these invoices, those that wait for a person or a signature and may be the same bill as another one that can be paid or was, by the
 * question to their supplier: open or closed, whoever closed it. Said of the later one and of the earlier one alike, as either can be the
 * last to be signed.
 */
export async function doublesOf(db: TenantDb, now: Date, o: Look = {}): Promise<Map<string, Double>> {
  const out = new Map<string, Double>(); if (o.ids?.length === 0) return out;
  const { rows } = await db.upTo<QuestionRow>("supplier_questions", { asked_at: { op: ">=", v: new Date(now.getTime() - ASKED_DAYS * 86_400_000).toISOString() } }, { order: ["invoice_id", "n"], max: ROWS_MAX });
  if (!rows.length) return out;
  const of = new Map<string, QuestionRow[]>(); for (const r of rows) of.set(r.invoice_id, [...(of.get(r.invoice_id) ?? []), r]);
  const pays = (v: AskView): boolean => goesOn(v) && !v.credit_note, byId = async (ids: readonly string[]): Promise<AskView[]> => (o.engine ? withAccounts(db, await o.engine({ ids })) : copiesOf(db, ids));
  const asked = (await byId([...of.keys()])).filter(pays); if (!asked.length) return out;
  const mine = (o.ids ? await byId(o.ids) : (await db.select<CopyRow>("invoices", { status: "ready" })).map(copyView)).filter((v) => NOT_SIGNED.has(v.status) && !v.credit_note); if (!mine.length) return out;
  const came = (v: AskView, x: AskView): boolean => cameAfter(v, x.id, x.received_at ?? ""), at = (v: AskView): number => Date.parse(v.received_at ?? "") || 0, newest = (a: AskView, b: AskView): number => at(b) - at(a) || b.id.localeCompare(a.id), same = await sameSupplier();
  const early = mine.filter((v) => of.has(v.id)), since = early.reduce<string | null>((m, v) => (v.received_at && (m === null || v.received_at < m) ? v.received_at : m), null);
  const later = since === null ? [] : (o.engine ? await withAccounts(db, await o.engine({ since })) : await copiesSince(db, since)).filter(pays), chosen: { id: string; other: AskView; later: boolean; no: boolean }[] = [];
  for (const v of mine) {
    // Not answered yet goes first; then the later one's side, as "is this it?" is asked of that one.
    const sides = [...asked.filter((x) => came(v, x) && same(x, v)).sort(newest).map((other) => ({ id: v.id, other, later: true, no: notSame(of.get(other.id)!).has(v.id) })),
      ...(of.has(v.id) ? later.filter((x) => came(x, v) && same(v, x)).sort(newest).map((other) => ({ id: v.id, other, later: false, no: notSame(of.get(v.id)!).has(other.id) })) : [])];
    const one = sides.find((s) => !s.no) ?? sides[0]; if (one) chosen.push(one);
  }
  const others = [...new Map(chosen.map((s) => [s.other.id, s.other])).values()].filter((v) => v.status === "ready"), unsure = others.length ? await maybePaid(db, await billsOf(db, others)) : new Set<string>();
  for (const s of chosen) { const state = (unsure.has(s.other.id) ? "maybe" : o.batch && o.ids?.includes(s.other.id) ? "here" : s.other.status) as State; out.set(s.id, { id: s.other.id, asked: s.later ? s.other.id : s.id, state, other_bill: s.no, says: saying(s.other.id, state, s.later, s.no) }); }
  return out;
}
/** The request each of these was last filed under, by the copy: what maybePaid asks for. */
const billsOf = async (db: TenantDb, views: readonly AskView[]): Promise<{ id: string; status: string; proposal_id: string | null }[]> =>
  (await ofMany(views.map((v) => v.id), (id) => db.select<CopyRow>("invoices", { id }))).map((r) => { let p: unknown; try { p = (JSON.parse(r.body_json) as { proposal_id?: unknown }).proposal_id; } catch { /* unread: no request is known */ } return { id: r.id, status: r.status, proposal_id: typeof p === "string" ? p : null }; });

/** Invoices as the API lists them, each with `double` where that is so. A list never fails for it, as for the questions themselves (./questions.ts withAsked). */
export async function withDoubles<T>(db: TenantDb, items: readonly T[], now: Date): Promise<(T & { double?: Double })[]> {
  const of = (i: T) => i as { id: string; status?: unknown }, ids = items.filter((i) => NOT_SIGNED.has(String(of(i).status))).map((i) => of(i).id), at = await doublesOf(db, now, { ids }).catch(() => new Map<string, Double>());
  return items.map((i): T & { double?: Double } => { const d = at.get(of(i).id); return d ? { ...i, double: d } : i as T & { double?: Double }; });
}

interface Told extends Signable { warnings: string[]; other_language?: { lang: "en" | "nl"; warnings: string[] } }
/**
 * A payment that waits for its signature, with that sentence among its warnings, in both languages: every page that lets somebody sign
 * draws those above the button, and a batch's at the line it is about. Never left out because something could not be read: then this fails.
 */
export async function withDouble<T extends Signable>(db: TenantDb, p: T, at: ReadonlyMap<string, string>, now: Date, engine: Read): Promise<T> {
  const found = await doublesOf(db, now, { ids: [...at.values()], engine, batch: at.size > 1 }); if (!found.size) return p;
  const said = (pid: string): Double | undefined => { const id = at.get(pid); return id ? found.get(id) : undefined; }, t = p as unknown as Told;
  // The page's own language is the company's; `other_language` holds the other one, and is left out only where both say the same.
  const other = t.other_language ?? { ...(p as object), lang: "nl" as const, warnings: t.warnings }, mine = other.lang === "nl" ? "en" : "nl";
  const add = <X extends { warnings: string[] }>(x: X, l: "en" | "nl"): X => {
    const card = (x as { batch_card?: { lines: { id: string; invoice_no?: string; warnings: string[] }[] } }).batch_card;
    if (!card) { const d = said(p.id); return d ? { ...x, warnings: [...x.warnings, d.says[l]] } : x; }
    const lines = card.lines.map((n) => { const d = said(n.id); return d ? { ...n, warnings: [...n.warnings, d.says[l]] } : n; });
    // A batch's own list repeats its lines' warnings at its end, with the invoice's number (src/engine/host.ts), and a page counts on that (./batchCard.ts warningsOf).
    const above = x.warnings.slice(0, x.warnings.length - card.lines.reduce((n, y) => n + y.warnings.length, 0));
    return { ...x, batch_card: { ...card, lines }, warnings: [...above, ...lines.flatMap((n) => n.warnings.map((w) => `${n.invoice_no || n.id}: ${w}`))] };
  };
  const { facts, warnings, batch_card } = add(other as { warnings: string[]; facts?: unknown; batch_card?: unknown }, other.lang);
  return { ...add(p as T & { warnings: string[] }, mine), other_language: { lang: other.lang, facts, warnings, ...(batch_card ? { batch_card } : {}) } };
}
