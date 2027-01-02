// Which payment requests of an invoice may have paid it, or may still pay it: read from EVERY request of that invoice in the
// company's own copy of the record, not only from its newest one (24 Dec 2026, money-path review). The one answer behind
// "not paid" and "waits for a signature": the page's head line and thread, the invoices' list (GET /v1/invoices, `unsettled`)
// and the first screen's record (./portalHome.ts) all read it. Empty: every request is known, and none of them is at the
// bank, sent, without an answer, or in a file for the company's own bank. It only reads, and decides nothing about paying:
// the engine's own guard does that.
import type { TenantDb } from "./tenant.js";

/** The engine's own words (src/policy/blocked.ts), written here again as the routes hold none of its code; test/bill-unsettled.test.ts holds the two together. */
export const BLOCKED_EVENT = "execution.blocked", LOOKUP_CLEAR_EVENT = "execution.lookup_clear";
/** A ledger put back to an earlier copy: its host's own record says this request went to the bank, or, of one that waits for a signature, that its bill left in a file for the own bank (src/payouts/sentBeforeRestore.ts). */
export const SENT_BEFORE_RESTORE = "transfer.sent_before_restore", OUT_BEFORE_RESTORE = "payment.sent_before_restore";
export const ANOTHER_PAYMENT = ["already_paid", "payout_underway", "filed_at_own_bank", "paid_before_restore"] as const;

/** out: its payout is at the bank, sent or paid, or in a file for the company's own bank that a person took. sent: nothing on record
 *  proves that nothing of it is out (nothingOut). another: a check found another payment of the invoice; not said of one a person closed
 *  as paid another way, nor of one a person rejected over a payment that is on record itself: that answers it.
 *  unread: the record says nothing of this request. */
export interface Unsettled { proposal_id: string; why: "out" | "sent" | "another" | "unread" }
/** `rejected`: each payout of it that did not end stands rejected in Airwallex's own approval workflow. `odd`: the bank has something else under one than the ledger's row says ("conflict"), so it is not simply on its way. */
export interface Open extends Unsettled { rejected: boolean; odd: boolean }
export interface Bill { id: string; status: string; proposal_id: string | null }

const obj = (raw: string): Record<string, unknown> => { try { const v = JSON.parse(raw) as unknown; return v && typeof v === "object" ? (v as Record<string, unknown>) : {}; } catch { return {}; } };
/** A payout that ended with nothing out (the payments' status, in small letters). Any other status is out, or not known. */
const OVER: ReadonlySet<string> = new Set(["failed", "cancelled", "refused"]);
/** Stopped in Airwallex's own approval workflow (src/payouts/atBank.ts REFUSED_THERE): no money left, and a person there can still send it on. */
const REJECTED_THERE: ReadonlySet<string> = new Set(["approval_rejected", "approval_recalled", "approval_blocked"]);
/** A payout the bank has (src/airwallex/port.ts TransferStatus). One without an answer (submitting) is not known to be there. */
const AT_BANK: ReadonlySet<string> = new Set(["in_approval", "scheduled", "overdue", "processing", "sent", "paid"]);
/** What became of a file for the company's own bank: taken, or seen on its statement, and what took that back. The last one counts. */
const TAKEN = ["bank_file.downloaded", "bank_statement.pending", "bank_statement.booked"], CLEARED = "bank_statement.check_cleared", RETURNED = "bank_statement.returned";
/** What a check found that a person's no answers: the other payment stands on record by itself. That one was paid before a restore is on no other record. */
const ANSWERED: Readonly<Record<string, ReadonlySet<string>>> = { rejected: new Set(["already_paid", "payout_underway"]), paid_elsewhere: new Set(ANOTHER_PAYMENT) };
const FOUND: ReadonlySet<string> = new Set(ANOTHER_PAYMENT);
interface Row { seq: number; event: string; subject: string; payload_json: string }
interface Request { read: boolean; began: number; ended: number; closed: number; failedAtBank: number; /** Said to have left before this ledger was put back; to Airwallex under this request id, or, null, in a file for the own bank. */ restored: boolean; sentAs: string | null; batch: string | null; found: { check: string; reason: string }[] }

/**
 * What PROVES that nothing of a request is out. Only this: whatever is not here may have been paid.
 *   1. every payout of it that is on record ended with nothing out (OVER), and it was not begun again since;
 *   2. no payout of it is on record, and it never began; or the engine gave its invoice back after it began, which it does only when no
 *      payout of it is open; or the engine's own record of the payment says that the bank failed it.
 * And never where the host says that it went to the bank before this ledger was put back: only a payout with an outcome answers that. Where it
 * went to Airwallex, that may be the payout of a later request (`ended`): the request id comes from the bill, and the bank has one transfer under
 * it. Where it went out in a file for the own bank nothing on record answers it, also not that the request expired or was rejected since.
 * `payouts`: for each whether it ended with nothing out, and whether it has an outcome at all. A payout under which the bank holds something
 * else than its row says comes in as "conflict" (src/cloudsync/client.ts), and that is no end.
 */
function nothingOut(q: Request, payouts: readonly { over: boolean; answered: boolean }[], ended: (requestId: string) => boolean): boolean {
  if (q.restored && !(q.sentAs !== null && ended(q.sentAs)) && !payouts.some((p) => p.answered)) return false;
  const again = q.began > Math.max(q.ended, q.closed);
  if (payouts.length) return payouts.every((p) => p.over) && !again;
  return q.read && (q.began === 0 || q.closed > q.began || q.failedAtBank > q.began);
}

/** Rows about many ids, some at a time: D1 takes at most 100 values in one query. */
export async function ofMany<T>(ids: readonly string[], read: (some: { in: string[] }) => Promise<T[]>): Promise<T[]> {
  const out: T[] = []; for (let i = 0; i < ids.length; i += 60) out.push(...await read({ in: ids.slice(i, i + 60) }));
  return out;
}

/** The signed batch a payment was approved in, by its own row of the log. */
const batchOf = (r: { payload_json: string }): string | null => { const b = obj(r.payload_json).batch, id = b && typeof b === "object" ? (b as { id?: unknown }).id : null; return typeof id === "string" ? id : null; };

/** Rows of the log in its own order. Sorted here: asked for in that order, the database walks the company's whole log by its key instead of the few rows by their subject. */
export const bySeq = <T extends { seq: number }>(rows: T[]): T[] => rows.sort((a, b) => a.seq - b.seq);

export async function unsettledOf(db: TenantDb, bills: readonly Bill[]): Promise<Map<string, Unsettled[]>> {
  return new Map([...await openRequests(db, bills)].map(([id, l]) => [id, l.map(({ proposal_id, why }) => ({ proposal_id, why }))]));
}

/** The same, each with whether every payout of it that did not end stands rejected in Airwallex's own approval workflow (`rejected`): only then may "rejected there, not paid" be said of it. */
export async function openRequests(db: TenantDb, bills: readonly Bill[]): Promise<Map<string, Open[]>> {
  const requests = new Map<string, Map<string, Request>>(), bill = new Map(bills.map((b) => [b.id, b])), owners = new Map<string, Request[]>();
  const add = (b: string, pid: string): void => { const m = requests.get(b)!; if (m.has(pid)) return;
    const r: Request = { read: false, began: 0, ended: 0, closed: 0, failedAtBank: 0, restored: false, sentAs: null, batch: null, found: [] }; m.set(pid, r); owners.set(pid, [...(owners.get(pid) ?? []), r]); };
  for (const b of bills) { requests.set(b.id, new Map()); if (b.proposal_id) add(b.id, b.proposal_id); }
  // The invoice's own moves name each request it was filed under, and when the engine took it back with nothing out.
  for (const r of bySeq(await ofMany([...bill.keys()], (subject) => db.select<Row>("audit_rows", { event: "ap.status", subject })))) {
    const p = obj(r.payload_json), m = requests.get(r.subject)!;
    if (typeof p.proposal_id === "string") add(r.subject, p.proposal_id);
    // src/ap/pay.ts syncPayments gives it back only when no payout of that request is open: ready, or held without it.
    if (p.to === "ready" || p.from === "waiting_cfo" && p.to === "needs_review") for (const [pid, q] of m) if (p.to === "ready" || pid !== bill.get(r.subject)!.proposal_id) q.closed = r.seq;
  }
  const read = (r: Row, qs: readonly Request[]): void => { const p = obj(r.payload_json); for (const q of qs) {
    if (r.event === "proposal.executing" || r.event === "proposal.executed") { q.began = Math.max(q.began, r.seq); if (r.event === "proposal.executing") q.found = []; else q.ended = r.seq; }
    else if (r.event === "proposal.failed" || r.event === "proposal.needs_reapproval") q.ended = r.seq;
    else if (r.event === SENT_BEFORE_RESTORE || r.event === OUT_BEFORE_RESTORE) {
      // In a file once: whatever is known of a transfer since says nothing of that file.
      q.sentAs = (r.event === SENT_BEFORE_RESTORE || p.where === "airwallex") && typeof p.request_id === "string" && (!q.restored || q.sentAs !== null) ? p.request_id : null; q.restored = true;
    }
    else if (r.event === "payment.rationale") q.failedAtBank = p.outcome === "failed" ? r.seq : 0;
    else if (r.event === BLOCKED_EVENT) { const check = String(p.check ?? ""); if (FOUND.has(check)) q.found.push({ check, reason: String(p.reason ?? "") }); }
    else if (r.event === LOOKUP_CLEAR_EVENT) { const ends = Array.isArray(p.ends) ? p.ends as unknown[] : [];
      q.found = q.found.filter((f) => !ends.some((e) => e === f.check || !!e && typeof e === "object" && (e as { check?: unknown }).check === f.check && String((e as { reason?: unknown }).reason).slice(0, 400) === f.reason)); }
  } };
  const events = ["proposal.created", "proposal.approved", "proposal.executing", "proposal.executed", "proposal.failed", "proposal.needs_reapproval", "payment.rationale", SENT_BEFORE_RESTORE, OUT_BEFORE_RESTORE, BLOCKED_EVENT, LOOKUP_CLEAR_EVENT];
  const of = async (ids: string[], event: string[]) => bySeq(await ofMany(ids, (subject) => db.select<Row>("audit_rows", { event: { in: event }, subject })));
  const own = await of([...owners.keys()], events);
  for (const r of own) for (const q of owners.get(r.subject)!) { q.read = true; if (r.event === "proposal.approved") q.batch = batchOf(r) ?? q.batch; }
  // A line of a signed batch is stopped with its batch, whose rows carry the batch's own id. Both are read in the log's one order: a line that
  // went on, or was looked up, after its batch was stopped is stopped no more.
  const lines = new Map<string, Request[]>(); for (const qs of owners.values()) for (const q of qs) if (q.batch) lines.set(q.batch, [...(lines.get(q.batch) ?? []), q]);
  // A batch's id may be an invoice's own request too: then its rows are read for that one and for its lines, and a line takes only the stops.
  const stops = [BLOCKED_EVENT, LOOKUP_CLEAR_EVENT], more = await of([...lines.keys()].filter((id) => !owners.has(id)), stops);
  for (const r of bySeq([...own, ...more])) read(r, [...new Set([...(owners.get(r.subject) ?? []), ...(stops.includes(r.event) ? lines.get(r.subject) ?? [] : [])])]);

  // Every payout of these invoices, and the request each belongs to (the register names it).
  const pays = await ofMany([...bill.keys()], (invoice_id) => db.select<{ id: string; invoice_id: string; status: string; body_json: string }>("payments", { invoice_id }));
  const named = new Map((await ofMany(pays.map((p) => `transfer:${p.id}`), (id) => db.select<{ id: string; body_json: string }>("transactions", { id }))).map((t) => [t.id, (obj(t.body_json).approval as { proposal_id?: unknown } | undefined)?.proposal_id]));
  // A file's rows carry its request id; what a person said the bank did with it, the request's own.
  const filed = pays.filter((p) => p.status.toLowerCase() === "filed"), took = new Map<string, boolean>();
  /** One that this ledger has no row for (src/payouts/goesUpAs.ts) is of no request it has, and says nothing of any. */
  const reqOf = (p: { id: string; invoice_id: string; body_json: string }): string => { if (obj(p.body_json).unknown_to_ledger === true) return p.id; const q = named.get(`transfer:${p.id}`); return typeof q === "string" ? q : bill.get(p.invoice_id)!.proposal_id ?? p.id; };
  if (filed.length) for (const r of (await of([...new Set(filed.flatMap((p) => [p.id, reqOf(p)]))], [...TAKEN, CLEARED, RETURNED]))) for (const p of filed) if (r.subject === p.id || r.subject === reqOf(p)) took.set(p.id, r.event === CLEARED ? obj(r.payload_json).answer === "paid" : r.event !== RETURNED);
  const out = new Map<string, Open[]>();
  for (const b of bills) {
    const rows = pays.filter((p) => p.invoice_id === b.id).map((p) => ({ id: p.id, over: OVER.has(p.status.toLowerCase()), rejected: REJECTED_THERE.has(p.status.toLowerCase()), odd: p.status.toLowerCase() === "conflict", answered: p.status.toLowerCase() !== "submitting", known: AT_BANK.has(p.status.toLowerCase()) || took.get(p.id) === true, q: reqOf(p) })), list: Open[] = [];
    const m = requests.get(b.id)!;
    for (const [proposal_id, q] of m) {
      const mine = rows.filter((r) => r.q === proposal_id);
      const other = q.found.some((f) => !ANSWERED[b.status]?.has(f.check));
      const why = mine.some((r) => r.known) ? "out" : nothingOut(q, mine, (id) => rows.some((r) => r.id === id && r.over)) ? (other ? "another" : null) : mine.length || q.began || q.restored ? "sent" : other ? "another" : "unread";
      if (why) list.push({ proposal_id, why, rejected: mine.every((r) => r.over || r.rejected), odd: mine.some((r) => r.odd) });
    }
    // A payout of a request that this invoice's own moves do not name.
    for (const r of rows) if (!r.over && !m.has(r.q) && !list.some((x) => x.proposal_id === r.q)) list.push({ proposal_id: r.q, why: r.known ? "out" : "sent", rejected: false, odd: r.odd });
    out.set(b.id, list);
  }
  return out;
}

/** Whether what is left open of an invoice that does not wait for a signature means that a payment of it may be out, and nobody knows: all of it, but for the file for the company's own bank that it stands on, which says its own state. ./stands.ts asks this of every such invoice. */
export const leftOpen = (i: { status?: unknown; proposal_id?: unknown }, unsettled: readonly Unsettled[]): boolean => unsettled.some((x) => !(i.status === "bank_file" && x.proposal_id === i.proposal_id));
/** A line on the bank's statement that looks like a payment of it (src/payouts/unmatchedLines.ts). */
export const hasBankLine = (i: { unmatched_lines?: unknown }): boolean => Array.isArray(i.unmatched_lines) && i.unmatched_lines.length > 0;

/**
 * What the company's own bank said of an invoice that is not done yet: of the file it got (src/payouts/ownBank.ts), or with a line on its statement that looks
 * like a payment of it. booked and confirmed: that bank paid it. A line that asks for a look, one that is still on the statement after an owner said no,
 * or one nobody matched: it may have been paid, and nobody knows. returned: that bank sent the money back, and may have taken that back again since (./stands.ts sent_back). Null: nothing that changes where it stands.
 * The one rule for the tab in Teams, Excel, an AI client and Ask Purser.
 */
export type BankSaid = "paid" | "unsure" | "came_back";
export function bankSaid(i: { status?: unknown; own_bank?: unknown; unmatched_lines?: unknown }): BankSaid | null {
  if (i.status === "paid" || i.status === "paid_elsewhere" || i.status === "rejected") return null;
  const said = i.own_bank && typeof i.own_bank === "object" ? (i.own_bank as { state?: unknown }).state : null;
  if (said === "booked" || said === "confirmed") return "paid";
  if (said === "check" || said === "unpaid" || hasBankLine(i)) return "unsure";
  return said === "returned" ? "came_back" : null;
}

/** Invoices as the API answers them, each that is not paid with `unsettled`: of a paid one nobody asks it. And `may_be_out` on a ready one that may be paid already, by the same two questions as ./stands.ts mayBeOut: Home counts it under no "ready to pay". */
export async function withUnsettled<T extends { id: string }>(db: TenantDb, items: readonly T[]): Promise<(T & { unsettled?: Unsettled[]; may_be_out?: true })[]> {
  const of = (i: T) => i as T & { status?: unknown; proposal_id?: unknown; unmatched_lines?: unknown };
  const at = await unsettledOf(db, items.filter((i) => of(i).status !== "paid").map((i) => ({ id: i.id, status: String(of(i).status ?? ""), proposal_id: typeof of(i).proposal_id === "string" ? of(i).proposal_id as string : null })));
  return items.map((i) => { const u = at.get(i.id); return u ? { ...i, unsettled: u, ...(of(i).status === "ready" && (leftOpen(of(i), u) || hasBankLine(of(i))) ? { may_be_out: true as const } : {}) } : i; });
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
