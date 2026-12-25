// What the log says happened to a payment (24 Dec 2026), one rule for everything a pilot is told: the hours-saved
// statement (./savings.ts), the pilot's figures (./pilotFigures.ts) and the papers it ends with (./keepsFacts.ts).
//
// An invoice's status alone does not say it: a payment that failed after it was sent, or came back after it was paid,
// puts its invoice back at "needs_review", as if the checks held it; and a reset or negotiated terms make a bill
// "rejected" though nobody turned it down. The rows are the company's own (./tenant.ts); a payload is parsed first.
import { z } from "zod";
import type { TenantDb, Where } from "./tenant.js";

export interface LogRow { seq: number; ts: string; actor: string; event: string; subject: string | null; payload_json: string }
/** What of an invoice this reads: its row's id and status, and its parsed body. */
export interface Logged {
  row: { id: string }; status: string;
  body: { proposal_id?: string | null | undefined; paid_at?: string | null | undefined; own_bank?: { state?: string | null | undefined; on?: string | null | undefined } | null | undefined } | null;
}
export interface Bounced { kind: "failed" | "returned"; at: string | null }
export interface PaymentLog {
  /** Every row of an event about a subject, in the log's order. */ each(event: string, subject: string | null | undefined): LogRow[];
  last(event: string, subject: string | null | undefined): LogRow | undefined;
  moves(id: string): { a: LogRow; m: z.infer<typeof Moved> | undefined }[];
  /** Whether a payment of this invoice failed after it was sent, or came back; the last time it did. */ bouncedOf(i: Logged): Bounced | null;
  /** The last word on its payment is that it failed or came back: no new one was asked for since. */ failedNow(i: Logged): boolean;
  /** By the log, a person turned it down: not a reset, and not negotiated terms that took its place. */ byPerson(id: string): boolean;
  /** What a person let go on it, as far as it stands: a hold that came back ends it. */ letGoes(id: string): LogRow[];
  /** What a practice copy (src/lib/practiceCopy.ts) was made of; null for an invoice of its own. */ copyOf(id: string): string | null;
  /** When a person turned it down, last; null when no such move is on record. */ turnedDownAt(id: string): string | null;
  /** When Purser learned that the company's own bank paid this file, or that it did not (or sent it back); null when the log does not say. */ bankTold(proposal: string | null | undefined, paid: boolean): string | null;
  /** Who decided on a payment: Purser's code within the limit, or a person's signature; null when the log does not say. */ decided(proposal: string | null | undefined): "alone" | "signed" | null;
}

/** A person ended a hold. */
export const LET_GO = ["ap.hold_cleared", "ap.duplicate_cleared", "ap.clone_released", "ap.words_released"] as const;
/** The events these answers are read from. */
export const PAYMENT_EVENTS = ["proposal.within_limit", "proposal.approved", "payment.rationale", "ap.status", "ap.superseded", "ap.withdrawn", ...LET_GO, "ap.hold_clearance_ended", "ap.practice_copy"] as const;
/** What the bank's statement, or an owner who asked the bank, said of a file (src/payouts/statementRecon.ts, ownBank.ts): it was paid, or it was not or came back. */
export const BANK_EVENTS = ["bank_statement.booked", "bank_statement.returned", "bank_statement.check_cleared"] as const;
const opt = <T extends z.ZodTypeAny>(t: T) => t.nullish().catch(null);
const Moved = z.object({ from: opt(z.string().max(40)), to: opt(z.string().max(40)), proposal_id: opt(z.string().regex(/^[A-Za-z0-9_.:-]{1,80}$/)) });
const Rationale = z.object({ outcome: opt(z.string().max(20)), approval: opt(z.object({ method: z.string().max(40) })) });
const CopyOf = z.object({ of: z.string().regex(/^[A-Za-z0-9_.:-]{1,80}$/) });
const json = (s: string): unknown => { try { return JSON.parse(s); } catch { return null; } };

/** A read takes 1,000 rows at most (./tenant.ts): the log is read to its end, a page at a time. */
export const PAGE = 1000;
export async function readLog(db: TenantDb, events: readonly string[]): Promise<LogRow[]> {
  const out: LogRow[] = [];
  for (let after = -1; ;) {
    const where: Where = { event: { in: [...events] }, seq: { op: ">", v: after } }, rows = await db.select<LogRow & Record<string, unknown>>("audit_rows", where, { order: ["seq"], limit: PAGE });
    out.push(...rows);
    if (rows.length < PAGE) return out;
    after = Number(rows[rows.length - 1]!.seq);
  }
}

const Told = z.object({ proposal_id: z.string().regex(/^[A-Za-z0-9_.:-]{1,80}$/), answer: opt(z.enum(["paid", "not_paid"])) });

export function paymentLogOf(rows: readonly LogRow[]): PaymentLog {
  const rowsOf = new Map<string, LogRow[]>();
  for (const a of rows) if (a.subject) { const k = `${a.event} ${a.subject}`, l = rowsOf.get(k); if (l) l.push(a); else rowsOf.set(k, [a]); }
  const each: PaymentLog["each"] = (event, subject) => (subject ? rowsOf.get(`${event} ${subject}`) ?? [] : []), last: PaymentLog["last"] = (event, subject) => each(event, subject).at(-1);
  const moves: PaymentLog["moves"] = (id) => each("ap.status", id).map((a) => ({ a, m: Moved.safeParse(json(a.payload_json)).data }));
  const why = (a: LogRow | undefined) => (a ? Rationale.safeParse(json(a.payload_json)).data : undefined);
  const bouncedOf: PaymentLog["bouncedOf"] = (i) => {
    const bank = i.body?.own_bank;
    if (i.status !== "paid" && bank && (bank.state === "returned" || bank.state === "unpaid")) return { kind: bank.state === "returned" ? "returned" : "failed", at: bank.on ?? null };
    // The executor alone takes a payment out of "paid", or out of "waiting" to a person (src/ap/pay.ts).
    const back = moves(i.row.id).filter(({ a, m }) => m?.to !== "paid" && (m?.from === "paid" || (a.actor === "awx-executor" && m?.to === "needs_review"))).at(-1);
    if (back) return { kind: back.m?.from === "paid" ? "returned" : "failed", at: back.a.ts };
    if (i.status !== "paid" && i.body?.paid_at) return { kind: "returned", at: null };
    const lost = each("payment.rationale", i.body?.proposal_id).filter((a) => why(a)?.outcome === "failed").at(-1);
    return lost ? { kind: "failed", at: lost.ts } : null;
  };
  // By payment, in the log's order. The rows of a statement are filed under the bank's reference, so the payment is in the payload.
  const told = new Map<string, { ts: string; paid: boolean }[]>();
  for (const a of rows) {
    const t = (BANK_EVENTS as readonly string[]).includes(a.event) ? Told.safeParse(json(a.payload_json)).data : undefined;
    if (!t || (a.event === "bank_statement.check_cleared" && !t.answer)) continue;
    told.set(t.proposal_id, [...(told.get(t.proposal_id) ?? []), { ts: a.ts, paid: a.event === "bank_statement.booked" || t.answer === "paid" }]);
  }
  return {
    turnedDownAt: (id) => moves(id).filter(({ m }) => m?.to === "rejected").at(-1)?.a.ts ?? null,
    // The first time it was said since it was last said otherwise: saying it again later is no second payment.
    bankTold: (p, paid) => {
      const said = (p && told.get(p)) || [];
      let n = said.length - 1;
      while (n >= 0 && said[n]!.paid !== paid) n--;
      while (n > 0 && said[n - 1]!.paid === paid) n--;
      return said[n]?.ts ?? null;
    },
    each, last, moves, bouncedOf,
    failedNow: (i) => {
      if (i.status === "paid" || !bouncedOf(i)) return false;
      const bank = i.body?.own_bank?.state;
      if (bank) return bank === "returned" || bank === "unpaid";
      return i.status !== "waiting_cfo" || why(last("payment.rationale", i.body?.proposal_id))?.outcome === "failed";
    },
    byPerson: (id) => moves(id).filter(({ m }) => m?.to === "rejected").at(-1)?.a.actor === "human" && !last("ap.superseded", id) && !last("ap.withdrawn", id),
    letGoes: (id) => { const again = last("ap.hold_clearance_ended", id); return LET_GO.flatMap((e) => each(e, id)).filter((a) => a.event !== "ap.hold_cleared" || !again || again.seq < a.seq); },
    copyOf: (id) => { const a = last("ap.practice_copy", id); return a ? CopyOf.safeParse(json(a.payload_json)).data?.of ?? null : null; },
    decided: (p) => {
      if (last("proposal.within_limit", p)) return "alone";
      const method = why(last("payment.rationale", p))?.approval?.method;
      return last("proposal.approved", p) || (method && method !== "policy") ? "signed" : null;
    },
  };
}
