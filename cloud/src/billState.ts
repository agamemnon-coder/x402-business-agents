// Which payment requests of an invoice may have paid it, or may still pay it: read from EVERY request of that invoice in the
// company's own copy of the record, not only from its newest one (24 Dec 2026, money-path review). The one answer behind
// "not paid" and "waits for a signature": the page's head line and thread, the invoices' list (GET /v1/invoices, `unsettled`)
// and the first screen's record (./portalHome.ts) all read it. Empty: every request is known, and none of them is at the
// bank, sent, without an answer, or in a file for the company's own bank. It only reads, and decides nothing about paying:
// the engine's own guard does that.
import type { TenantDb } from "./tenant.js";

/** The engine's own words (src/policy/blocked.ts), written here again as the routes hold none of its code; test/bill-unsettled.test.ts holds the two together. */
export const BLOCKED_EVENT = "execution.blocked", LOOKUP_CLEAR_EVENT = "execution.lookup_clear";
export const ANOTHER_PAYMENT = ["already_paid", "payout_underway", "filed_at_own_bank", "paid_before_restore"] as const;

/** out: its payout is at the bank, sent or paid, or in a file for the company's own bank that a person took. sent: it began, and no
 *  record says that nothing of it is out. another: a check found another payment of the invoice.
 *  unread: the record says nothing of this request. */
export interface Unsettled { proposal_id: string; why: "out" | "sent" | "another" | "unread" }
export interface Bill { id: string; status: string; proposal_id: string | null }

const obj = (raw: string): Record<string, unknown> => { try { const v = JSON.parse(raw) as unknown; return v && typeof v === "object" ? (v as Record<string, unknown>) : {}; } catch { return {}; } };
/** A payout that ended with nothing out (the payments' status, in small letters). Any other status is out, or not known. */
const OVER: ReadonlySet<string> = new Set(["failed", "cancelled", "refused"]);
/** A payout the bank has (src/airwallex/port.ts TransferStatus). One without an answer (submitting) is not known to be there. */
const AT_BANK: ReadonlySet<string> = new Set(["in_approval", "scheduled", "overdue", "processing", "sent", "paid"]);
/** What became of a file for the company's own bank: taken, or seen on its statement, and what took that back. The last one counts. */
const TAKEN = ["bank_file.downloaded", "bank_statement.pending", "bank_statement.booked"], CLEARED = "bank_statement.check_cleared", RETURNED = "bank_statement.returned";
const FOUND: ReadonlySet<string> = new Set(ANOTHER_PAYMENT);
interface Row { seq: number; event: string; subject: string; payload_json: string }
interface Request { read: boolean; began: number; closed: number; batch: string | null; found: { check: string; reason: string }[] }

/** Rows about many ids, some at a time: D1 takes at most 100 values in one query. */
export async function ofMany<T>(ids: readonly string[], read: (some: { in: string[] }) => Promise<T[]>): Promise<T[]> {
  const out: T[] = []; for (let i = 0; i < ids.length; i += 60) out.push(...await read({ in: ids.slice(i, i + 60) }));
  return out;
}

export async function unsettledOf(db: TenantDb, bills: readonly Bill[]): Promise<Map<string, Unsettled[]>> {
  const requests = new Map<string, Map<string, Request>>(), bill = new Map(bills.map((b) => [b.id, b])), owners = new Map<string, Request[]>();
  const add = (b: string, pid: string): void => { const m = requests.get(b)!; if (m.has(pid)) return;
    const r: Request = { read: false, began: 0, closed: 0, batch: null, found: [] }; m.set(pid, r); owners.set(pid, [...(owners.get(pid) ?? []), r]); };
  for (const b of bills) { requests.set(b.id, new Map()); if (b.proposal_id) add(b.id, b.proposal_id); }
  // The invoice's own moves name each request it was filed under, and when the engine took it back with nothing out.
  for (const r of await ofMany([...bill.keys()], (subject) => db.select<Row>("audit_rows", { event: "ap.status", subject }, { order: ["seq"] }))) {
    const p = obj(r.payload_json), m = requests.get(r.subject)!;
    if (typeof p.proposal_id === "string") add(r.subject, p.proposal_id);
    // src/ap/pay.ts syncPayments gives it back only when no payout of that request is open: ready, or held without it.
    if (p.to === "ready" || p.from === "waiting_cfo" && p.to === "needs_review") for (const [pid, q] of m) if (p.to === "ready" || pid !== bill.get(r.subject)!.proposal_id) q.closed = r.seq;
  }
  const read = (r: Row, qs: readonly Request[]): void => { const p = obj(r.payload_json); for (const q of qs) {
    if (r.event === "proposal.executing" || r.event === "proposal.executed") { q.began = Math.max(q.began, r.seq); if (r.event === "proposal.executing") q.found = []; }
    else if (r.event === BLOCKED_EVENT) { const check = String(p.check ?? ""); if (FOUND.has(check)) q.found.push({ check, reason: String(p.reason ?? "") }); }
    else if (r.event === LOOKUP_CLEAR_EVENT) { const ends = Array.isArray(p.ends) ? p.ends as unknown[] : [];
      q.found = q.found.filter((f) => !ends.some((e) => e === f.check || !!e && typeof e === "object" && (e as { check?: unknown }).check === f.check && String((e as { reason?: unknown }).reason).slice(0, 400) === f.reason)); }
    else if (r.event === "proposal.approved") { const b = p.batch && typeof p.batch === "object" ? (p.batch as { id?: unknown }).id : null; if (typeof b === "string") q.batch = b; }
  } };
  const events = ["proposal.created", "proposal.approved", "proposal.executing", "proposal.executed", BLOCKED_EVENT, LOOKUP_CLEAR_EVENT];
  const of = (ids: string[], event: string[]) => ofMany(ids, (subject) => db.select<Row>("audit_rows", { event: { in: event }, subject }, { order: ["seq"] }));
  for (const r of await of([...owners.keys()], events)) { const qs = owners.get(r.subject)!; for (const q of qs) q.read = true; read(r, qs); }
  // A line of a signed batch is stopped with its batch, whose rows carry the batch's own id.
  const lines = new Map<string, Request[]>(); for (const qs of owners.values()) for (const q of qs) if (q.batch) lines.set(q.batch, [...(lines.get(q.batch) ?? []), q]);
  for (const r of await of([...lines.keys()], [BLOCKED_EVENT, LOOKUP_CLEAR_EVENT])) read(r, lines.get(r.subject)!);

  // Every payout of these invoices, and the request each belongs to (the register names it).
  const pays = await ofMany([...bill.keys()], (invoice_id) => db.select<{ id: string; invoice_id: string; status: string }>("payments", { invoice_id }));
  const named = new Map((await ofMany(pays.map((p) => `transfer:${p.id}`), (id) => db.select<{ id: string; body_json: string }>("transactions", { id }))).map((t) => [t.id, (obj(t.body_json).approval as { proposal_id?: unknown } | undefined)?.proposal_id]));
  // A file's rows carry its request id; what a person said the bank did with it, the request's own.
  const filed = pays.filter((p) => p.status.toLowerCase() === "filed"), took = new Map<string, boolean>();
  const reqOf = (p: { id: string; invoice_id: string }): string => { const q = named.get(`transfer:${p.id}`); return typeof q === "string" ? q : bill.get(p.invoice_id)!.proposal_id ?? p.id; };
  if (filed.length) for (const r of (await of([...new Set(filed.flatMap((p) => [p.id, reqOf(p)]))], [...TAKEN, CLEARED, RETURNED])).sort((a, b) => a.seq - b.seq)) for (const p of filed) if (r.subject === p.id || r.subject === reqOf(p)) took.set(p.id, r.event === CLEARED ? obj(r.payload_json).answer === "paid" : r.event !== RETURNED);
  const out = new Map<string, Unsettled[]>();
  for (const b of bills) {
    const rows = pays.filter((p) => p.invoice_id === b.id).map((p) => ({ over: OVER.has(p.status.toLowerCase()), known: AT_BANK.has(p.status.toLowerCase()) || took.get(p.id) === true, q: reqOf(p) })), list: Unsettled[] = [];
    const m = requests.get(b.id)!;
    for (const [proposal_id, q] of m) {
      const mine = rows.filter((r) => r.q === proposal_id);
      const why = mine.some((r) => r.known) ? "out" : mine.some((r) => !r.over) || q.began > q.closed && !mine.length ? "sent" : q.found.length ? "another" : q.read || mine.length ? null : "unread";
      if (why) list.push({ proposal_id, why });
    }
    // A payout of a request that this invoice's own moves do not name.
    for (const r of rows) if (!r.over && !m.has(r.q) && !list.some((x) => x.proposal_id === r.q)) list.push({ proposal_id: r.q, why: r.known ? "out" : "sent" });
    out.set(b.id, list);
  }
  return out;
}

/** Whether a payment of a ready invoice may be out: a request of it that did not end, or a line on the bank's statement that looks like it. The one rule behind the payment day, a batch and Home's count. */
const outOrNot = (i: { status?: unknown; unmatched_lines?: unknown }, unsettled: readonly unknown[] | undefined): boolean => i.status === "ready" && (!!unsettled?.length || Array.isArray(i.unmatched_lines) && i.unmatched_lines.length > 0);

/** Invoices as the API answers them, each that is not paid with `unsettled`: of a paid one nobody asks it. And `may_be_out` on a ready one that may be paid already: Home counts it under no "ready to pay". */
export async function withUnsettled<T extends { id: string }>(db: TenantDb, items: readonly T[]): Promise<(T & { unsettled?: Unsettled[]; may_be_out?: true })[]> {
  const of = (i: T) => i as T & { status?: unknown; proposal_id?: unknown; unmatched_lines?: unknown };
  const at = await unsettledOf(db, items.filter((i) => of(i).status !== "paid").map((i) => ({ id: i.id, status: String(of(i).status ?? ""), proposal_id: typeof of(i).proposal_id === "string" ? of(i).proposal_id as string : null })));
  return items.map((i) => { const u = at.get(i.id); return u ? { ...i, unsettled: u, ...(outOrNot(of(i), u) ? { may_be_out: true as const } : {}) } : i; });
}

/** Of these invoices, those of which a payment may be out though they are not paid in the record: nobody asks for another one before a person looked at the bank. */
export async function maybePaid(db: TenantDb, bills: readonly Bill[]): Promise<Set<string>> {
  return new Set([...await unsettledOf(db, bills)].filter(([, u]) => u.length).map(([id]) => id));
}
/**
 * Of these invoices of the engine, the ready ones of which a payment may be out: by the company's own copy (maybePaid), or because a line on
 * the bank's statement looks like it (`unmatched_lines`). The one answer to "may it go into a batch": the payment day gives these no box
 * (./payday.ts) and POST /v1/engine/batch leaves them out. Asked once for a whole list.
 */
export async function mayBeOut(db: TenantDb, all: readonly { id: string; status: string; proposal?: { id: string } | null; unmatched_lines?: readonly unknown[] }[]): Promise<Set<string>> {
  const ready = all.filter((i) => i.status === "ready"), open = await unsettledOf(db, ready.map((i) => ({ id: i.id, status: i.status, proposal_id: i.proposal?.id ?? null })));
  return new Set(ready.filter((i) => outOrNot(i, open.get(i.id))).map((i) => i.id));
}
/** Why such an invoice is left out of a batch: the words of the page, too. */
export const MAYBE_PAID = "it may have been paid already: look at your bank first";

/** What a page says beside the button that signs `proposalId`: another request of the invoice is known to be out, or nobody knows.
 *  Its own request, while it waits for a signature, has not begun: a record that says it did (a ledger that came back from an
 *  earlier copy) is not known either. That nobody has read of it yet is only that it was just filed. */
export type Earlier = "out" | "unknown";
export function earlierOf(unsettled: readonly Unsettled[], proposalId: string): Earlier | null {
  if (unsettled.some((u) => u.why === "out" && u.proposal_id !== proposalId)) return "out";
  return unsettled.some((u) => u.why !== "unread" || u.proposal_id !== proposalId) ? "unknown" : null;
}

/** The kinds that pay an invoice; a batch holds only these. */
const PAYS_INVOICE: ReadonlySet<string> = new Set(["invoice_payment", "supplier_payment", "bank_file_payment", "payment_batch"]);
export interface Signable { id: string; kind: string; status: string; batch_card?: { lines: readonly { id: string }[] } }
export interface BillsAsked { ids: string[]; at: Map<string, string>; done: Set<string> }
type Known = () => Promise<readonly { id: string; proposal?: { id: string } | null }[]>;
/** The invoice of each request in a proposal that waits, by the request's id, and those that are paid or in a file in the company's copy. Null: it pays no invoice, or waits no more. */
export async function billsAsked(db: TenantDb, p: Signable, engine: Known): Promise<BillsAsked | null> {
  if (p.status !== "PENDING_APPROVAL" || !PAYS_INVOICE.has(p.kind)) return null;
  const ids = p.batch_card ? p.batch_card.lines.map((l) => l.id) : [p.id], at = new Map<string, string>(), done = new Set<string>();
  const named = async (status: string[]): Promise<void> => { for (const i of await db.select<{ id: string; status: string; body_json: string }>("invoices", { status: { in: status } })) {
    const q = obj(i.body_json).proposal_id; if (typeof q === "string" && ids.includes(q)) { at.set(q, i.id); if (i.status !== "waiting_cfo") done.add(q); } } };
  await named(["waiting_cfo"]); if (at.size < ids.length) await named(["paid", "bank_file"]);
  if (at.size < ids.length) for (const i of await engine()) if (i.proposal && ids.includes(i.proposal.id)) at.set(i.proposal.id, i.id);
  return { ids, at, done };
}

/** A proposal that waits for a signature, with `earlier` for its invoice, or for the invoice of each line of a batch. `engine`: the
 *  engine's own invoices, asked only for one filed so lately that the company's copy does not name it yet. An invoice that is
 *  paid or in a file in that copy, or that nobody names, is not known. Display only: the engine decides. `had`: the invoices, where the caller read them already. */
export async function withEarlier<T extends Signable>(db: TenantDb, p: T, engine: Known, had?: BillsAsked): Promise<T & { earlier?: { proposal_id: string; state: Earlier }[] }> {
  const asked = had ?? await billsAsked(db, p, engine); if (!asked) return p;
  const { ids, at, done } = asked;
  const open = await unsettledOf(db, [...at].map(([proposal_id, id]) => ({ id, status: "waiting_cfo", proposal_id })));
  const earlier = ids.flatMap((proposal_id) => { const id = at.get(proposal_id), state = (id ? earlierOf(open.get(id)!, proposal_id) : "unknown") ?? (done.has(proposal_id) ? "unknown" : null); return state ? [{ proposal_id, state }] : []; });
  return earlier.length ? { ...p, earlier } : p;
}
