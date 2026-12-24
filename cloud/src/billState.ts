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

/** sent: it began, and no record says that nothing of it is out. another: a check found another payment of the invoice.
 *  unread: the record says nothing of this request. */
export interface Unsettled { proposal_id: string; why: "sent" | "another" | "unread" }
export interface Bill { id: string; status: string; proposal_id: string | null }

const obj = (raw: string): Record<string, unknown> => { try { const v = JSON.parse(raw) as unknown; return v && typeof v === "object" ? (v as Record<string, unknown>) : {}; } catch { return {}; } };
/** A payout that ended with nothing out (the payments' status, in small letters). Any other status is out, or not known. */
const OVER: ReadonlySet<string> = new Set(["failed", "cancelled", "refused"]);
const FOUND: ReadonlySet<string> = new Set(ANOTHER_PAYMENT);
interface Row { seq: number; event: string; subject: string; payload_json: string }
interface Request { read: boolean; began: number; closed: number; batch: string | null; found: { check: string; reason: string }[] }

/** Rows of many subjects, some at a time: D1 takes at most 100 values in one query. */
async function some<T>(ids: string[], read: (some: { in: string[] }) => Promise<T[]>): Promise<T[]> {
  const out: T[] = []; for (let i = 0; i < ids.length; i += 60) out.push(...await read({ in: ids.slice(i, i + 60) }));
  return out;
}

export async function unsettledOf(db: TenantDb, bills: readonly Bill[]): Promise<Map<string, Unsettled[]>> {
  const requests = new Map<string, Map<string, Request>>(), bill = new Map(bills.map((b) => [b.id, b])), owners = new Map<string, Request[]>();
  const add = (b: string, pid: string): void => { const m = requests.get(b)!; if (m.has(pid)) return;
    const r: Request = { read: false, began: 0, closed: 0, batch: null, found: [] }; m.set(pid, r); owners.set(pid, [...(owners.get(pid) ?? []), r]); };
  for (const b of bills) { requests.set(b.id, new Map()); if (b.proposal_id) add(b.id, b.proposal_id); }
  // The invoice's own moves name each request it was filed under, and when the engine took it back with nothing out.
  for (const r of await some([...bill.keys()], (subject) => db.select<Row>("audit_rows", { event: "ap.status", subject }, { order: ["seq"] }))) {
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
  const of = (ids: string[], event: string[]) => some(ids, (subject) => db.select<Row>("audit_rows", { event: { in: event }, subject }, { order: ["seq"] }));
  for (const r of await of([...owners.keys()], events)) { const qs = owners.get(r.subject)!; for (const q of qs) q.read = true; read(r, qs); }
  // A line of a signed batch is stopped with its batch, whose rows carry the batch's own id.
  const lines = new Map<string, Request[]>(); for (const qs of owners.values()) for (const q of qs) if (q.batch) lines.set(q.batch, [...(lines.get(q.batch) ?? []), q]);
  for (const r of await of([...lines.keys()], [BLOCKED_EVENT, LOOKUP_CLEAR_EVENT])) read(r, lines.get(r.subject)!);

  // Every payout of these invoices, and the request each belongs to (the register names it).
  const pays = await some([...bill.keys()], (invoice_id) => db.select<{ id: string; invoice_id: string; status: string }>("payments", { invoice_id }));
  const named = new Map((await some(pays.map((p) => `transfer:${p.id}`), (id) => db.select<{ id: string; body_json: string }>("transactions", { id }))).map((t) => [t.id, (obj(t.body_json).approval as { proposal_id?: unknown } | undefined)?.proposal_id]));
  const out = new Map<string, Unsettled[]>();
  for (const b of bills) {
    const rows = pays.filter((p) => p.invoice_id === b.id).map((p) => { const q = named.get(`transfer:${p.id}`); return { over: OVER.has(p.status.toLowerCase()), q: typeof q === "string" ? q : b.proposal_id ?? p.id }; }), list: Unsettled[] = [];
    const m = requests.get(b.id)!;
    for (const [proposal_id, q] of m) {
      const mine = rows.filter((r) => r.q === proposal_id);
      const why = mine.some((r) => !r.over) || q.began > q.closed && !mine.length ? "sent" : q.found.length ? "another" : q.read || mine.length ? null : "unread";
      if (why) list.push({ proposal_id, why });
    }
    // A payout of a request that this invoice's own moves do not name.
    for (const r of rows) if (!r.over && !m.has(r.q) && !list.some((x) => x.proposal_id === r.q)) list.push({ proposal_id: r.q, why: "sent" });
    out.set(b.id, list);
  }
  return out;
}

/** Invoices as the API answers them, each that is not paid with `unsettled`: of a paid one nobody asks it. */
export async function withUnsettled<T extends { id: string }>(db: TenantDb, items: readonly T[]): Promise<(T & { unsettled?: Unsettled[] })[]> {
  const of = (i: T) => i as T & { status?: unknown; proposal_id?: unknown };
  const at = await unsettledOf(db, items.filter((i) => of(i).status !== "paid").map((i) => ({ id: i.id, status: String(of(i).status ?? ""), proposal_id: typeof of(i).proposal_id === "string" ? of(i).proposal_id as string : null })));
  return items.map((i) => { const u = at.get(i.id); return u ? { ...i, unsettled: u } : i; });
}
