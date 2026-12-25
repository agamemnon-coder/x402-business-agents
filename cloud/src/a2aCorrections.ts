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
// It ends in two ways, both an owner's with their passkey (the hold-actions challenge), on the page of either invoice
// (./consoleHolds.ts correctionCard). The old invoice is rejected (it is then never paid). Or the correction is, over both
// invoices' ids, and the old one can be paid as it was. Where a stop left no invoice to reject (it never came in, or it was
// rejected and the row stood on), the owner sets the correction itself aside (set_aside, setAsideNow). No key, agent or
// model does any of it. A correction that was certainly never filed ends by itself ("not_filed").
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
/** The rows not ended, of one old task or invoice, one new task or all. More than are read at once throws: the door then stays shut. */
export async function openRows(db: TenantDb, where: { old_task_id?: string; old_invoice_id?: string; new_task_id?: string } = {}): Promise<CorrectionRow[]> {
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
/** False when it had ended already. */
export async function endCorrection(db: TenantDb, id: string, by: string, now: Date): Promise<boolean> {
  return 1 === await db.change(db.update("a2a_corrections", { id, ended_at: null }, { ended_at: now.toISOString(), ended_by: by }));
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

/** The row's new task: its invoice, or the document it is filed as when no invoice is written on it yet. */
interface NewTask { id: string; state: string; invoice_id: string | null; doc_sha256: string }
const newTaskOf = (db: TenantDb, r: CorrectionRow): Promise<NewTask | null> => db.one<NewTask>("a2a_tasks", { id: r.new_task_id });
/** Whether an invoice is that task's: by its id, or read from exactly its document (the task's key is printed in it) while the answer of its filing was lost. */
const isOf = (t: NewTask | null | undefined, v: Pick<InvoiceView, "id" | "doc_sha256">): boolean => !!t && (t.invoice_id !== null ? t.invoice_id === v.id : t.doc_sha256 === v.doc_sha256);

/** The open correction this invoice is the new side of, while the old one is not rejected: rejecting it sets the old one free. */
export async function correctionBy(db: TenantDb, engine: Pick<EngineApi, "invoice">, newInvoice: string): Promise<CorrectionRow | null> {
  const rows = await openRows(db);
  const mine = rows.length ? await engine.invoice(newInvoice) : null;
  if (!mine) return null;
  for (const r of rows) if (isOf(await newTaskOf(db, r), mine) && (await engine.invoice(r.old_invoice_id))?.status !== "rejected") return r;
  return null;
}

/** What an invoice's page shows of an open correction it is one side of. `reason`: the supplier's words, for a signed-in person only. */
export interface CorrectionView { id: string; side: "old" | "new"; other: string | null; other_status: string | null; reason?: string }
/** The open corrections among a company's invoices, by invoice id: both sides, until the old one is rejected. Reads only. */
export async function correctionViews(db: TenantDb, items: readonly InvoiceView[], o: { reason: boolean }): Promise<Map<string, CorrectionView>> {
  const out = new Map<string, CorrectionView>(), rows = await openRows(db), tasks = new Map<string, NewTask>();
  for (let i = 0; i < rows.length; i += 80) for (const t of await db.select<NewTask>("a2a_tasks", { id: { in: rows.slice(i, i + 80).map((r) => r.new_task_id) } })) tasks.set(t.id, t);
  for (const r of rows) {
    const old = items.find((v) => v.id === r.old_invoice_id);
    if (!old || old.status === "rejected") continue;
    const now = items.find((v) => isOf(tasks.get(r.new_task_id), v)) ?? null, reason = o.reason ? { reason: r.reason } : {};
    out.set(old.id, { id: r.id, side: "old", other: now?.id ?? null, other_status: now?.status ?? null, ...reason });
    if (now && now.status !== "rejected") out.set(now.id, { id: r.id, side: "new", other: old.id, other_status: old.status, ...reason });
  }
  return out;
}

/** What a set_aside is bound to, in `other`: this correction, and its invoice as it stands (rejected already, or none). */
export const setAsideOther = (row: string, now: string | null): string => `${row}:${now ?? "none"}`;
export type SetAside = { ok: true; row: CorrectionRow; now: string | null; other: string } | { ok: false; code: "not_open" | "decide_new" | "not_read"; reason: string };
/**
 * The open correction of this old invoice that no rejection can end any more: its new invoice never came in, or is
 * rejected already (a stop between the rejection and the row). One that can still be rejected is decided there, so the
 * owner always sees both. The engine is asked for the document itself: an invoice whose answer was lost is found.
 */
export async function setAsideNow(db: TenantDb, engine: Pick<EngineApi, "invoice" | "readFiled">, old: string): Promise<SetAside> {
  const r = (await openRows(db, { old_invoice_id: old }))[0];
  if (!r || (await engine.invoice(old))?.status === "rejected") return { ok: false, code: "not_open", reason: `no correction of ${old} is open: nothing holds it for that` };
  const t = await newTaskOf(db, r);
  let now = t?.invoice_id ? await engine.invoice(t.invoice_id) : null;
  if (t?.invoice_id && !now) return { ok: false, code: "not_read", reason: `${t.invoice_id}, the correction of ${old}, cannot be read now: try again in a moment` };
  if (t && !t.invoice_id) {
    const held = await engine.readFiled(t.doc_sha256);
    now = held.invoice;
    if (held.filed && !now && held.kind === "duplicate_document") return { ok: false, code: "not_read", reason: `the correction of ${old} came in and is not read yet: try again in a moment` };
  }
  if (now && now.status !== "rejected") return { ok: false, code: "decide_new", reason: `${now.id} is the supplier's correction of ${old}: reject ${now.id}, and ${old} can be paid as it was` };
  return { ok: true, row: r, now: now?.id ?? null, other: setAsideOther(r.id, now?.id ?? null) };
}

/** What the owner is asked before that rejection, shown before the passkey (src/lib/holdWords.ts HoldWords). `frees`: other suppliers' invoices it sets free too. */
export const setAsideWords = (now: string, old: string, frees: readonly string[] = []) => ({
  en: `${now} is its supplier's correction of ${old}. Rejecting ${now} lets ${old} be paid as it was${frees.length ? `, and also sets free ${frees.join(", ")}, held as a possible copy` : ""}, so confirm with your passkey (Face ID); then the rejection goes through.`,
  nl: `${now} is de verbetering van ${old} door de leverancier zelf. Wijs je ${now} af, dan kan ${old} weer betaald worden zoals hij was${frees.length ? `. Ook ${frees.join(", ")} komt dan vrij, nu nog vastgehouden als mogelijke kopie` : ""}. Bevestig daarom met je passkey (Face ID); dan gaat de afwijzing door.`,
});
/** The same for a correction with no invoice left to reject. */
export const setAsideOnlyWords = (old: string, now: string | null) => ({
  en: `The supplier says ${old} is wrong. ${now ? `Its correction, ${now}, is already rejected.` : "The right invoice never came in."} You set that aside: ${old} can be paid as it was, and the payment still takes its own signature. Confirm with your passkey (Face ID).`,
  nl: `De leverancier zegt dat ${old} niet klopt. ${now ? `De verbetering, ${now}, is al afgewezen.` : "De goede factuur is nooit binnengekomen."} Je legt dat naast je neer: ${old} kan weer betaald worden zoals hij was, en de betaling vraagt nog steeds haar eigen handtekening. Bevestig met je passkey (Face ID).`,
});
