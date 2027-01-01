// Where the payment of an invoice stands, from the company's own copy of the record: the one rule that the first screen (./portalHome.ts),
// Ask Purser, the AI clients, Teams, a flow and every paper read, so that no two of them say different things of one payment. In a file of
// its own, as those that count invoices (./pilotFigures.ts) and that show them both need it. It only reads.
import { bankSaid, bySeq, hasBankLine, leftOpen, ofMany as ofSubjects, openRequests, OUT_BEFORE_RESTORE, SENT_BEFORE_RESTORE, unsettledOf, type Bill } from "./billState.js";
import type { TenantDb } from "./tenant.js";

export { ofMany as ofSubjects } from "./billState.js";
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
 *   nothing_out  decided, it did not go through, and the record PROVES that nothing of it is out (./billState.ts nothingOut): its payout
 *                ended at the bank, or it is a line of a batch that stopped before this one began. Not paid; a person looks at it
 *   sent_back    the company's own bank sent the money back, on the day `on`. That is all that is known: that bank can take it back again, so it is
 *                never called not paid, and never said to have nothing out. A person looks at the bank
 *   refused_there  rejected, recalled or blocked in Airwallex's own approval workflow: not paid; a person cancels or resubmits it there
 */
export type Stand = "signed" | "alone" | "running" | "no_channel" | "guard" | "blocked" | "unfinished" | "nothing_out" | "sent_back" | "refused_there";
export interface Standing { stand: Stand; check?: string; on?: string | null }
/** On its way: nothing more is asked of anybody. The other stands wait for a person. */
export const ON_ITS_WAY: ReadonlySet<Stand> = new Set(["signed", "alone", "running"]);
const STAND_EVENTS = ["proposal.cosigned", "proposal.approved", "proposal.within_limit", "proposal.executing", "proposal.executed", "proposal.failed", "proposal.needs_reapproval", "proposal.cancelled", "proposal.expired", "proposal.rejected",
  "payment.held_unconfirmed", "payment.hold_released", "guard.hold_set", "guard.hold_lifted", "execution.blocked", "transfer.refused_at_airwallex", "transfer.refusal_ended_at_airwallex", SENT_BEFORE_RESTORE, OUT_BEFORE_RESTORE];
interface Seen { half: boolean; signed: boolean; alone: boolean; run: boolean; failed: boolean; untold: boolean; guarded: boolean; refused: boolean; restored: boolean; check: string | null; byGuard: boolean; batch: string | null }

/** What the audit log's rows say of each proposal, in their order. */
async function seenOf(db: TenantDb, ids: string[]): Promise<Map<string, Seen>> {
  const fresh = (): Seen => ({ half: false, signed: false, alone: false, run: false, failed: false, untold: false, guarded: false, refused: false, restored: false, check: null, byGuard: false, batch: null }), of = new Map<string, Seen>();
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
    else if (event === SENT_BEFORE_RESTORE || event === OUT_BEFORE_RESTORE) s.restored = true;
    else if (event === "proposal.failed") { s.failed = true; s.check = null; }
    else if (event === "proposal.executing" || event === "proposal.executed") { s.run = true; s.failed = false; s.check = null; }
    // Decided against, or a signature that no longer counts: it starts over.
    else Object.assign(s, fresh(), { guarded: s.guarded, restored: s.restored });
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
  const open = await openRequests(db, [...pids].map(([p, id]) => ({ id, status: "waiting_cfo", proposal_id: p })));
  for (const [p, id] of pids) {
    const s = of.get(p), mine = open.get(id)!.find((x) => x.proposal_id === p), own = mine?.why ?? null, others = open.get(id)!.some((x) => x.proposal_id !== p);
    const say = (stand: Stand, check?: string) => { out.set(id, { stand, ...(check ? { check } : {}) }); };
    // Never a request to sign, nor "on its way", over another payment of the same invoice, or over this one once it began. One
    // that began and failed with no proof that nothing is out is not certain, whatever holds it since; nor is one the host says was sent before
    // this ledger was put back, or one with a payout that this record never saw begin.
    const decided = !!s && (s.signed || s.alone || s.run), going = decided && !s.failed && (own === "out" || own === "sent" && s.run && !s.restored && !mine?.odd);
    if (others || own === "another" || (own === "out" || own === "sent") && !going) { say("unfinished"); continue; }
    if (!s) continue;
    const way: Stand = s.signed ? "signed" : s.alone ? "alone" : "running";
    if (going) { say(!s.refused ? way : mine!.rejected ? "refused_there" : "unfinished"); continue; }
    if (!decided && !s.refused) { if (s.half) half?.add(id); continue; }
    // From here on the record proves that nothing of it is out (./billState.ts nothingOut), or says nothing of how it went (own: "unread").
    const b = s.run || !s.batch ? undefined : batches.get(s.batch), check = s.check ?? b?.check ?? null, over = s.run || s.failed || b?.failed;
    if (own && (check || over)) say("unfinished");
    else if (s.refused) say("refused_there");
    else if (s.guarded || b?.guarded) say("guard");
    else if (s.untold || b?.untold) say("no_channel");
    else if (check) say("blocked", check);
    else say(over ? "nothing_out" : way);
  }
  return out;
}

/** The same for invoices of any status, as every answer in words needs it: one that is not paid, and does not wait for a
 *  signature, is `unfinished` when a payment of it may be out. A file for the company's own bank says its own state. One that a person
 *  closed as paid another way is paid, here as in every figure; that Purser may have paid it as well is said beside that (paidTwice).
 *  Whoever gives `own_bank` and `unmatched_lines` with them, as the invoice has them, gets what the own bank said as well (./billState.ts bankSaid): one that bank
 *  paid is not in the answer, as any other that is paid. */
export async function standsOf(db: TenantDb, items: readonly { id: string; status?: string; proposal_id?: string | null; own_bank?: unknown; unmatched_lines?: unknown }[]): Promise<Map<string, Standing>> {
  const out = await paymentStands(db, items.filter((i) => i.status === "waiting_cfo").map((i) => ({ id: i.id, body_json: JSON.stringify({ proposal_id: i.proposal_id ?? null }) })));
  const rest = items.filter((i) => i.status !== "waiting_cfo" && i.status !== "paid" && i.status !== "paid_elsewhere"), at = new Map(rest.map((i) => [i.id, i]));
  for (const [id, u] of await unsettledOf(db, rest.map((i) => ({ id: i.id, status: i.status ?? "", proposal_id: i.proposal_id ?? null })))) {
    if (leftOpen(at.get(id)!, u)) out.set(id, { stand: "unfinished" });
  }
  return withBank(out, items);
}
/** The day the own bank gave for a return, if it gave one. */
export const sentBackOn = (i: { own_bank?: unknown }): string | null => { const on = sub(i.own_bank).on; return typeof on === "string" && /^\d{4}-\d{2}-\d{2}/.test(on) ? on.slice(0, 10) : null; };
/**
 * What the company's own bank said goes before what Purser's own log says of a payment: one it paid stands nowhere any more, as any other that is paid.
 * That money came back is said of one payment only: another one of the same bill that may be out (a file that was thrown away and carried out all the same) stays so.
 */
export function withBank(out: Map<string, Standing>, items: readonly { id: string; status?: string; own_bank?: unknown; unmatched_lines?: unknown }[]): Map<string, Standing> {
  for (const i of items) { const s = bankSaid(i); if (s === "paid") out.delete(i.id); else if (s === "unsure") out.set(i.id, { stand: "unfinished" }); else if (s && out.get(i.id)?.stand !== "unfinished") out.set(i.id, { stand: "sent_back", on: sentBackOn(i) }); }
  return out;
}

/** Of these invoices those that a person closed as paid another way, and of which a payment by Purser may be out as well. Nobody has to pay them: somebody looks at the bank whether they were paid twice. */
export async function paidTwice(db: TenantDb, items: readonly { id: string; status?: string; proposal_id?: string | null }[]): Promise<Set<string>> {
  const open = await unsettledOf(db, items.filter((i) => i.status === "paid_elsewhere").map((i) => ({ id: i.id, status: "paid_elsewhere", proposal_id: i.proposal_id ?? null })));
  return new Set([...open].filter(([, u]) => u.some((x) => x.why !== "unread")).map(([id]) => id));
}

/** Of these invoices those that the company's own bank paid, and of which another payment, by Purser, may be out as well: paid, and somebody looks at the bank whether twice. */
export async function paidByBankToo(db: TenantDb, items: readonly { id: string; status?: string; proposal_id?: string | null; own_bank?: unknown; unmatched_lines?: unknown }[]): Promise<Set<string>> {
  const at = new Map(items.filter((i) => bankSaid(i) === "paid").map((i) => [i.id, { id: i.id, status: i.status ?? "", proposal_id: i.proposal_id ?? null }])); if (!at.size) return new Set();
  return new Set([...await unsettledOf(db, [...at.values()])].filter(([id, u]) => leftOpen(at.get(id)!, u.filter((x) => x.why !== "unread"))).map(([id]) => id));
}

/** Of these invoices those of which a payment may be out, and nobody knows (`unfinished`): never to be said to wait, to be stopped, or not to be paid. */
export const unsureOf = (db: TenantDb, rows: readonly { id: string; status: string; body_json: string }[]): Promise<Set<string>> => unsure(db, rows.map((r) => ({ id: r.id, status: r.status, proposal_id: str(obj(r.body_json).proposal_id) || null })));
/** The same, where the caller has the request it was last filed under. */
export async function unsure(db: TenantDb, bills: readonly Bill[]): Promise<Set<string>> {
  return new Set([...await standsOf(db, bills)].filter(([, s]) => s.stand === "unfinished").map(([id]) => id));
}
/**
 * Of these invoices of the engine, the ready ones of which a payment may be out: by the company's own copy (unsure), or because a line on the
 * bank's statement looks like it. The one answer to "may it go into a batch": the payment day gives these no box (./payday.ts), Home counts
 * them under no "ready to pay" (./billState.ts withUnsettled) and POST /v1/engine/batch leaves them out. Asked once for a whole list.
 */
export async function mayBeOut(db: TenantDb, all: readonly { id: string; status: string; proposal?: { id: string } | null; unmatched_lines?: readonly unknown[] }[]): Promise<Set<string>> {
  const ready = all.filter((i) => i.status === "ready"), out = await unsure(db, ready.map((i) => ({ id: i.id, status: i.status, proposal_id: i.proposal?.id ?? null })));
  for (const i of ready) if (hasBankLine(i)) out.add(i.id);
  return out;
}
