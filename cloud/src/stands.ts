// Where the payment of an invoice stands, from the company's own copy of the record: the one rule that the first screen (./portalHome.ts),
// Ask Purser, the AI clients, Teams, a flow and every paper read, so that no two of them say different things of one payment. In a file of
// its own, as those that count invoices (./pilotFigures.ts) and that show them both need it. It only reads.
import { bySeq, unsettledOf } from "./billState.js";
import type { TenantDb } from "./tenant.js";

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const obj = (raw: string): Record<string, unknown> => { try { const v = JSON.parse(raw) as unknown; return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {}; } catch { return {}; } };
const sub = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});

/**
 * Where the payment of an invoice that is not paid yet stands, once somebody decided on it (22 Dec 2026); the list calls
 * all of these waiting_cfo. From the audit log alone. An invoice not in the answer still needs its signature.
 *   signed       a person signed it (proposal.approved) and it is on its way out: its waiting time, or the bank
 *   alone        Purser pays it alone, within the company's limit on record: nobody signed it, and it is never called signed
 *   running      it began, and the record shows neither a signature nor that limit: said to be on its way, no more
 *   no_channel   signed, and held: no alert channel could tell what was signed. The approver lets it go once more
 *   guard        held by Sentinel Guard: an owner decides in the security centre
 *   blocked      decided, and a check refused it before it began (src/policy/blocked.ts; `check`: which). Nothing was paid
 *   unfinished   a payment of this invoice may be out, and nobody knows: sending it failed, its answer was lost, or another
 *                request of the invoice may have paid it (./billState.ts)
 *   nothing_out  decided, sending it stopped, and the record shows that nothing of it is out: the bank marked its payout failed, or it is a
 *                line of a batch that stopped before this one began. Not paid; a person looks at it
 *   refused_there  rejected, recalled or blocked in Airwallex's own approval workflow: not paid; a person cancels or resubmits it there
 */
export type Stand = "signed" | "alone" | "running" | "no_channel" | "guard" | "blocked" | "unfinished" | "nothing_out" | "refused_there";
export interface Standing { stand: Stand; check?: string }
/** On its way: nothing more is asked of anybody. The other stands wait for a person. */
export const ON_ITS_WAY: ReadonlySet<Stand> = new Set(["signed", "alone", "running"]);
const STAND_EVENTS = ["proposal.cosigned", "proposal.approved", "proposal.within_limit", "proposal.executing", "proposal.executed", "proposal.failed", "proposal.needs_reapproval", "proposal.cancelled", "proposal.expired", "proposal.rejected",
  "payment.held_unconfirmed", "payment.hold_released", "guard.hold_set", "guard.hold_lifted", "execution.blocked", "transfer.refused_at_airwallex", "transfer.refusal_ended_at_airwallex"];
interface Seen { half: boolean; signed: boolean; alone: boolean; run: boolean; failed: boolean; untold: boolean; guarded: boolean; refused: boolean; check: string | null; byGuard: boolean; batch: string | null }

/** Rows about many proposals, some at a time: D1 takes at most 100 values in one query. */
export async function ofSubjects<T>(ids: string[], read: (subject: { in: string[] }) => Promise<T[]>): Promise<T[]> {
  const out: T[] = []; for (let i = 0; i < ids.length; i += 60) out.push(...await read({ in: ids.slice(i, i + 60) }));
  return out;
}

/** What the audit log's rows say of each proposal, in their order. */
async function seenOf(db: TenantDb, ids: string[]): Promise<Map<string, Seen>> {
  const fresh = (): Seen => ({ half: false, signed: false, alone: false, run: false, failed: false, untold: false, guarded: false, refused: false, check: null, byGuard: false, batch: null }), of = new Map<string, Seen>();
  for (const { event, subject, payload_json } of bySeq(await ofSubjects(ids, (subject) => db.select<{ seq: number; event: string; subject: string; payload_json: string }>("audit_rows", { event: { in: STAND_EVENTS }, subject })))) {
    const s = of.get(subject) ?? fresh(); of.set(subject, s);
    if (event === "guard.hold_set") s.guarded = true;
    // What was refused only because the guard held it is asked for again at once (cloud/src/engine/object.ts).
    else if (event === "guard.hold_lifted") { s.guarded = false; if (s.byGuard) { s.check = null; s.byGuard = false; } }
    // One of the two people a payment needs: it still waits, for the second.
    else if (event === "proposal.cosigned") s.half = true;
    else if (event === "proposal.approved") { s.signed = true; s.batch = str(sub(obj(payload_json).batch).id) || null; }
    else if (event === "proposal.within_limit") s.alone = true;
    else if (event === "payment.held_unconfirmed") s.untold = true;
    else if (event === "payment.hold_released") s.untold = false;
    else if (event === "execution.blocked") { s.check = str(obj(payload_json).check) || "other"; s.byGuard = s.guarded; }
    else if (event === "transfer.refused_at_airwallex" || event === "transfer.refusal_ended_at_airwallex") s.refused = event === "transfer.refused_at_airwallex";
    else if (event === "proposal.failed") { s.failed = true; s.check = null; }
    else if (event === "proposal.executing" || event === "proposal.executed") { s.run = true; s.failed = false; s.check = null; }
    // Decided against, or a signature that no longer counts: it starts over.
    else Object.assign(s, fresh(), { guarded: s.guarded });
  }
  return of;
}

/** Where each stands; `half`, when given, gets the invoices one of two people signed: nobody decided on those yet. */
export async function paymentStands(db: TenantDb, waiting: readonly { id: string; body_json: string }[], half?: Set<string>): Promise<Map<string, Standing>> {
  const pids = new Map<string, string>(); for (const w of waiting) { const p = str(obj(w.body_json).proposal_id); if (p) pids.set(p, w.id); }
  const out = new Map<string, Standing>(); if (!pids.size) return out;
  const of = await seenOf(db, [...pids.keys()]);
  // A line of a signed batch is told, held, stopped and let go with its batch, whose rows carry the batch's own id.
  const batches = await seenOf(db, [...new Set([...of.values()].map((s) => s.batch).filter((b): b is string => !!b))]);
  const open = await unsettledOf(db, [...pids].map(([p, id]) => ({ id, status: "waiting_cfo", proposal_id: p })));
  for (const [p, id] of pids) {
    const u = open.get(id)!, s = of.get(p), decided = !!s && (s.signed || s.alone || s.run);
    // Never a request to sign, nor "on its way", over another payment of the same invoice, or over this one once it began. One
    // that began and failed with no proof that nothing is out is not certain, whatever holds it since.
    if (u.some((x) => x.why === "another" || (x.why === "sent" || x.why === "out") && (x.proposal_id !== p || !decided || s.failed))) { out.set(id, { stand: "unfinished" }); continue; }
    if (!s) continue;
    if (!s.signed && !s.alone && !s.run && !s.refused) { if (s.half) half?.add(pids.get(p)!); continue; }
    const b = s.run || !s.batch ? undefined : batches.get(s.batch), left = s.run && !s.failed, check = s.check ?? b?.check ?? null;
    const stand: Stand = s.refused ? "refused_there" : left ? (s.signed ? "signed" : s.alone ? "alone" : "running")
      : s.guarded || b?.guarded ? "guard" : s.untold || b?.untold ? "no_channel" : check ? "blocked" : s.failed || b?.failed ? (u.length ? "unfinished" : "nothing_out") : s.signed ? "signed" : "alone";
    out.set(pids.get(p)!, { stand, ...(stand === "blocked" ? { check: check! } : {}) });
  }
  return out;
}

/** The same for invoices of any status, as every answer in words needs it: one that is not paid, and does not wait for a
 *  signature, is `unfinished` when a payment of it may be out. A file for the company's own bank says its own state. */
export async function standsOf(db: TenantDb, items: readonly { id: string; status?: string; proposal_id?: string | null }[]): Promise<Map<string, Standing>> {
  const out = await paymentStands(db, items.filter((i) => i.status === "waiting_cfo").map((i) => ({ id: i.id, body_json: JSON.stringify({ proposal_id: i.proposal_id ?? null }) })));
  const rest = items.filter((i) => i.status !== "waiting_cfo" && i.status !== "paid"), at = new Map(rest.map((i) => [i.id, i]));
  for (const [id, u] of await unsettledOf(db, rest.map((i) => ({ id: i.id, status: i.status ?? "", proposal_id: i.proposal_id ?? null })))) {
    const i = at.get(id)!; if (u.some((x) => !(i.status === "bank_file" && x.proposal_id === i.proposal_id))) out.set(id, { stand: "unfinished" });
  }
  return out;
}

/** Of these invoices those of which a payment may be out, and nobody knows (`unfinished`): never to be said to wait, to be stopped, or not to be paid. */
export async function unsureOf(db: TenantDb, rows: readonly { id: string; status: string; body_json: string }[]): Promise<Set<string>> {
  const at = await standsOf(db, rows.map((r) => ({ id: r.id, status: r.status, proposal_id: str(obj(r.body_json).proposal_id) || null })));
  return new Set([...at].filter(([, s]) => s.stand === "unfinished").map(([id]) => id));
}
