// Two rules of the past, as they stood before they became one (1 Jan 2027, cloud/src/stands.ts mayBeOut): whether a payment of an invoice that
// does not wait for a signature may be out. Kept word for word, as each branch last had it, and used by test/may-be-out-joined.test.ts alone, which asks the joined rule
// and these two the same of thousands of records. Nothing of Purser reads this file.
import type { TenantDb } from "../../cloud/src/tenant.js";

/** The rule of the payment day and the questions to suppliers, 31 December 2026. */
export const paydayRule = (() => {
  interface Unsettled { proposal_id: string; why: "out" | "sent" | "another" | "unread" }
  interface Bill { id: string; status: string; proposal_id: string | null }
  interface Row { seq: number; event: string; subject: string; payload_json: string }
  interface Request { read: boolean; began: number; closed: number; batch: string | null; found: { check: string; reason: string }[] }
  const BLOCKED_EVENT = "execution.blocked", LOOKUP_CLEAR_EVENT = "execution.lookup_clear";
  const ANOTHER_PAYMENT = ["already_paid", "payout_underway", "filed_at_own_bank", "paid_before_restore"] as const;
  const obj = (raw: string): Record<string, unknown> => { try { const v = JSON.parse(raw) as unknown; return v && typeof v === "object" ? (v as Record<string, unknown>) : {}; } catch { return {}; } };
  const OVER: ReadonlySet<string> = new Set(["failed", "cancelled", "refused"]);
  const AT_BANK: ReadonlySet<string> = new Set(["in_approval", "scheduled", "overdue", "processing", "sent", "paid"]);
  const TAKEN = ["bank_file.downloaded", "bank_statement.pending", "bank_statement.booked"], CLEARED = "bank_statement.check_cleared", RETURNED = "bank_statement.returned";
  const FOUND: ReadonlySet<string> = new Set(ANOTHER_PAYMENT);
  async function ofMany<T>(ids: readonly string[], read: (some: { in: string[] }) => Promise<T[]>): Promise<T[]> {
    const out: T[] = []; for (let i = 0; i < ids.length; i += 60) out.push(...await read({ in: ids.slice(i, i + 60) }));
    return out;
  }
  async function unsettledOf(db: TenantDb, bills: readonly Bill[]): Promise<Map<string, Unsettled[]>> {
    const requests = new Map<string, Map<string, Request>>(), bill = new Map(bills.map((b) => [b.id, b])), owners = new Map<string, Request[]>();
    const add = (b: string, pid: string): void => { const m = requests.get(b)!; if (m.has(pid)) return;
      const r: Request = { read: false, began: 0, closed: 0, batch: null, found: [] }; m.set(pid, r); owners.set(pid, [...(owners.get(pid) ?? []), r]); };
    for (const b of bills) { requests.set(b.id, new Map()); if (b.proposal_id) add(b.id, b.proposal_id); }
    for (const r of await ofMany([...bill.keys()], (subject) => db.select<Row>("audit_rows", { event: "ap.status", subject }, { order: ["seq"] }))) {
      const p = obj(r.payload_json), m = requests.get(r.subject)!;
      if (typeof p.proposal_id === "string") add(r.subject, p.proposal_id);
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
    const lines = new Map<string, Request[]>(); for (const qs of owners.values()) for (const q of qs) if (q.batch) lines.set(q.batch, [...(lines.get(q.batch) ?? []), q]);
    for (const r of await of([...lines.keys()], [BLOCKED_EVENT, LOOKUP_CLEAR_EVENT])) read(r, lines.get(r.subject)!);
    const pays = await ofMany([...bill.keys()], (invoice_id) => db.select<{ id: string; invoice_id: string; status: string }>("payments", { invoice_id }));
    const named = new Map((await ofMany(pays.map((p) => `transfer:${p.id}`), (id) => db.select<{ id: string; body_json: string }>("transactions", { id }))).map((t) => [t.id, (obj(t.body_json).approval as { proposal_id?: unknown } | undefined)?.proposal_id]));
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
      for (const r of rows) if (!r.over && !m.has(r.q) && !list.some((x) => x.proposal_id === r.q)) list.push({ proposal_id: r.q, why: r.known ? "out" : "sent" });
      out.set(b.id, list);
    }
    return out;
  }
  return async (db: TenantDb, bills: readonly Bill[]): Promise<Set<string>> => new Set([...await unsettledOf(db, bills)].filter(([, u]) => u.length).map(([id]) => id));
})();

/** The rule of the record that proves what ended, of the same day. */
export const provenRule = (() => {
  interface Unsettled { proposal_id: string; why: "out" | "sent" | "another" | "unread" }
  interface Bill { id: string; status: string; proposal_id: string | null }
  interface Row { seq: number; event: string; subject: string; payload_json: string }
  interface Request { read: boolean; began: number; ended: number; closed: number; failedAtBank: number; restored: boolean; batch: string | null; found: { check: string; reason: string }[] }
  const BLOCKED_EVENT = "execution.blocked", LOOKUP_CLEAR_EVENT = "execution.lookup_clear";
  const SENT_BEFORE_RESTORE = "transfer.sent_before_restore", OUT_BEFORE_RESTORE = "payment.sent_before_restore";
  const ANOTHER_PAYMENT = ["already_paid", "payout_underway", "filed_at_own_bank", "paid_before_restore"] as const;
  const obj = (raw: string): Record<string, unknown> => { try { const v = JSON.parse(raw) as unknown; return v && typeof v === "object" ? (v as Record<string, unknown>) : {}; } catch { return {}; } };
  const OVER: ReadonlySet<string> = new Set(["failed", "cancelled", "refused"]);
  const REJECTED_THERE: ReadonlySet<string> = new Set(["approval_rejected", "approval_recalled", "approval_blocked"]);
  const AT_BANK: ReadonlySet<string> = new Set(["in_approval", "scheduled", "overdue", "processing", "sent", "paid"]);
  const TAKEN = ["bank_file.downloaded", "bank_statement.pending", "bank_statement.booked"], CLEARED = "bank_statement.check_cleared", RETURNED = "bank_statement.returned";
  const ANSWERED: Readonly<Record<string, ReadonlySet<string>>> = { rejected: new Set(["already_paid", "payout_underway"]), paid_elsewhere: new Set(ANOTHER_PAYMENT) };
  const FOUND: ReadonlySet<string> = new Set(ANOTHER_PAYMENT);
  function nothingOut(q: Request, payouts: readonly { over: boolean; answered: boolean }[]): boolean {
    if (q.restored && !payouts.some((p) => p.answered)) return false;
    const again = q.began > Math.max(q.ended, q.closed);
    if (payouts.length) return payouts.every((p) => p.over) && !again;
    return q.read && (q.began === 0 || q.closed > q.began || q.failedAtBank > q.began);
  }
  async function some<T>(ids: string[], read: (some: { in: string[] }) => Promise<T[]>): Promise<T[]> {
    const out: T[] = []; for (let i = 0; i < ids.length; i += 60) out.push(...await read({ in: ids.slice(i, i + 60) }));
    return out;
  }
  const bySeq = <T extends { seq: number }>(rows: T[]): T[] => rows.sort((a, b) => a.seq - b.seq);
  async function unsettledOf(db: TenantDb, bills: readonly Bill[]): Promise<Map<string, Unsettled[]>> {
    return new Map([...await openRequests(db, bills)].map(([id, l]) => [id, l.map(({ proposal_id, why }) => ({ proposal_id, why }))]));
  }
  async function openRequests(db: TenantDb, bills: readonly Bill[]): Promise<Map<string, (Unsettled & { rejected: boolean })[]>> {
    const requests = new Map<string, Map<string, Request>>(), bill = new Map(bills.map((b) => [b.id, b])), owners = new Map<string, Request[]>();
    const add = (b: string, pid: string): void => { const m = requests.get(b)!; if (m.has(pid)) return;
      const r: Request = { read: false, began: 0, ended: 0, closed: 0, failedAtBank: 0, restored: false, batch: null, found: [] }; m.set(pid, r); owners.set(pid, [...(owners.get(pid) ?? []), r]); };
    for (const b of bills) { requests.set(b.id, new Map()); if (b.proposal_id) add(b.id, b.proposal_id); }
    for (const r of bySeq(await some([...bill.keys()], (subject) => db.select<Row>("audit_rows", { event: "ap.status", subject })))) {
      const p = obj(r.payload_json), m = requests.get(r.subject)!;
      if (typeof p.proposal_id === "string") add(r.subject, p.proposal_id);
      if (p.to === "ready" || p.from === "waiting_cfo" && p.to === "needs_review") for (const [pid, q] of m) if (p.to === "ready" || pid !== bill.get(r.subject)!.proposal_id) q.closed = r.seq;
    }
    const read = (r: Row, qs: readonly Request[]): void => { const p = obj(r.payload_json); for (const q of qs) {
      if (r.event === "proposal.executing" || r.event === "proposal.executed") { q.began = Math.max(q.began, r.seq); if (r.event === "proposal.executing") q.found = []; else q.ended = r.seq; }
      else if (r.event === "proposal.failed" || r.event === "proposal.needs_reapproval") q.ended = r.seq;
      else if (r.event === SENT_BEFORE_RESTORE || r.event === OUT_BEFORE_RESTORE) q.restored = true;
      else if (r.event === "payment.rationale") q.failedAtBank = p.outcome === "failed" ? r.seq : 0;
      else if (r.event === BLOCKED_EVENT) { const check = String(p.check ?? ""); if (FOUND.has(check)) q.found.push({ check, reason: String(p.reason ?? "") }); }
      else if (r.event === LOOKUP_CLEAR_EVENT) { const ends = Array.isArray(p.ends) ? p.ends as unknown[] : [];
        q.found = q.found.filter((f) => !ends.some((e) => e === f.check || !!e && typeof e === "object" && (e as { check?: unknown }).check === f.check && String((e as { reason?: unknown }).reason).slice(0, 400) === f.reason)); }
    } };
    const events = ["proposal.created", "proposal.approved", "proposal.executing", "proposal.executed", "proposal.failed", "proposal.needs_reapproval", "payment.rationale", SENT_BEFORE_RESTORE, OUT_BEFORE_RESTORE, BLOCKED_EVENT, LOOKUP_CLEAR_EVENT];
    const of = async (ids: string[], event: string[]) => bySeq(await some(ids, (subject) => db.select<Row>("audit_rows", { event: { in: event }, subject })));
    const batchOf = (r: { payload_json: string }): string | null => { const b = obj(r.payload_json).batch, id = b && typeof b === "object" ? (b as { id?: unknown }).id : null; return typeof id === "string" ? id : null; };
    const own = await of([...owners.keys()], events);
    for (const r of own) for (const q of owners.get(r.subject)!) { q.read = true; if (r.event === "proposal.approved") q.batch = batchOf(r) ?? q.batch; }
    const lines = new Map<string, Request[]>(); for (const qs of owners.values()) for (const q of qs) if (q.batch) lines.set(q.batch, [...(lines.get(q.batch) ?? []), q]);
    for (const r of bySeq([...own, ...await of([...lines.keys()], [BLOCKED_EVENT, LOOKUP_CLEAR_EVENT])])) read(r, owners.get(r.subject) ?? lines.get(r.subject)!);
    const pays = await some([...bill.keys()], (invoice_id) => db.select<{ id: string; invoice_id: string; status: string; body_json: string }>("payments", { invoice_id }));
    const named = new Map((await some(pays.map((p) => `transfer:${p.id}`), (id) => db.select<{ id: string; body_json: string }>("transactions", { id }))).map((t) => [t.id, (obj(t.body_json).approval as { proposal_id?: unknown } | undefined)?.proposal_id]));
    const filed = pays.filter((p) => p.status.toLowerCase() === "filed"), took = new Map<string, boolean>();
      const reqOf = (p: { id: string; invoice_id: string; body_json: string }): string => { if (obj(p.body_json).unknown_to_ledger === true) return p.id; const q = named.get(`transfer:${p.id}`); return typeof q === "string" ? q : bill.get(p.invoice_id)!.proposal_id ?? p.id; };
    if (filed.length) for (const r of (await of([...new Set(filed.flatMap((p) => [p.id, reqOf(p)]))], [...TAKEN, CLEARED, RETURNED]))) for (const p of filed) if (r.subject === p.id || r.subject === reqOf(p)) took.set(p.id, r.event === CLEARED ? obj(r.payload_json).answer === "paid" : r.event !== RETURNED);
    const out = new Map<string, (Unsettled & { rejected: boolean })[]>();
    for (const b of bills) {
      const rows = pays.filter((p) => p.invoice_id === b.id).map((p) => ({ over: OVER.has(p.status.toLowerCase()), rejected: REJECTED_THERE.has(p.status.toLowerCase()), answered: p.status.toLowerCase() !== "submitting", known: AT_BANK.has(p.status.toLowerCase()) || took.get(p.id) === true, q: reqOf(p) })), list: (Unsettled & { rejected: boolean })[] = [];
      const m = requests.get(b.id)!;
      for (const [proposal_id, q] of m) {
        const mine = rows.filter((r) => r.q === proposal_id);
        const other = q.found.some((f) => !ANSWERED[b.status]?.has(f.check));
        const why = mine.some((r) => r.known) ? "out" : nothingOut(q, mine) ? (other ? "another" : null) : mine.length || q.began || q.restored ? "sent" : other ? "another" : "unread";
        if (why) list.push({ proposal_id, why, rejected: mine.every((r) => r.over || r.rejected) });
      }
      for (const r of rows) if (!r.over && !m.has(r.q) && !list.some((x) => x.proposal_id === r.q)) list.push({ proposal_id: r.q, why: r.known ? "out" : "sent", rejected: false });
      out.set(b.id, list);
    }
    return out;
  }
  return async (db: TenantDb, bills: readonly Bill[]): Promise<Set<string>> => new Set([...await unsettledOf(db, bills)].filter(([, u]) => u.length).map(([id]) => id));
})();
