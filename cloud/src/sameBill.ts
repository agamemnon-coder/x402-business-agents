// Whether two invoices of one supplier may be one bill (31 Dec 2026, docs/supplier-questions.md). A person asked a supplier for a
// corrected invoice; it can come before or after the old one was let go, under another number, amount or spelling of the name, and no
// check calls it a copy then. So wherever one of the two can still be paid while the other can be, or was, this says so in one sentence:
// in the lists and on the invoice's own page (./app.ts), on the payment day, where it gets no tick (./payday.ts), and among the warnings of
// a payment that waits for its signature (./engine/routes.ts), which is where the CFO signs. It only tells: it holds, releases and pays
// nothing. All of it comes from the company's own copy of the record and the rows of supplier_questions; every query names the company.
import type { EngineApi } from "./engine/api.js";
import { goesOn, mayCorrect, sameWords, type AskView, type Peer, type Same } from "../../src/ap/supplierQuestion.js";
import { bySeq, ofMany, type Signable } from "./billState.js";
import { logEvent } from "./log.js";
import { namedInstead } from "../../src/lib/replacedBy.js";
import { paidTwice, unsure } from "./stands.js";
import type { TenantDb } from "./tenant.js";

export interface QuestionRow { invoice_id: string; n: 1 | 2; codes: string; lang: "nl" | "en"; asked_by: string; asked_at: string; ask_again_on: string; closed_at: string | null; closed_by: string | null; closed_why: "released" | "not_paid" | "paid" | "by_person" | null; answer_invoice_id: string | null; not_same: string | null; no_other_at: string | null; no_other_by: string | null }
/** The invoices a person said are not the corrected one of this one; a value that cannot be read says nothing, so they are asked again. */
export const notSame = (rows: readonly Pick<QuestionRow, "not_same">[]): Set<string> => new Set(rows.flatMap((r) => { try { const v = JSON.parse(r.not_same ?? "[]") as unknown; return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []; } catch { return []; } }));

/** Rows that are read for one company at most, and how long after a question was closed the corrected one is still looked for. While it is open there is no end. */
export const ROWS_MAX = 5000, ASKED_DAYS = 180;
/** How long after a person named the corrected one, or said that no other one is coming, another that comes in may be a version of it after all, and not simply the next bill. */
export const NAMED_DAYS = 30;
/** Whose name stands beside a question; null for a person who is no longer here. */
export async function namesOf(db: TenantDb, ids: readonly string[]): Promise<(id: string) => string | null> {
  const names = new Map<string, string | null>();
  for (const id of new Set(ids)) { const p = await db.one<{ display_name: string; erased_at: string | null }>("users", { id }); names.set(id, p && !p.erased_at ? p.display_name : null); }
  return (id) => names.get(id) ?? null;
}
/** What is asked of a company's engine: the short row of every invoice, and the whole of a few. */
export type BillEngine = Pick<EngineApi, "invoices" | "peers">;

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
  return { ...{ doc_sha256: r.doc_sha256 }, id: r.id, status: r.status, vendor: r.vendor, invoice_no: r.invoice_no, currency: r.currency, total: r.total, due_date: r.due_date, issue_date: text(b["issue_date"]), received_at: r.received_at, read_by: text(b["read_by"]), findings,
    hold: { reasons: found.filter((f) => f.level !== "warn" && f.level !== "info").map((f) => ({ code: f.code, detail: text(f.detail), of: f.of ?? f.twin_of ?? null })), next: null },
    reading: { subtotal: text(reading["subtotal"]), tax: text(reading["tax"]) }, ...(account ? { account } : {}),
    ...(b["doc_kind"] === "credit_note" || b["credit_note"] ? { credit_note: true } : {}), ...(found.some((f) => f.other_supplier) ? { same_invoice: { others: [] } } : {}) };
}
export const copiesOf = async (db: TenantDb, ids: readonly string[]): Promise<AskView[]> => (await ofMany([...new Set(ids)], (id) => db.select<CopyRow>("invoices", { id }))).map(copyView);

/** The short row of every invoice of the company, from its own copy or as its engine has them now: only these are gone through to find what belongs together. */
const peersOf = async (db: TenantDb, engine?: BillEngine): Promise<Peer[]> => (engine ? engine.peers()
  : (await db.invoicePeers()).map(({ credit, account, issue_date, ...r }) => ({ ...r, ...(account ? { account } : {}), ...(issue_date ? { issue_date } : {}), ...(credit ? { credit_note: true } : {}) })));

/**
 * Whether two invoices are of one supplier: the same account under any name, as the Checker knows a supplier (src/ap/checkerCore.ts
 * sameSupplierAs), or the same name as people write it (src/policy/fraudCore.ts sameName: another spelling, case or legal form). The
 * cheap answers go first, and a name is worked out once for all it is set beside (readyName). The names' rules are loaded on the first
 * question of a company, not at the Worker's start.
 */
async function supplierNames(): Promise<(a: string, b: string) => boolean> {
  const { readyName, sameReady } = await import("../../src/policy/fraudCore.js"), ready = new Map<string, ReturnType<typeof readyName>>(), known = new Map<string, Map<string, boolean>>();
  const of = (n: string) => { let x = ready.get(n); if (!x) ready.set(n, x = readyName(n)); return x; };
  return (a, b) => {
    if (!a.trim() || !b.trim()) return false; if (a === b) return true;
    let beside = known.get(a); if (!beside) known.set(a, beside = new Map()); let is = beside.get(b); if (is === undefined) beside.set(b, is = sameWords(a, b) || sameReady(of(a), of(b))); return is;
  };
}
export async function sameSupplier(): Promise<Same> { const names = await supplierNames(); return (a, b) => !!a.account && a.account === b.account || names(a.vendor, b.vendor); }
/** The invoices of each one's supplier that may be the corrected one of it: every spelling of a name is asked once, and not once for every invoice that carries it. */
export async function correctedOf(first: readonly Peer[], all: readonly Peer[]): Promise<Map<string, Peer[]>> {
  const names = await supplierNames(), group = (key: (p: Peer) => string | undefined) => { const m = new Map<string, Peer[]>(); for (const p of all) { const k = key(p); if (k !== undefined) { const l = m.get(k); if (l) l.push(p); else m.set(k, [p]); } } return m; };
  const named = group((p) => p.vendor), paidTo = group((p) => p.account), spelled = new Map<string, Peer[]>();
  const byName = (v: Peer): Peer[] => { let l = spelled.get(v.vendor); if (!l) spelled.set(v.vendor, l = [...named].flatMap(([name, some]) => (names(v.vendor, name) ? some : []))); return l; };
  return new Map(first.map((v) => [v.id, [...new Set([...byName(v), ...(v.account ? paidTo.get(v.account) ?? [] : [])])].filter((p) => mayCorrect(p, v))]));
}
/** Invoices asked about, each with those that may be the corrected one of it, whole: as the engine has them now, or from the company's copy. The account stands on the engine's too, whose list names none. */
export async function withKin(db: TenantDb, ids: readonly string[], engine?: BillEngine): Promise<AskView[]> {
  const peers = await peersOf(db, engine), by = new Map(peers.map((p) => [p.id, p])), first = ids.flatMap((id) => by.get(id) ?? []), want = [...new Set([...first.map((p) => p.id), ...[...(await correctedOf(first, peers)).values()].flat().map((p) => p.id)])];
  if (!want.length) return [];
  const whole: readonly AskView[] = engine ? await engine.invoices({ ids: want }) : await copiesOf(db, want);
  return whole.map((v) => { const account = by.get(v.id)?.account; return account ? { ...v, account } : v; });
}

/** here: in the very batch that waits. */
type State = "here" | "ready" | "waiting_cfo" | "bank_file" | "paid" | "paid_elsewhere" | "twice" | "maybe";
/** What a person answered: these are two bills, or no other corrected one is coming. Then nothing is asked any more; who signs still reads it. */
export type Answered = "other_bill" | "no_other";
/** `id`: the other one. `asked`: the one of which a corrected one was asked for: its question is where a person answers. `none_coming`: somebody said there already that no other one is coming, so that is not offered again. */
export interface Double { id: string; asked: string; state: State; answered: Answered | null; none_coming?: true; says: { en: string; nl: string } }
const IS: Record<"en" | "nl", Record<State, string>> = {
  en: { here: "is in this batch too", ready: "is ready to pay", waiting_cfo: "waits for a signature or is on its way", bank_file: "is in a file for your bank", paid: "is paid", paid_elsewhere: "was paid another way", twice: "was paid another way, and may have been paid by Purser as well: look at your bank", maybe: "may have been paid already" },
  nl: { here: "zit ook in deze batch", ready: "staat klaar om te betalen", waiting_cfo: "wacht op een handtekening of is onderweg", bank_file: "zit in een bestand voor je bank", paid: "is betaald", paid_elsewhere: "is op een andere manier betaald", twice: "is op een andere manier betaald, en misschien ook door Purser: kijk bij je bank", maybe: "kan al betaald zijn" },
};
/**
 * The one sentence. `side`: which of the two it is said of. "new": one that may be the corrected one, about the one that was asked about.
 * "old": that one, about the other. "both": one of two that may be the corrected one of `asked`, about the other of these two.
 */
type Side = "new" | "old" | "both";
function saying(other: string, asked: string, state: State, side: Side, answered: Answered | null): { en: string; nl: string } {
  const plain = (x: string) => (/^[A-Za-z0-9_.:-]{1,64}$/.test(x) ? x : "?"), id = plain(other), open = state === "here" ? { en: "Then take one of the two out.", nl: "Haal er dan één uit." } : state === "ready" || state === "waiting_cfo" ? { en: "Then pay only one of the two.", nl: "Betaal dan maar één van de twee." } : null;
  const none = answered === "no_other" ? { en: "Somebody said that no other one is coming.", nl: "Iemand zei dat er geen andere meer komt." } : null;
  if (side === "both") return {
    en: `You asked for one corrected ${plain(asked)}. This may be it, and ${id} too, which ${IS.en[state]}. ${none?.en ?? (answered ? "Somebody said that one of the two is another bill." : open?.en ?? "Then do not pay this one.")}`,
    nl: `Je vroeg om één verbeterde ${plain(asked)}. Dit kan hem zijn, en ${id} ook, en die ${IS.nl[state]}. ${none?.nl ?? (answered ? "Iemand zei dat een van de twee een andere factuur is." : open?.nl ?? "Betaal deze dan niet.")}` };
  if (side === "new") return {
    en: `You asked for a corrected ${id}, which ${IS.en[state]}. ${answered ? "Somebody said that this is another bill." : `Is this it? ${open?.en ?? "Then do not pay it again."}`}`,
    nl: `Je vroeg om een verbeterde ${id}, en die ${IS.nl[state]}. ${answered ? "Iemand zei dat dit een andere factuur is." : `Is dit hem? ${open?.nl ?? "Betaal hem dan niet nog eens."}`}` };
  return {
    en: `You asked for a corrected version of this invoice. ${id} is from the same supplier and ${IS.en[state]}. ${answered ? "Somebody said that it is another bill." : `Is that the corrected one? ${open?.en ?? "Then do not pay this one."}`}`,
    nl: `Je vroeg om een verbeterde versie van deze factuur. ${id} is van dezelfde leverancier, en die ${IS.nl[state]}. ${answered ? "Iemand zei dat het een andere factuur is." : `Is dat de verbeterde? ${open?.nl ?? "Betaal deze dan niet."}`}` };
}

/**
 * Of one that came after a person had said that no other one is coming, while the one that was asked about can be paid or was: what happened,
 * and no question. The same words at either of the two, as either can be the last to be signed. `who`: a name as the company wrote it, in one line.
 * `pair`: the two it is about, where that is not the one that was asked about: each of them may be the corrected one of it.
 */
function cameAfterAll(late: string, asked: string, other: string, state: State, who: string | null, pair: readonly string[] | null): { en: string; nl: string } {
  const plain = (x: string) => (/^[A-Za-z0-9_.:-]{1,64}$/.test(x) ? x : "?"), name = (who ?? "").replace(/[\p{C}\s]+/gu, " ").trim().slice(0, 60);
  return {
    en: `${plain(late)} came after ${name || "somebody"} said that no ${pair ? "other " : ""}corrected ${plain(asked)} is coming. ${plain(other)} ${IS.en[state]}. If ${pair ? pair.map(plain).join(" and ") : "they"} are the same bill, pay only one.`,
    nl: `${plain(late)} kwam binnen nadat ${name || "iemand"} zei dat er geen ${pair ? "andere " : ""}verbeterde ${plain(asked)} meer komt. ${plain(other)} ${IS.nl[state]}. Als ${pair ? `${pair.map(plain).join(" en ")} dezelfde factuur zijn` : "het dezelfde factuur is"}, betaal er dan maar één.` };
}

/** Which invoices to look at: these, or all that are ready to pay. `engine`: before a signature they are read as the engine has them now, as the company's copy may be a moment behind. `batch`: they are the lines of one batch. */
interface Look { ids?: readonly string[]; engine?: BillEngine; batch?: boolean }
const NOT_SIGNED: ReadonlySet<string> = new Set(["ready", "waiting_cfo"]);
/** The questions that still count: every open one, and a closed one for a while after it was closed. */
async function counting(db: TenantDb, now: Date): Promise<Map<string, QuestionRow[]>> {
  const read = async (closed_at: null | { op: ">="; v: string }) => (await db.upTo<QuestionRow>("supplier_questions", { closed_at }, { order: ["invoice_id", "n"], max: ROWS_MAX })).rows, of = new Map<string, QuestionRow[]>();
  for (const r of [...await read(null), ...await read({ op: ">=", v: new Date(now.getTime() - ASKED_DAYS * 86_400_000).toISOString() })]) of.set(r.invoice_id, [...(of.get(r.invoice_id) ?? []), r]);
  return of;
}
/**
 * Of these invoices, those that wait for a person or a signature and may be the same bill as another one that can be paid or was, by the
 * question to their supplier: open or closed, whoever closed it. Said of both alike, as either can be the last to be signed. And of two
 * that may each be the corrected one of a third, whatever became of that third: one was asked for, and only one of them is it.
 */
export async function doublesOf(db: TenantDb, now: Date, o: Look = {}): Promise<Map<string, Double>> {
  const out = new Map<string, Double>(); if (o.ids?.length === 0) return out;
  const of = await counting(db, now); if (!of.size) return out;
  const all = await peersOf(db, o.engine), ids = o.ids && new Set(o.ids), pays = (v: Peer): boolean => goesOn(v) && !v.credit_note, mine = new Set(all.filter((v) => (ids ? ids.has(v.id) && NOT_SIGNED.has(v.status) : v.status === "ready") && pays(v)).map((v) => v.id)); if (!mine.size) return out;
  const at = (v: Peer): number => Date.parse(v.received_at ?? "") || 0, newest = (a: Peer, b: Peer): number => at(b) - at(a) || b.id.localeCompare(a.id);
  // What is not answered yet goes first, then "is this it?" of the one that was asked about, as that is the plainest to answer. Of two that were both there at a person's answer before one that came later.
  interface Said { other: Peer; asked: string; side: Side; no: Answered | null; /** The one of the two that came after all, and who had said that none would. */ late?: { id: string; by: string | null; pair?: string[] } }
  const best = new Map<string, Said>(), rank = (s: Said): number => (s.no ? 3 : 0) + ["new", "old", "both"].indexOf(s.side) + (s.late?.pair ? 1 : 0), say = (id: string, s: Said): void => { if (!mine.has(id)) return; const had = best.get(id); if (!had || rank(s) < rank(had) || rank(s) === rank(had) && newest(s.other, had.other) < 0) best.set(id, s); };
  const first = all.filter((v) => of.has(v.id)), by = new Map(first.map((v) => [v.id, v])), instead = await namedFor(db, first.filter((v) => v.status === "rejected").map((v) => v.id));
  for (const [id, kin] of await correctedOf(first, all)) {
    // Once a person said that no other one is coming, nothing that came in after that is asked about.
    const v = by.get(id)!, rows = of.get(id)!, none = rows[0]!.no_other_at, no = notSame(rows), after = (x: Peer): number => (none ? at(x) - Date.parse(none) : 0), going = kin.filter(pays), may = going.filter((x) => after(x) <= 0).sort(newest), open = may.filter((x) => !no.has(x.id)), bill = (x: Peer): Answered | null => (no.has(x.id) ? "other_bill" : null);
    if (pays(v)) for (const x of may) { say(x.id, { other: v, asked: id, side: "new", no: bill(x) }); say(id, { other: x, asked: id, side: "old", no: bill(x) }); }
    // It can be the corrected one after all: for a month that is told to who signs, and asked of nobody. Then it is the next bill.
    const late = going.filter((x) => after(x) > 0 && after(x) <= NAMED_DAYS * 86_400_000), presser = rows[0]!.no_other_by;
    if (pays(v)) for (const x of late) { const no = bill(x) ?? "no_other", said = { id: x.id, by: presser }; say(x.id, { other: v, asked: id, side: "new", no, late: said }); say(id, { other: x, asked: id, side: "old", no, late: said }); }
    // And it can be the same bill as another corrected one. With the same amount a check holds it (src/ap/checkerCore.ts possible_duplicate); with another amount only this tells.
    for (const x of late) if (!no.has(x.id)) for (const y of going) if (y !== x && !no.has(y.id) && after(y) < after(x)) { const said = { id: x.id, by: presser, pair: [y.id, x.id] }; say(x.id, { other: y, asked: id, side: "both", no: "no_other", late: said }); say(y.id, { other: x, asked: id, side: "both", no: "no_other", late: said }); }
    // Of two that were both said to be another bill there is nothing left to say.
    if (!open.length) continue;
    // A person named the corrected one: what is left to ask is whether another is a second version of it, and of that only what came soon after.
    const named = instead.get(id), chosen = named && open.find((x) => x.id === named.by), soon = (x: Peer): boolean => !chosen || x === chosen || at(x) <= Date.parse(named!.at) + NAMED_DAYS * 86_400_000, among = may.filter(soon);
    for (const x of among) {
      const beside = (chosen && x !== chosen ? [chosen] : among.filter((y) => y !== x)), other = beside.find((y) => !no.has(y.id)) ?? (no.has(x.id) ? undefined : beside[0]);
      if (other) say(x.id, { other, asked: id, side: "both", no: bill(x) ?? bill(other) ?? (none ? "no_other" : null) });
    }
  }
  // Where the other one is in doubt that goes before its state: nobody reads "is ready" of one that may have been paid (./stands.ts).
  const others = await billsOf(db, [...new Set([...best.values()].map((s) => s.other).filter((v) => v.status !== "paid"))]), doubt = await unsure(db, others), twice = await paidTwice(db, others), name = await namesOf(db, [...best.values()].flatMap((s) => s.late?.by ?? []));
  for (const [id, s] of best) { const state = (doubt.has(s.other.id) ? "maybe" : twice.has(s.other.id) ? "twice" : o.batch && o.ids?.includes(s.other.id) ? "here" : s.other.status) as State; out.set(id, { id: s.other.id, asked: s.asked, state, answered: s.no, ...(of.get(s.asked)?.[0]?.no_other_at ? { none_coming: true as const } : {}), says: s.late && s.no === "no_other" ? cameAfterAll(s.late.id, s.asked, s.other.id, state, s.late.by === null ? null : name(s.late.by), s.late.pair ?? null) : saying(s.other.id, s.asked, state, s.side, s.no) }); }
  return out;
}
/** Which invoice a person named in the place of each refused one, and when: their own reason in the company's log. */
export async function namedFor(db: TenantDb, refused: readonly string[]): Promise<Map<string, { by: string; at: string }>> {
  const out = new Map<string, { by: string; at: string }>();
  for (const r of bySeq(await ofMany(refused, (subject) => db.select<{ seq: number; subject: string; ts: string; payload_json: string }>("audit_rows", { event: "ap.status", subject })))) {
    let p: { to?: unknown; reason?: unknown } = {}; try { p = JSON.parse(r.payload_json) as typeof p; } catch { /* says nothing */ }
    const by = p.to === "rejected" ? namedInstead(p.reason) : null; if (by) out.set(r.subject, { by, at: r.ts }); else if (p.to) out.delete(r.subject);
  }
  return out;
}
/** The request each of these was last filed under, by the copy: what ./stands.ts asks for. */
const billsOf = async (db: TenantDb, views: readonly Peer[]): Promise<{ id: string; status: string; proposal_id: string | null }[]> =>
  (await ofMany(views.map((v) => v.id), (id) => db.select<CopyRow>("invoices", { id }))).map((r) => { let p: unknown; try { p = (JSON.parse(r.body_json) as { proposal_id?: unknown }).proposal_id; } catch { /* unread: no request is known */ } return { id: r.id, status: r.status, proposal_id: typeof p === "string" ? p : null }; });

/** Invoices as the API lists them, each with `double` where that is so. A list never fails for it, as for the questions themselves (./questions.ts withAsked). */
export async function withDoubles<T>(db: TenantDb, items: readonly T[], now: Date): Promise<(T & { double?: Double })[]> {
  const of = (i: T) => i as { id: string; status?: unknown }, ids = items.filter((i) => NOT_SIGNED.has(String(of(i).status))).map((i) => of(i).id), at = await doublesOf(db, now, { ids }).catch(() => new Map<string, Double>());
  return items.map((i): T & { double?: Double } => { const d = at.get(of(i).id); return d ? { ...i, double: d } : i as T & { double?: Double }; });
}

/** Said where somebody signs when it could not be read whether there is another one; nothing is called clean then. */
const NOT_READ = { en: "Purser could not read whether another invoice of this supplier is the same bill. Look at the other invoices first, or try again in a moment.", nl: "Purser kon niet lezen of een andere factuur van deze leverancier dezelfde is. Kijk eerst naar de andere facturen, of probeer het zo nog eens." } as const;
/** Why code does not pay such an invoice alone (src/ap/pay.ts payAlone); in Dutch: ./consoleNl.ts. */
export const personFirst = (d: Double | undefined): string | undefined => (d && !d.answered ? `another invoice of this supplier, ${d.id}, may be the same bill, so a person checks it first` : undefined);
export const PERSON_UNREAD = "Purser could not read whether this may be paid twice, so a person checks it first";

interface Told extends Signable { warnings: string[]; other_language?: { lang: "en" | "nl"; warnings: string[] } }
/**
 * A payment that waits for its signature, with that sentence among its warnings, in both languages: every page that lets somebody sign
 * draws those above the button, and a batch's at the line it is about. Never left out because something could not be read: then that is
 * said, over all of it. `found`: where the caller looked already.
 */
export async function withDouble<T extends Signable>(db: TenantDb, p: T, at: ReadonlyMap<string, string>, now: Date, engine: BillEngine, had?: Map<string, Double> | null): Promise<T> {
  const found = had === undefined ? await doublesOf(db, now, { ids: [...at.values()], engine, batch: at.size > 1 }).catch((e: unknown) => { logEvent("error", "same_bill_not_read", { tenant: db.tenantId, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" }); return null; }) : had; if (found && !found.size) return p;
  const said = (pid: string): Double | undefined => { const id = at.get(pid); return id ? found?.get(id) : undefined; }, t = p as unknown as Told;
  // The page's own language is the company's; `other_language` holds the other one, and is left out only where both say the same.
  const other = t.other_language ?? { ...(p as object), lang: "nl" as const, warnings: t.warnings }, mine = other.lang === "nl" ? "en" : "nl";
  const add = <X extends { warnings: string[] }>(x: X, l: "en" | "nl"): X => {
    if (!found) return { ...x, warnings: [NOT_READ[l], ...x.warnings] };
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
