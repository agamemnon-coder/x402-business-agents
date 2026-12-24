// What a pilot leaves on the desk of a director who never opened the portal (24 Dec 2026): the facts behind the report
// (./keepsReport.ts) and the accountant's page (./keepsAccountant.ts). Every figure is counted here, from the company's
// own rows, and nowhere else; a figure no row holds is null, and the pages leave it out.
//
//   alone     paid with nobody touching it (the audit log's proposal.within_limit)
//   signed    paid after a person signed, and never held
//   cleared   paid after Purser held it and a person let it go: held, and it was fine
//   unsaid    paid, and the log read here does not say who decided: said so, never credited to anybody
//   bank      a file for the company's own bank, and that bank paid it (src/payouts/ownBank.ts)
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
// Each invoice is in exactly one of them, so the lines add up to what came in. The company's own invoices only; when it
// sent none, the practice ones Purser made, and the pages say so. Reads only, through the tenant-scoped data layer
// (./tenant.ts; invariant 4). What a supplier or a model wrote is data, parsed with zod (invariant 6).
import { z } from "zod";
import { bookingsOf } from "./consoleData.js";
import { amountCents, fraudFigures, heldByChecks, holdingFindings, loadInvoices, parseJson, STOP_CODES, type Invoice } from "./pilotFigures.js";
import { localDay } from "./localDay.js";
import { ON_ITS_WAY, paymentStands, type Stand } from "./portalHome.js";
import { readTold, type TimeTold } from "./savings.js";
import type { Sql } from "./store.js";
import type { TenantDb, Where } from "./tenant.js";

export const HOWS = ["alone", "signed", "cleared", "unsaid", "bank", "failed", "way", "stopped", "refused", "aside", "waiting", "checked", "open"] as const;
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
  /** Its payment was within the limit to pay alone. */ alone: boolean;
  /** A payment of it asked for a person's signature, whatever the answer. */ signature: boolean;
  /** It went in a file for the company's own bank: no test account was paid. */ own_bank: boolean;
  /** Decided, and where its payment stands since (how "way" or "waiting"). */ stand: Stand | "bank_check" | null;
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
const Why = z.object({ approval: opt(z.object({ at: Day, by: z.string().max(200), method: z.string().max(40), decision: opt(z.string().max(20)), terms_sha256: opt(Hash) })) });
const Moved = z.object({ from: opt(z.string().max(40)), to: opt(z.string().max(40)), proposal_id: opt(Id) }), Outcome = z.object({ outcome: opt(z.string().max(20)) });
const By = z.object({ by: z.string().max(200) });
const Codes = z.object({ codes: opt(z.array(z.string().max(40)).max(50)), findings: opt(z.array(z.string().max(40)).max(50)) });

/** The gravest reason first: what a director should hear about. */
const GRAVE: readonly string[] = ["bank_details_changed", "possible_fraud", "duplicate", "possible_duplicate", ...STOP_CODES];
const gravest = (codes: readonly string[]): string | null => GRAVE.find((c) => codes.includes(c)) ?? codes.find(Boolean) ?? null;
const four = (s: string | null | undefined) => /\.\.\.\s?([A-Z0-9]{4})\b/.exec(s ?? "")?.[1] ?? null;

interface Audit { seq: number; ts: string; actor: string; event: string; subject: string | null; payload_json: string }
const LET_GO = ["ap.hold_cleared", "ap.duplicate_cleared", "ap.clone_released", "ap.words_released"] as const;
const READ = [...LET_GO, "ap.hold_clearance_ended", "ap.corrected", "proposal.created", "proposal.within_limit", "proposal.approved", "payment.rationale", "ap.practice_copy", "ap.status", "ap.superseded", "ap.withdrawn"] as const;
/** The codes a person answered by letting go: those the row names, or the only ones that act is about. */
const DOUBLE = ["duplicate", "possible_duplicate"];
function answeredBy(a: Audit): string[] {
  if (a.event === "ap.duplicate_cleared" || a.event === "ap.clone_released") return DOUBLE;
  const c = Codes.safeParse(parseJson(a.payload_json)).data;
  return c?.codes ?? c?.findings ?? [];
}

/** A read takes 1,000 rows at most (./tenant.ts): the logs are read to their end, a page at a time. */
const PAGE = 1000;
async function allRows<T>(db: TenantDb, table: "audit_rows", key: "seq", where: Where): Promise<T[]> {
  const out: T[] = [];
  for (let after = -1; ;) {
    const rows = await db.select<T & Record<string, unknown>>(table, { ...where, [key]: { op: ">", v: after } }, { order: [key], limit: PAGE });
    out.push(...rows);
    if (rows.length < PAGE) return out;
    after = Number(rows[rows.length - 1]![key]);
  }
}

const none = (): Sum => ({ n: 0, cents: {}, unread: 0 });
export function sumOf(rows: readonly Pick<KeepRow, "cents" | "currency">[]): Sum {
  const s = none();
  for (const r of rows) { s.n++; if (r.cents === null) s.unread++; else s.cents[r.currency] = (s.cents[r.currency] ?? 0) + r.cents; }
  return s;
}

/** The pilot's own rule, not something wrong with the invoice: it names an account that is not a test account. */
const REAL = "sandbox_real_iban";
/** The invoice as its checks see it without that rule: ready when nothing else held it. */
function withoutRule(i: Invoice): Invoice {
  if (i.status === "paid" || i.status === "rejected" || !i.findings.some((f) => f.code === REAL)) return i;
  const rest = { ...i, status: "ready", findings: i.findings.filter((f) => f.code !== REAL) };
  return holdingFindings(rest).length ? { ...rest, status: "needs_review" } : rest;
}
/** Its stop findings that nobody answered: none that a person let go. */
const stopsLeft = (b: z.infer<typeof Body> | null | undefined, answered: ReadonlySet<string>) =>
  [...new Set((b?.findings ?? []).filter((x) => (STOP_CODES as readonly string[]).includes(x.code) && x.code !== REAL && !x.cleared && (HOLDS.has(x.level ?? "") || !answered.has(x.code))).map((x) => x.code))];
const HOLDS: ReadonlySet<string> = new Set(["block", "review", "wait"]);
/** On its way to be paid, or paid: what its practice copy has to be for the copy to speak for it. */
const MOVING: readonly string[] = ["paid", "waiting_cfo", "bank_file"];

export async function keepFacts(db: TenantDb, sql: Sql, now: Date): Promise<KeepFacts> {
  const { invoices: all, partial } = await loadInvoices(db, sql);
  const bodies = new Map(all.map((i) => [i.row.id, Body.safeParse(parseJson(i.row.body_json)).data ?? null]));
  const isCredit = (i: Invoice) => bodies.get(i.row.id)?.doc_kind === "credit_note", bills = all.filter((i) => !isCredit(i));
  const own = bills.filter((i) => i.group === "yours"), basis = own.length ? "yours" : "practice", invoices = own.length ? own : bills;
  const audit = await allRows<Audit>(db, "audit_rows", "seq", { event: { in: [...READ] } });
  /** Every row of an event about a subject, in the log's order. */
  const rowsOf = new Map<string, Audit[]>();
  for (const a of audit) if (a.subject) { const k = `${a.event} ${a.subject}`, l = rowsOf.get(k); if (l) l.push(a); else rowsOf.set(k, [a]); }
  const each = (event: string, subject: string | null | undefined) => (subject ? rowsOf.get(`${event} ${subject}`) ?? [] : []), of = (event: string, subject: string | null | undefined) => each(event, subject).at(-1);
  const moves = (id: string) => each("ap.status", id).map((a) => ({ a, m: Moved.safeParse(parseJson(a.payload_json)).data }));
  /** An invoice's practice copies, and what they were made of. */
  const byId = new Map(all.map((i) => [i.row.id, i])), copies = new Map<string, Invoice[]>();
  for (const a of audit) if (a.event === "ap.practice_copy" && a.subject) { const x = z.object({ of: Id }).safeParse(parseJson(a.payload_json)), c = byId.get(a.subject); if (x.success && c) copies.set(x.data.of, [...(copies.get(x.data.of) ?? []), c]); }
  const known = new Map(invoices.map((i) => [i.row.id, i]));
  const stands = await paymentStands(db, all.filter((i) => i.status === "waiting_cfo" && !bodies.get(i.row.id)?.own_bank).map((i) => i.row));

  /** Whether a payment of this invoice failed after it was sent, or came back; the last time it did. */
  const bouncedOf = (i: Invoice): KeepRow["bounced"] => {
    const b = bodies.get(i.row.id), bank = b?.own_bank;
    if (i.status !== "paid" && bank && (bank.state === "returned" || bank.state === "unpaid")) return { kind: bank.state === "returned" ? "returned" : "failed", at: bank.on ?? null };
    // The executor alone takes a payment out of "paid", or out of "waiting" to a person (src/ap/pay.ts).
    const back = moves(i.row.id).filter(({ a, m }) => m?.to !== "paid" && (m?.from === "paid" || (a.actor === "awx-executor" && m?.to === "needs_review"))).at(-1);
    if (back) return { kind: back.m?.from === "paid" ? "returned" : "failed", at: back.a.ts };
    if (i.status !== "paid" && b?.paid_at) return { kind: "returned", at: null };
    const lost = each("payment.rationale", i.body?.proposal_id).filter((a) => Outcome.safeParse(parseJson(a.payload_json)).data?.outcome === "failed").at(-1);
    return lost ? { kind: "failed", at: lost.ts } : null;
  };
  /** The last word on this payment is that it failed: no new one was asked for since. */
  const failedNow = (i: Invoice, bounced: KeepRow["bounced"]): boolean => {
    if (!bounced || i.status === "paid") return false;
    const bank = bodies.get(i.row.id)?.own_bank?.state;
    if (bank) return bank === "returned" || bank === "unpaid";
    return i.status !== "waiting_cfo" || Outcome.safeParse(parseJson(of("payment.rationale", i.body?.proposal_id)?.payload_json ?? "")).data?.outcome === "failed";
  };
  /** By the log, a person turned it down: not a reset, and not negotiated terms that took its place. */
  const byPerson = (id: string) => { const x = moves(id).filter(({ m }) => m?.to === "rejected").at(-1); return x?.a.actor === "human" && !of("ap.superseded", id) && !of("ap.withdrawn", id); };
  /** What a person let go on it, in order, as far as it stands. */
  const letGoes = (ids: readonly string[]) => ids.flatMap((id) => { const again = of("ap.hold_clearance_ended", id); return LET_GO.flatMap((e) => each(e, id)).filter((a) => a.event !== "ap.hold_cleared" || !again || again.seq < a.seq); }).sort((x, y) => x.seq - y.seq);

  const rows = invoices.map((i): KeepRow => {
    const made = copies.get(i.row.id) ?? [], copy = i.status === "paid" ? null : made.find((x) => x.status === "paid") ?? made.find((x) => MOVING.includes(x.status)) ?? made.find((x) => bouncedOf(x)) ?? null;
    const seen = copy ?? withoutRule(i), id = seen.row.id, p = seen.body?.proposal_id ?? null, b = bodies.get(i.row.id), at = bodies.get(id), ids = copy ? [i.row.id, id] : [i.row.id];
    const real = i.findings.some((f) => f.code === REAL), limitRow = of("proposal.within_limit", p), paid = seen.status === "paid", bank = at?.own_bank?.state;
    const bounced = [seen, ...made.filter((x) => x !== seen)].map(bouncedOf).find((x) => x !== null) ?? null, failed = failedNow(seen, bouncedOf(seen));
    // A let-go answers only the codes it was about, and it is over once something holds the invoice again.
    const holds = !paid && (failed ? holdingFindings(seen).length > 0 : heldByChecks(seen)), goes = letGoes(ids), go = holds ? null : goes.at(-1) ?? null, answered = new Set(goes.flatMap(answeredBy)), left = stopsLeft(at, answered);
    const rejected = seen.status === "rejected", down = rejected && byPerson(id), stand = seen.status === "waiting_cfo" && !bank ? stands.get(id)?.stand ?? null : null;
    const why = Why.safeParse(parseJson(of("payment.rationale", p)?.payload_json ?? "")).data?.approval ?? null, approved = Boolean(of("proposal.approved", p));
    const how: How = paid ? (go || heldByChecks(seen) ? "cleared" : limitRow ? "alone" : approved || (why && why.method !== "policy") ? "signed" : "unsaid")
      : failed ? "failed" : bank === "booked" || bank === "confirmed" ? "bank" : bank === "check" ? "waiting" : bank ? "way" : stand && ON_ITS_WAY.has(stand) ? "way"
      : holds && left.length ? "stopped" : rejected ? (down ? "refused" : "aside") : holds || seen.status === "waiting_cfo" ? "waiting" : real ? "checked" : "open";
    const found = (at?.findings ?? []).filter((x) => go || (!x.cleared && !(answered.has(x.code) && !HOLDS.has(x.level ?? "")))), signal = found.flatMap((x) => x.signals ?? []).find((s) => four(s.asked) && four(s.on_file));
    const code = go ? (DOUBLE.every((x) => answeredBy(go).includes(x)) ? "possible_duplicate" : gravest(answeredBy(go))) : signal ? "bank_details_changed" : gravest([...left, ...holdingFindings(seen).map((x) => x.code)]);
    const twin = known.get(found.map((x) => x.of ?? x.twin_of).find((x) => x && x !== i.row.id && known.has(x)) ?? "");
    const said = PAID.has(how) || how === "failed" ? why : null;
    const cents = /^[A-Z]{3}$/.test(i.row.currency) ? amountCents(i.row.total) : null;
    const asked = moves(id).filter(({ m }) => m?.to === "waiting_cfo").map(({ m }) => m!.proposal_id);
    return {
      id: i.row.id, supplier: i.row.vendor, invoice_no: i.row.invoice_no, currency: i.row.currency, cents, received_at: i.row.received_at, due_date: b?.due_date ?? null, issue_date: b?.issue_date?.slice(0, 10) ?? null,
      paid_at: PAID.has(how) || how === "failed" ? at?.paid_at ?? null : null, how, code: how === "failed" ? null : code, account: signal ? { asked: four(signal.asked)!, on_file: four(signal.on_file)! } : null,
      copy_of: twin ? { invoice_no: twin.row.invoice_no, paid_at: twin.status === "paid" ? bodies.get(twin.row.id)?.paid_at ?? null : null } : null,
      let_go_at: go?.ts ?? null, let_go_by: go ? By.safeParse(parseJson(go.payload_json)).data?.by ?? null : null, turned_down: down, held: holds || goes.length > 0 || (paid && heldByChecks(seen)),
      alone: Boolean(limitRow), signature: approved || [p, ...asked].some((x) => x && of("proposal.created", x) && !of("proposal.within_limit", x)), own_bank: bank !== undefined && bank !== null, stand: bank === "check" ? "bank_check" : stand, bounced,
      copy: copy ? { id: copy.row.id, invoice_no: copy.row.invoice_no } : null, proposal: p, asked_at: of("proposal.created", p)?.ts ?? null,
      decided: said ? { by: said.method === "policy" ? "code" : "person", name: said.by, method: said.method, at: said.at, limit: said.method === "policy" && limitRow ? Limit.safeParse(parseJson(limitRow.payload_json)).data?.limit ?? null : null } : null,
      terms_sha256: said?.terms_sha256 ?? null,
    };
  }).sort((a, b) => (a.received_at < b.received_at ? -1 : a.received_at > b.received_at ? 1 : a.id < b.id ? -1 : 1));

  const window = await sql.first<{ started_at: string; ends_at: string }>("SELECT started_at, ends_at FROM pilot_window WHERE tenant_id = ?", [db.tenantId]).catch(() => null);
  const iso = now.toISOString(), starts = [window?.started_at, rows[0]?.received_at].filter((x) => x !== undefined).sort();
  const fraud = await fraudFigures(sql, db.tenantId, all, null), paidRows = rows.filter((r) => PAID.has(r.how));
  /** Where each planted case ended, by the log: one that was sent and came back got past the checks, whatever holds it now. */
  const cases = fraud.cases.map((x) => {
    const i = x.invoice_id ? byId.get(x.invoice_id) : undefined, back = i ? bouncedOf(i) : null, through = back !== null || x.outcome === "passed" || x.outcome === "paid" || x.outcome === "rejected";
    const let_go = through && i !== undefined && LET_GO.some((e) => each(e, i.row.id).length > 0);
    return { scenario: x.scenario, missed: through && !let_go, let_go, paid: x.outcome === "paid" || back?.kind === "returned", person: x.outcome === "rejected" && i !== undefined && byPerson(i.row.id), unknown: x.outcome === "not_in_records", idle: x.outcome === "no_original" };
  }), missed = cases.filter((x) => x.missed);
  return {
    company: (await sql.first<{ name: string }>("SELECT name FROM tenants WHERE id = ?", [db.tenantId]))?.name ?? "", as_of: iso,
    period: { from: starts[0] ?? iso, to: window && window.ends_at < iso ? window.ends_at : iso }, pilot_ends: window?.ends_at ?? null,
    basis, practice: basis === "yours" ? bills.length - own.length - [...copies].filter(([id]) => byId.get(id)?.group === "yours").reduce((a, [, c]) => a + c.length, 0) : 0, partial, told: await readTold(db), rows, all: sumOf(rows),
    by: Object.fromEntries(HOWS.map((h) => [h, sumOf(rows.filter((r) => r.how === h))])) as Record<How, Sum>,
    credits: sumOf(all.filter((i) => isCredit(i) && (basis === "practice" || i.group === "yours")).map((i) => ({ currency: i.row.currency, cents: /^[A-Z]{3}$/.test(i.row.currency) ? amountCents(i.row.total) : null }))),
    for_nothing: rows.filter((r) => r.how === "cleared" || (r.let_go_at !== null && !["stopped", "failed", "refused", "aside"].includes(r.how))),
    corrected: new Set(audit.filter((a) => a.event === "ap.corrected" && a.subject && known.has(a.subject)).map((a) => a.subject)).size,
    late: rows.filter(isLate).length, late_known: paidRows.every((r) => r.paid_at && r.due_date),
    planted: fraud.sent ? { sent: fraud.sent, missed: missed.map((x) => x.scenario), paid: missed.filter((x) => x.paid).length, person: missed.filter((x) => x.person && !x.paid).length, released: cases.filter((x) => x.let_go).length, unknown: cases.filter((x) => x.unknown).length, idle: cases.filter((x) => x.idle).length } : null,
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
  const on = (keep: (r: KeepRow, n: number) => boolean) => f.rows.filter((r) => keep(r, two(r).length)), out = (r: KeepRow) => r.how === "failed" && r.bounced?.kind === "returned";
  const never = on((r) => !PAID.has(r.how) && !bill(r).length);
  const shelf: Shelf | null = entries > PAGE ? null : {
    settled: sumOf(on((r, n) => PAID.has(r.how) && n === 2)), short: sumOf(on((r, n) => PAID.has(r.how) && n < 2)),
    unpaid: sumOf(on((r, n) => !PAID.has(r.how) && r.how !== "bank" && !out(r) && n > 0)), bank: sumOf(on((r, n) => r.how === "bank" && n > 0)), back: sumOf(on((r, n) => out(r) && n > 0)),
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
