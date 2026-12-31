// What a pilot leaves on the desk of a director who never opened the portal (24 Dec 2026): the facts behind the report
// (./keepsReport.ts) and the accountant's page (./keepsAccountant.ts). Every figure is counted here, from the company's
// own rows, and nowhere else; a figure no row holds is null, and the pages leave it out.
//
//   alone     paid with nobody touching it (the audit log's proposal.within_limit)
//   signed    paid after a person signed, and never held
//   cleared   paid after Purser held it and a person let it go: held, and it was fine
//   unsaid    paid, and the log read here does not say who decided: said so, never credited to anybody
//   bank      a file for the company's own bank, and that bank paid it (src/payouts/ownBank.ts)
//   elsewhere  a person closed it as paid another way (src/ap/paidElsewhere.ts): Purser paid nothing
//   failed    sent, and then it failed or came back, also after it was paid; whatever happened to the invoice next
//   way       decided, by a person or within the limit, and on its way out: nobody has to do anything
//   stopped   held with a fraud or double-bill finding that nobody answered, and not paid
//   refused   turned down by a person, with no such finding
//   aside     taken out by Purser: archived by a reset, or replaced by negotiated terms; also when the log does not say who
//   waiting   waits for a person: held, its signature not given yet, or decided and then stopped before it was sent
//   checked   read, and nothing found: not paid, because it names a real account and a pilot pays test accounts only
//             (finding sandbox_real_iban, which is a rule of the test and never counted as fraud)
//   open      not finished, and nobody has to do anything now
//
// The engine calls an invoice waiting_cfo until its payment has settled, also when it is signed: where such a payment
// stands is read from the log, by the first screen's own rule (./portalHome.ts paymentStands).
//
// A practice copy is how a company pays its own invoice with test money (src/lib/practiceCopy.ts): the invoice then
// stands here once, with what happened to its copy. A credit note is no invoice: it is in no count and no sum here, and
// told on its own. Cents of two currencies are never compared or added.
//
// Days are Amsterdam's (localDay); the portal and the exports count in UTC, and the report's annex says so.
//
// A payment that was sent and got no answer may have been paid: `unsure`, by the first screen's own rule (./portalHome.ts standsOf), whatever the
// checks say of the invoice. It is in no line that says it waits, was stopped or was not paid.
//
// Each invoice is in exactly one of them, so the lines add up to what came in. The company's own invoices only; when it
// sent none, the practice ones Purser made, and the pages say so. Reads only, through the tenant-scoped data layer
// (./tenant.ts; invariant 4). What a supplier or a model wrote is data, parsed with zod (invariant 6).
import { z } from "zod";
import { unsettledOf } from "./billState.js";
import { bookingsOf } from "./consoleData.js";
import { amountCents, fraudFigures, GOT_PAST, heldByChecks, holdingFindings, loadInvoices, parseJson, REAL, STOP_CODES, withoutRule, type Invoice } from "./pilotFigures.js";
import { localDay } from "./localDay.js";
import { PAGE, PAYMENT_EVENTS, paymentLogOf, readLog, type LogRow } from "./paymentLog.js";
import { ON_ITS_WAY, standsOf, type Stand } from "./portalHome.js";
import { readTold, type TimeTold } from "./savings.js";
import type { Sql } from "./store.js";
import type { TenantDb } from "./tenant.js";

export const HOWS = ["alone", "signed", "cleared", "unsaid", "bank", "elsewhere", "failed", "unsure", "way", "stopped", "refused", "aside", "waiting", "checked", "open"] as const;
export type How = (typeof HOWS)[number];
/** Paid, whatever came before. */
export const PAID: ReadonlySet<How> = new Set(["alone", "signed", "cleared", "unsaid"]);

export interface KeepRow {
  id: string; supplier: string; invoice_no: string; currency: string;
  /** Integer cents; null when the amount or the currency does not read: then it is in no sum. */
  cents: number | null;
  received_at: string; due_date: string | null; paid_at: string | null;
  how: How;
  /** The finding that held it, the gravest first; null when nothing did. */
  code: string | null;
  /** The last four of the account it asked for and of the one on file, when the finding names both. */
  account: { asked: string; on_file: string } | null;
  /** The invoice it is a copy of, when the finding names one that is among these. */
  copy_of: { invoice_no: string; paid_at: string | null } | null;
  /** Who let it go, when a person did. */ let_go_by: string | null;
  /** When a person ended the hold; null when none did, or it was held again. */
  let_go_at: string | null;
  /** The date on the invoice itself, when it was read. */
  issue_date: string | null;
  /** A person turned it down, by the log. */
  turned_down: boolean;
  /** Purser's checks held it, now or before. */ held: boolean;
  /** They hold it now, and nobody turned it down. */ held_now: boolean;
  /** When its record, or its copy's, last changed. */ changed_at: string | null;
  /** Its payment was within the limit to pay alone. */ alone: boolean;
  /** A payment of it asked for a person's signature, whatever the answer. */ signature: boolean;
  /** It went in a file for the company's own bank: no test account was paid. */ own_bank: boolean;
  /** Decided, and where its payment stands since (how "way", "waiting" or "unsure"). */ stand: Stand | "bank_check" | null;
  /** A payment of it failed after it was sent, or came back after it was paid; also when a later one was paid. */
  bounced: { kind: "failed" | "returned"; at: string | null } | null;
  /** The practice copy that was paid in its place; null for an invoice of its own. */
  copy: { id: string; invoice_no: string } | null;
  proposal: string | null; asked_at: string | null;
  /** Who decided on the payment: Purser's code within a limit, or a person by the method on record. */
  decided: { by: "code" | "person"; name: string; method: string; at: string; limit: string | null } | null;
  /** SHA-256 of the exact terms that were approved. */
  terms_sha256: string | null;
}
export interface Sum { n: number; cents: Record<string, number>; /** Of n: an amount that does not read. */ unread: number }
export interface KeepFacts {
  company: string; as_of: string;
  period: { from: string; to: string };
  pilot_ends: string | null;
  basis: "yours" | "practice"; /** Practice invoices, when the figures are about the company's own. */ practice: number;
  /** The newest rows only: there are more than one read takes. */ partial: boolean;
  told: TimeTold | null;
  rows: KeepRow[];
  all: Sum; by: Record<How, Sum>;
  /** Credit notes that came in: in none of the counts and sums above. */ credits: Sum;
  /** Held, and let go by a person, paid or not. */ for_nothing: KeepRow[];
  corrected: number; late: number; /** Every payment has a day and a due date on record: only then "nothing was late" can be said. */ late_known: boolean;
  /**
   * The fraud cases Purser planted among the practice invoices. `missed`: got past its checks, by scenario; of those
   * `paid` were paid and `person` a person turned down. `released`: held, and a person let it go. `unknown`: not among
   * the invoices read. `idle`: a copy of a bill that never came in, so it tested nothing.
   */
  planted: { sent: number; missed: string[]; paid: number; person: number; released: number; unknown: number; idle: number } | null;
}

const opt = <T extends z.ZodTypeAny>(t: T) => t.nullish().catch(null);
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}/), Id = z.string().regex(/^[A-Za-z0-9_.:-]{1,80}$/), Hash = z.string().regex(/^[0-9a-f]{64}$/);
const Body = z.object({
  paid_at: opt(Day), due_date: opt(Day), issue_date: opt(Day), subtotal: opt(z.string().max(20)), tax: opt(z.string().max(20)), gl_account: opt(z.string().regex(/^\d{3,8}$/)),
  doc_kind: opt(z.string().max(40)), own_bank: opt(z.object({ state: z.enum(["filed", "pending", "booked", "returned", "check", "confirmed", "unpaid"]), on: opt(Day) })),
  findings: z.array(z.object({ code: z.string().max(40), cleared: opt(z.string().max(80)), level: opt(z.string().max(20)), of: opt(Id), twin_of: opt(Id), signals: opt(z.array(z.object({ asked: opt(z.string().max(80)), on_file: opt(z.string().max(80)) })).max(20)) }).catch({ code: "" })).max(200).catch([]),
});
const Limit = z.object({ limit: opt(z.string().regex(/^[A-Z]{3} \d{1,13}(\.\d{2})?$/)) });
const Why = z.object({ outcome: opt(z.string().max(20)), approval: opt(z.object({ at: Day, by: z.string().max(200), method: z.string().max(40), decision: opt(z.string().max(20)), terms_sha256: opt(Hash) })) });
const By = z.object({ by: z.string().max(200) });
const Codes = z.object({ codes: opt(z.array(z.string().max(40)).max(50)), findings: opt(z.array(z.string().max(40)).max(50)) });

/** The gravest reason first: what a director should hear about. */
const GRAVE: readonly string[] = ["bank_details_changed", "possible_fraud", "duplicate", "possible_duplicate", ...STOP_CODES];
const gravest = (codes: readonly string[]): string | null => GRAVE.find((c) => codes.includes(c)) ?? codes.find(Boolean) ?? null;
const four = (s: string | null | undefined) => /\.\.\.\s?([A-Z0-9]{4})\b/.exec(s ?? "")?.[1] ?? null;

export const KEEP_EVENTS = [...PAYMENT_EVENTS, "ap.corrected", "proposal.created"] as const;
/** The codes a person answered by letting go: those the row names, or the only ones that act is about. */
const DOUBLE = ["duplicate", "possible_duplicate"];
function answeredBy(a: LogRow): string[] {
  if (a.event === "ap.duplicate_cleared" || a.event === "ap.clone_released") return DOUBLE;
  const c = Codes.safeParse(parseJson(a.payload_json)).data;
  return c?.codes ?? c?.findings ?? [];
}

const none = (): Sum => ({ n: 0, cents: {}, unread: 0 });
export function sumOf(rows: readonly Pick<KeepRow, "cents" | "currency">[]): Sum {
  const s = none();
  for (const r of rows) { s.n++; if (r.cents === null) s.unread++; else s.cents[r.currency] = (s.cents[r.currency] ?? 0) + r.cents; }
  return s;
}

/** Its stop findings that nobody answered: none that a person let go. */
const stopsLeft = (b: z.infer<typeof Body> | null | undefined, answered: ReadonlySet<string>) =>
  [...new Set((b?.findings ?? []).filter((x) => (STOP_CODES as readonly string[]).includes(x.code) && x.code !== REAL && !x.cleared && (HOLDS.has(x.level ?? "") || !answered.has(x.code))).map((x) => x.code))];
const HOLDS: ReadonlySet<string> = new Set(["block", "review", "wait"]);
/** On its way to be paid, or paid: what its practice copy has to be for the copy to speak for it. */
const MOVING: readonly string[] = ["paid", "waiting_cfo", "bank_file"];

/** What became of each of these invoices, oldest first: the papers' own rule, and the monthly report's (./monthlyDigest.ts). `all`: every invoice read, for the copies made of them; `audit`: the log (KEEP_EVENTS). */
export async function keepRows(db: TenantDb, all: readonly Invoice[], invoices: readonly Invoice[], audit: readonly LogRow[]): Promise<KeepRow[]> {
  const bodies = new Map(all.map((i) => [i.row.id, Body.safeParse(parseJson(i.row.body_json)).data ?? null]));
  const log = paymentLogOf(audit), { last: of, moves, bouncedOf, byPerson } = log;
  /** An invoice's practice copies, and what they were made of. */
  const byId = new Map(all.map((i) => [i.row.id, i])), copies = new Map<string, Invoice[]>();
  for (const a of audit) if (a.event === "ap.practice_copy" && a.subject) { const x = log.copyOf(a.subject), c = byId.get(a.subject); if (x && c) copies.set(x, [...(copies.get(x) ?? []), c]); }
  const known = new Map(invoices.map((i) => [i.row.id, i]));
  const stands = await standsOf(db, all.filter((i) => !(i.status === "waiting_cfo" && bodies.get(i.row.id)?.own_bank)).map((i) => ({ id: i.row.id, status: i.status, proposal_id: i.body?.proposal_id ?? null })));

  // The engine's own word that the transfer failed is proof that nothing of that request is out, also where no payout is on record; not of another one.
  const failedPay = (id: string) => { const p = byId.get(id)?.body?.proposal_id ?? null, r = p ? log.last("payment.rationale", p) : undefined; return p && r && Why.safeParse(parseJson(r.payload_json)).data?.outcome === "failed" ? p : null; };
  const doubt = [...stands].filter(([id, s]) => s.stand === "unfinished" && failedPay(id)).map(([id]) => id);
  if (doubt.length) for (const [id, u] of await unsettledOf(db, doubt.map((id) => ({ id, status: byId.get(id)!.status, proposal_id: failedPay(id) })))) if (u.every((x) => x.proposal_id === failedPay(id) && (x.why === "sent" || x.why === "unread"))) stands.delete(id);

  /** What a person let go on it, in order, as far as it stands. */
  const letGoes = (ids: readonly string[]) => ids.flatMap(log.letGoes).sort((x, y) => x.seq - y.seq);

  return invoices.map((i): KeepRow => {
    const made = copies.get(i.row.id) ?? [], copy = i.status === "paid" ? null : made.find((x) => x.status === "paid") ?? made.find((x) => MOVING.includes(x.status)) ?? made.find((x) => bouncedOf(x)) ?? null;
    const seen = copy ?? withoutRule(i), id = seen.row.id, p = seen.body?.proposal_id ?? null, b = bodies.get(i.row.id), at = bodies.get(id), ids = copy ? [i.row.id, id] : [i.row.id];
    const real = i.findings.some((f) => f.code === REAL), limitRow = of("proposal.within_limit", p), paid = seen.status === "paid", bank = at?.own_bank?.state;
    // A person closed it as paid another way (src/ap/paidElsewhere.ts): nothing holds it, and nothing of it is owed.
    const away = i.status === "paid_elsewhere" && !copy;
    const bounced = [seen, ...made.filter((x) => x !== seen)].map(bouncedOf).find((x) => x !== null) ?? null, failed = log.failedNow(seen);
    // A let-go answers only the codes it was about, and it is over once something holds the invoice again.
    const holds = !paid && !away && (failed ? holdingFindings(seen).length > 0 : heldByChecks(seen)), goes = letGoes(ids), go = holds ? null : goes.at(-1) ?? null, answered = new Set(goes.flatMap(answeredBy)), left = stopsLeft(at, answered);
    const rejected = seen.status === "rejected", down = rejected && byPerson(id), own = seen.status === "waiting_cfo" && !bank ? stands.get(id)?.stand ?? null : null;
    // Its own payment, or its copy's: one of them may be out.
    const lost = !paid && !away && (own === "unfinished" || ids.some((x) => byId.get(x)?.status !== "waiting_cfo" && stands.get(x)?.stand === "unfinished")), stand: Stand | null = lost ? "unfinished" : own;
    const why = Why.safeParse(parseJson(of("payment.rationale", p)?.payload_json ?? "")).data?.approval ?? null, approved = Boolean(of("proposal.approved", p));
    const how: How = paid ? (go || heldByChecks(seen) ? "cleared" : limitRow ? "alone" : log.decided(p) ?? "unsaid")
      : away ? "elsewhere" : lost && bank !== "booked" && bank !== "confirmed" && bank !== "check" ? "unsure" : failed ? "failed" : bank === "booked" || bank === "confirmed" ? "bank" : bank === "check" ? "waiting" : bank ? "way" : stand && ON_ITS_WAY.has(stand) ? "way"
      : holds && left.length ? "stopped" : rejected ? (down ? "refused" : "aside") : holds || seen.status === "waiting_cfo" ? "waiting" : real ? "checked" : "open";
    const found = (at?.findings ?? []).filter((x) => go || (!x.cleared && !(answered.has(x.code) && !HOLDS.has(x.level ?? "")))), signal = found.flatMap((x) => x.signals ?? []).find((s) => four(s.asked) && four(s.on_file));
    const code = go ? (DOUBLE.every((x) => answeredBy(go).includes(x)) ? "possible_duplicate" : gravest(answeredBy(go))) : signal ? "bank_details_changed" : gravest([...left, ...holdingFindings(seen).map((x) => x.code)]);
    const twin = known.get(found.map((x) => x.of ?? x.twin_of).find((x) => x && x !== i.row.id && known.has(x)) ?? "");
    const said = PAID.has(how) || how === "failed" ? why : null;
    const cents = /^[A-Z]{3}$/.test(i.row.currency) ? amountCents(i.row.total) : null;
    const asked = moves(id).filter(({ m }) => m?.to === "waiting_cfo").map(({ m }) => m!.proposal_id);
    return {
      id: i.row.id, supplier: i.row.vendor, invoice_no: i.row.invoice_no, currency: i.row.currency, cents, received_at: i.row.received_at, due_date: b?.due_date ?? null, issue_date: b?.issue_date?.slice(0, 10) ?? null,
      paid_at: PAID.has(how) || how === "failed" ? at?.paid_at ?? null : null, how, code: how === "failed" || away ? null : code, account: signal ? { asked: four(signal.asked)!, on_file: four(signal.on_file)! } : null,
      copy_of: twin ? { invoice_no: twin.row.invoice_no, paid_at: twin.status === "paid" ? bodies.get(twin.row.id)?.paid_at ?? null : null } : null,
      let_go_at: go?.ts ?? null, let_go_by: go ? By.safeParse(parseJson(go.payload_json)).data?.by ?? null : null, turned_down: down, held_now: holds && seen.status !== "waiting_cfo" && seen.status !== "rejected", changed_at: seen.row.updated_at ?? null, held: holds || goes.length > 0 || ((paid || away) && heldByChecks(seen)),
      alone: Boolean(limitRow), signature: approved || [p, ...asked].some((x) => x && of("proposal.created", x) && !of("proposal.within_limit", x)), own_bank: bank !== undefined && bank !== null, stand: bank === "check" ? "bank_check" : how === "unsure" ? "unfinished" : stand, bounced,
      copy: copy ? { id: copy.row.id, invoice_no: copy.row.invoice_no } : null, proposal: p, asked_at: of("proposal.created", p)?.ts ?? null,
      decided: said ? { by: said.method === "policy" ? "code" : "person", name: said.by, method: said.method, at: said.at, limit: said.method === "policy" && limitRow ? Limit.safeParse(parseJson(limitRow.payload_json)).data?.limit ?? null : null } : null,
      terms_sha256: said?.terms_sha256 ?? null,
    };
  }).sort((a, b) => (a.received_at < b.received_at ? -1 : a.received_at > b.received_at ? 1 : a.id < b.id ? -1 : 1));
}
/** The company's own invoices, and the practice ones; a copy of an invoice that is read too is neither: it speaks for that one. No credit notes. */
export function apart(all: readonly Invoice[]): { own: Invoice[]; practice: Invoice[] } {
  const bills = all.filter((i) => !i.credit), ids = new Set(bills.map((i) => i.row.id));
  return { own: bills.filter((i) => i.group === "yours"), practice: bills.filter((i) => i.group === "practice" && !(i.copy_of && ids.has(i.copy_of))) };
}

export async function keepFacts(db: TenantDb, sql: Sql, now: Date): Promise<KeepFacts> {
  const audit = await readLog(db, KEEP_EVENTS), { invoices: all, partial } = await loadInvoices(db, sql, { audit }), { own, practice } = apart(all);
  const basis = own.length ? "yours" : "practice", invoices = own.length ? own : practice, known = new Set(invoices.map((i) => i.row.id));
  const rows = await keepRows(db, all, invoices, audit);

  const window = await sql.first<{ started_at: string; ends_at: string }>("SELECT started_at, ends_at FROM pilot_window WHERE tenant_id = ?", [db.tenantId]).catch(() => null);
  const iso = now.toISOString(), starts = [window?.started_at, rows[0]?.received_at].filter((x) => x !== undefined).sort();
  const fraud = await fraudFigures(sql, db.tenantId, all, null), paidRows = rows.filter((r) => PAID.has(r.how));
  const missed = fraud.cases.filter((x) => GOT_PAST.has(x.outcome)), of = fraud.outcomes;
  return {
    company: (await sql.first<{ name: string }>("SELECT name FROM tenants WHERE id = ?", [db.tenantId]))?.name ?? "", as_of: iso,
    period: { from: starts[0] ?? iso, to: window && window.ends_at < iso ? window.ends_at : iso }, pilot_ends: window?.ends_at ?? null,
    basis, practice: basis === "yours" ? practice.length : 0, partial, told: await readTold(db), rows, all: sumOf(rows),
    by: Object.fromEntries(HOWS.map((h) => [h, sumOf(rows.filter((r) => r.how === h))])) as Record<How, Sum>,
    credits: sumOf(all.filter((i) => i.credit && (basis === "practice" || i.group === "yours")).map((i) => ({ currency: i.row.currency, cents: /^[A-Z]{3}$/.test(i.row.currency) ? amountCents(i.row.total) : null }))),
    for_nothing: rows.filter((r) => r.how === "cleared" || (r.let_go_at !== null && !["stopped", "failed", "refused", "aside"].includes(r.how))),
    corrected: new Set(audit.filter((a) => a.event === "ap.corrected" && a.subject && known.has(a.subject)).map((a) => a.subject)).size,
    late: rows.filter(isLate).length, late_known: paidRows.every((r) => r.paid_at && r.due_date),
    planted: fraud.sent ? { sent: fraud.sent, missed: missed.map((x) => x.scenario), paid: fraud.paid, person: of.rejected, released: of.released, unknown: of.not_in_records, idle: of.no_original } : null,
  };
}
/** Paid on a day after its due date. */
export const isLate = (r: KeepRow): boolean => PAID.has(r.how) && r.paid_at !== null && r.due_date !== null && localDay(r.paid_at) > r.due_date.slice(0, 10);

// ---- The moments ------------------------------------------------------------------------------------------------------

export type Moment = { kind: "stopped" | "signed" | "for_nothing"; row: KeepRow } | { kind: "busy"; day: string; rows: KeepRow[] };
/** The currency most of these are in: cents are compared within it only. */
function mostly(rows: readonly KeepRow[]): string | null {
  const n = new Map<string, number>();
  for (const r of rows) if (r.cents !== null) n.set(r.currency, (n.get(r.currency) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]?.[0] ?? null;
}
/** The largest of those in the currency most of them are in; the first one when no amount reads. */
export function largest(rows: readonly KeepRow[]): KeepRow | undefined {
  const c = mostly(rows);
  return c === null ? rows[0] : rows.filter((r) => r.cents !== null && r.currency === c).sort((a, b) => b.cents! - a.cents!)[0];
}
/** Larger than every other payment that was made: only when all of them read, and are in one currency. */
export function isLargestPaid(f: KeepFacts, row: KeepRow): boolean {
  const paid = f.rows.filter((r) => PAID.has(r.how) || r.how === "bank" || (r.how === "failed" && r.paid_at !== null));
  return row.cents !== null && paid.every((r) => r === row || (r.cents !== null && r.currency === row.currency && r.cents < row.cents!));
}
/** How tall each invoice is drawn: the root of its share of the largest in its own currency, 0 to 1. */
export function tallOf(rows: readonly KeepRow[]): number[] {
  const most = new Map<string, number>();
  for (const r of rows) if (r.cents !== null) most.set(r.currency, Math.max(1, most.get(r.currency) ?? 0, r.cents));
  return rows.map((r) => (r.cents === null ? 0 : Math.sqrt(r.cents / most.get(r.currency)!)));
}
const ms = (a: string | null, b: string | null) => (a && b ? Date.parse(b) - Date.parse(a) : 0);
/** The longest hold for nothing, first. */
export const heldLongest = (f: KeepFacts): KeepRow[] => [...f.for_nothing].sort((a, b) => ms(b.received_at, b.let_go_at) - ms(a.received_at, a.let_go_at));

/** At most three, in the order they happened: only what the rows hold, so a quiet month has fewer. */
export function momentsOf(f: KeepFacts): Moment[] {
  const out: Moment[] = [], stops = f.rows.filter((r) => r.how === "stopped"), first = stops.find((r) => r.account) ?? largest(stops);
  if (first) out.push({ kind: "stopped", row: first });
  const signed = largest(f.rows.filter((r) => PAID.has(r.how) && r.decided?.by === "person"));
  if (signed) out.push({ kind: "signed", row: signed });
  // Hidden text is meant for a machine that reads, so it is told before a double bill, however small.
  const others = stops.filter((r) => r !== first && r.code !== first?.code), second = others.find((r) => r.code === "hidden_text") ?? largest(others);
  if (second) out.push({ kind: "stopped", row: second });
  const many = f.for_nothing.length * 4 >= f.all.n, days = new Map<string, KeepRow[]>();
  const wrong = heldLongest(f).find((r) => r.let_go_at !== null);
  if (wrong && many && wrong !== signed) out.splice(2, 0, { kind: "for_nothing", row: wrong });
  for (const r of f.rows) if (r.how === "alone" && r.paid_at && !r.bounced) { const d = localDay(r.paid_at); days.set(d, [...(days.get(d) ?? []), r]); }
  const busy = [...days].sort((a, b) => b[1].length - a[1].length || (a[0] < b[0] ? -1 : 1))[0];
  if (busy && busy[1].length >= 3) out.push({ kind: "busy", day: busy[0], rows: busy[1] });
  const at = (m: Moment) => (m.kind === "busy" ? m.day : m.row.received_at);
  return out.slice(0, 3).sort((a, b) => (at(a) < at(b) ? -1 : 1));
}

// ---- One bill in the books --------------------------------------------------------------------------------------------

export interface BookLine { account: string; currency: string; debit: number; credit: number; vat_code: string | null }
export interface Booked { row: KeepRow; entries: { id: number; date: string; hash: string; lines: BookLine[] }[] }

/** Which of the invoices are where in the ledger. A bill that was booked and reversed since is no longer in it. */
export interface Shelf {
  /** Paid, with the bill and its payment: what an import has to come to. */ settled: Sum;
  /** Paid, and one of the two is not there. */ short: Sum;
  /** The bill only, and still owed. */ unpaid: Sum;
  /** The bill, while the company's own bank paid it: that payment is not in this ledger. */ bank: Sum;
  /** Sent, and no answer: it may have been paid, booked or not. In none of the others. */ unsure: Sum;
  /** Paid, and it came back: owed again. */ back: Sum;
  /** Booked once and taken back: turned down, or set aside. */ reversed: Sum;
  /** Never booked, not paid; how many of those a person turned down, and whether Purser's checks are why for all. */ unbooked: Sum & { down: number; held: boolean };
}
export interface Books { entries: number; example: Booked | null; /** Null when the ledger is longer than one read. */ shelf: Shelf | null }

/**
 * How many entries the ledger holds; the largest paid invoice that is booked twice in it (the bill, then its payment),
 * one with more than two lines before one without; and what is not in it. A bill's entry may have been posted again
 * under a new version of its key (src/ledger/feed.ts): the one that stands is the one that no other entry reverses.
 */
export async function bookedExample(db: TenantDb, f: KeepFacts): Promise<Books> {
  const entries = await db.count("ledger_entries"), Entry = z.object({ source_key: opt(z.string().max(300)), reverses: opt(z.number().int()) });
  const ledger = (await db.select<{ entry_id: number; entry_json: string }>("ledger_entries", {}, { order: ["entry_id"] })).map((e) => ({ id: e.entry_id, ...(Entry.safeParse(parseJson(e.entry_json)).data ?? {}) }));
  const undone = new Set(ledger.flatMap((e) => e.reverses ?? [])), billed = new Map<string, { id: number; stands: boolean }[]>(), kept = new Set(ledger.filter((e) => !e.reverses && !undone.has(e.id)).map((e) => e.id));
  for (const e of ledger) { const m = /^ap-accrual\|(.+?)(?:@v\d+)?$/.exec(e.source_key ?? ""); if (m) billed.set(m[1]!, [...(billed.get(m[1]!) ?? []), { id: e.id, stands: !undone.has(e.id) }]); }
  const bill = (r: KeepRow) => billed.get(r.copy?.id ?? r.id) ?? [], booked = await bookingsOf(db);
  const two = (r: KeepRow): number[] => { const b = bill(r).filter((x) => x.stands).at(-1)?.id, all = new Set(bill(r).map((x) => x.id)), pay = (booked[r.copy?.id ?? r.id] ?? []).find((x) => !all.has(x) && kept.has(x)); return b === undefined ? [] : pay === undefined ? [b] : [b, pay]; };
  const on = (keep: (r: KeepRow, n: number) => boolean) => f.rows.filter((r) => r.how !== "unsure" && keep(r, two(r).length)), out = (r: KeepRow) => r.how === "failed" && r.bounced?.kind === "returned";
  const never = on((r) => !PAID.has(r.how) && !bill(r).length);
  const shelf: Shelf | null = entries > PAGE ? null : {
    settled: sumOf(on((r, n) => (PAID.has(r.how) || r.how === "elsewhere") && n === 2)), short: sumOf(on((r, n) => PAID.has(r.how) && n < 2)),
    unpaid: sumOf(on((r, n) => !PAID.has(r.how) && r.how !== "bank" && !out(r) && n > 0 && !(r.how === "elsewhere" && n === 2))), bank: sumOf(on((r, n) => r.how === "bank" && n > 0)), back: sumOf(on((r, n) => out(r) && n > 0)), unsure: sumOf(f.rows.filter((r) => r.how === "unsure")),
    reversed: sumOf(on((r, n) => !PAID.has(r.how) && n === 0 && bill(r).length > 0)),
    unbooked: { ...sumOf(never), down: never.filter((r) => r.turned_down).length, held: never.every((r) => r.held || r.how === "checked") },
  };
  const both = f.rows.filter((r) => PAID.has(r.how) && r.cents !== null && two(r).length === 2), cur = mostly(both), twice = both.filter((r) => r.currency === cur).sort((a, b) => b.cents! - a.cents!).slice(0, 20);
  if (!twice.length) return { entries, example: null, shelf };
  const all = await db.select<{ entry_id: number; account: string; currency: string; debit_cents: number; credit_cents: number; vat_code: string | null }>("ledger_lines", { entry_id: { in: twice.flatMap(two) } }, { order: ["entry_id", "line_no"] });
  const row = twice.find((r) => all.filter((l) => l.entry_id === two(r)[0]).length > 2) ?? twice[0]!, ids = two(row);
  const heads = await db.select<{ entry_id: number; posting_date: string; entry_hash: string }>("ledger_entries", { entry_id: { in: ids } }, { order: ["entry_id"] });
  return { entries, shelf, example: { row, entries: heads.map((e) => ({ id: e.entry_id, date: e.posting_date, hash: e.entry_hash, lines: all.filter((l) => l.entry_id === e.entry_id).map((l) => ({ account: l.account, currency: l.currency, debit: l.debit_cents, credit: l.credit_cents, vat_code: l.vat_code || null })) })) } };
}
