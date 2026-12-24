// A supplier's agent says one of its own invoices was wrong and sends the right one (24 Dec 2026; POST /v1/a2a
// invoice_correct, ./a2aCounterparty.ts). Kept here, one row a correction (a2a_corrections): which task it replaces,
// with which, and the supplier's reason.
//
// The rule (money path): while a correction is open, the OLD invoice is not proposed, not put in a batch and not
// approved, whatever was signed. It only stops: nothing here files, frees, approves or pays. Every door asks
// correctionHold before the engine: pay, batch, approve and release (./engine/routes.ts guarded), the MCP tool that
// proposes (./claude/mcp.ts) and a filed ask (./headless/asks.ts); test/a2a-correction.test.ts holds that list to the
// code. When the row or the engine cannot be read, the door stays shut (CORRECTION_UNREADABLE).
//
// It ends in two ways, both a person's. The old invoice is rejected (it is then never paid). Or an owner rejects the
// correction, with their passkey over both invoices' ids (the hold-actions challenge), and the old one can be paid as it
// was. No key, agent or model does either. A correction that was certainly never filed ends by itself ("not_filed").
//
// Two in the same moment: an approval that passed the door just before the row was written may still pay the old
// invoice. The new one is then a copy of a paid number, which the inbox blocks: never paid twice.
import type { EngineApi, InvoiceView } from "./engine/api.js";
import type { TenantDb } from "./tenant.js";

export interface CorrectionRow { id: string; counterparty: string; old_task_id: string; old_invoice_id: string; new_task_id: string; reason: string; created_at: string; ended_at: string | null; ended_by: string | null }
export const CORRECTION_UNREADABLE = "Purser cannot tell now whether its supplier corrected it, so nothing was filed or approved. Try again in a moment.";
/** What the supplier's agent reads once its correction is in. */
export const CORRECTION_FILED = "The correction is filed. A person at the company must reject the old invoice and release the new one; then the CFO signs. You need not send it again.";
export const ALREADY_SIGNED = "The old invoice's payment is already signed or under way. Contact the company; nothing was changed.";

/** The proposal states in which no signature stands and nothing is under way; any other, one not known too, counts as signed. */
const UNSIGNED: ReadonlySet<string> = new Set(["PENDING_APPROVAL", "REJECTED", "EXPIRED", "SUPERSEDED", "NEEDS_REAPPROVAL"]);
export const signedOrUnderWay = (v: InvoiceView): boolean => v.status === "paid" || (v.proposal !== null && !UNSIGNED.has(v.proposal.status));

const NEVER_FILED = "not_filed", OLD_REJECTED = "old_rejected", MOST = 1000;
/** The rows not ended, of one old task, one new task or all. More than are read at once throws: the door then stays shut. */
export async function openRows(db: TenantDb, where: { old_task_id?: string; new_task_id?: string } = {}): Promise<CorrectionRow[]> {
  const rows = await db.select<CorrectionRow>("a2a_corrections", { ...where, ended_at: null }, { order: ["created_at"], limit: MOST });
  if (rows.length >= MOST) throw new Error("more open corrections than can be read at once");
  return rows;
}
/** The correction a task is one side of, for its own view: the latest that was filed, ended or not. */
export const correctionOf = async (db: TenantDb, side: "old_task_id" | "new_task_id", task: string): Promise<CorrectionRow | null> =>
  (await db.select<CorrectionRow>("a2a_corrections", { [side]: task }, { order: ["created_at"], desc: true, limit: 50 })).find((r) => r.ended_by !== NEVER_FILED) ?? null;
/** The correction's document was certainly never filed: the old invoice is as it was. */
export const neverFiled = async (db: TenantDb, newTask: string, now: Date): Promise<void> => { for (const r of await openRows(db, { new_task_id: newTask })) await endCorrection(db, r.id, NEVER_FILED, now); };

/** Written before the new document is filed. False when the old invoice has an open correction already (one index holds it). */
export async function openCorrection(db: TenantDb, r: Omit<CorrectionRow, "ended_at" | "ended_by">): Promise<boolean> {
  try { await db.change(db.insert("a2a_corrections", { ...r, ended_at: null, ended_by: null })); return true; } catch (e) {
    if (/unique|constraint/i.test(e instanceof Error ? e.message : String(e))) return false;
    throw e;
  }
}
export async function endCorrection(db: TenantDb, id: string, by: string, now: Date): Promise<void> {
  await db.change(db.update("a2a_corrections", { id, ended_at: null }, { ended_at: now.toISOString(), ended_by: by }));
}

export interface CorrectionHold { old: string; now: string | null; reason: string }
/**
 * The open correction that holds these invoices, or this proposal (its own invoice, or any line of a batch); null: none.
 * Throws when it cannot be read: the caller refuses then.
 */
export async function correctionHold(db: TenantDb, engine: Pick<EngineApi, "invoice">, now: Date, of: { invoices?: readonly string[]; proposal?: { id: string; batch_card?: { lines: { id: string }[] } } }): Promise<CorrectionHold | null> {
  for (const r of await openRows(db)) {
    let hit = of.invoices?.includes(r.old_invoice_id) ?? false;
    if (!hit && of.proposal) {
      const v = await engine.invoice(r.old_invoice_id), p = v?.proposal ?? null;
      // Decided: the old one was rejected. Its row is closed here, so open rows never pile up.
      if (v?.status === "rejected") { await endCorrection(db, r.id, OLD_REJECTED, now); continue; }
      hit = !!p && (p.id === of.proposal.id || p.batch === of.proposal.id || (of.proposal.batch_card?.lines.some((l) => l.id === p.id) ?? false));
    }
    if (hit) return { old: r.old_invoice_id, now: (await db.one<{ invoice_id: string | null }>("a2a_tasks", { id: r.new_task_id }))?.invoice_id ?? null, reason: r.reason };
  }
  return null;
}
const sent = (h: CorrectionHold) => (h.now ? `sent ${h.now}` : "is sending a new one");
/** For whoever files a payment, an agent too: without the supplier's own words. */
export const notProposed = (h: CorrectionHold): string => `${h.old} cannot be proposed: its supplier says it is wrong and ${sent(h)}. A person decides.`;
/** For the signed-in person at the approval: with the supplier's words, quoted as the supplier's. */
export const notApproved = (h: CorrectionHold): string => `${h.old} cannot be approved now: its supplier says it is wrong and ${sent(h)}. Nothing was approved. A request nobody can sign ends by itself; then an owner rejects ${h.old}${h.now ? `, or rejects ${h.now} to keep ${h.old} as it was` : ""}. The supplier wrote: "${h.reason}"`;

/** One line for a door that files: why this invoice is not proposed now, or null. Never throws: unreadable is a reason too. */
export async function whyNotProposed(db: TenantDb, engine: Pick<EngineApi, "invoice">, now: Date, invoices: readonly string[]): Promise<string | null> {
  try { const h = await correctionHold(db, engine, now, { invoices }); return h ? notProposed(h) : null; } catch { return `${invoices.join(", ").slice(0, 200)}: ${CORRECTION_UNREADABLE}`; }
}

/** The open correction this invoice is the new side of, while the old one is not rejected: rejecting it sets the old one free. */
export async function correctionBy(db: TenantDb, engine: Pick<EngineApi, "invoice">, newInvoice: string): Promise<CorrectionRow | null> {
  const tasks = await db.select<{ id: string }>("a2a_tasks", { invoice_id: newInvoice }, { limit: 5 });
  for (const t of tasks) for (const r of await openRows(db, { new_task_id: t.id })) if ((await engine.invoice(r.old_invoice_id))?.status !== "rejected") return r;
  return null;
}
/** What the owner is asked before that rejection, shown before the passkey (src/lib/holdWords.ts HoldWords). */
export const setAsideWords = (now: string, old: string) => ({
  en: `${now} is its supplier's correction of ${old}. Rejecting ${now} lets ${old} be paid as it was, so confirm with your passkey (Face ID); then the rejection goes through.`,
  nl: `${now} is de verbetering van ${old} door de leverancier zelf. Wijs je ${now} af, dan kan ${old} weer betaald worden zoals hij was. Bevestig daarom met je passkey (Face ID); dan gaat de afwijzing door.`,
});
