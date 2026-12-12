/**
 * What Purser Cloud's pending_approvals says is waiting, for the Approvals app: its invoices (filed for the CFO's Face
 * ID) and its other open proposals, mapped field by field. Cloud's answer is data (CLAUDE.md invariant 6): parsed
 * with zod, an unknown field ignored, a missing one shown as missing (null), never as zeros or a made-up time; the
 * link to approve is kept only when it is on the configured Cloud host. Display only: the vault recomputes the terms'
 * hash itself and the CFO signs in Purser Cloud; nothing here approves.
 */
import { z } from "zod";

const Str = (max: number) => z.string().max(max);
// A field Cloud sent that does not fit is shown as missing (catch(null)), never the entry dropped: the count stays Cloud's.
const Opt = (t: z.ZodType<string>) => t.nullish().catch(null);
const Invoice = z.object({ id: Str(64), vendor: Opt(Str(200)), invoice_no: Opt(Str(80)), currency: Opt(Str(8)), total: Opt(Str(40)), due_date: Opt(Str(40)), proposal_id: Opt(Str(64)), approve_in: Opt(Str(400)) });
const Proposal = z.object({ id: Str(64), kind: Opt(Str(60)), filed_at: Opt(Str(40)), filed_by: Opt(Str(120)), terms_sha256: Opt(z.string().regex(/^[0-9a-f]{64}$/)), approve_in: Opt(Str(400)) });
// Both arrays are required: an answer without them is not Cloud's, and must not read as "nothing waiting".
const Answer = z.object({ invoices: z.array(z.unknown()).max(500), proposals: z.array(z.unknown()).max(500) });
const UNREADABLE = (n: number, kind: Waiting["kind"]): Waiting => ({ proposal_id: `unreadable-${n}`, kind, payee: null, amount: null, currency: null, due: null, filed_at: null, terms_sha256: null, approve_in: null, memo: "An entry from Purser Cloud this desk could not read: open Purser Cloud" });

export interface Waiting { proposal_id: string; kind: "invoice" | "proposal"; payee: string | null; amount: string | null; currency: string | null; due: string | null; filed_at: string | null; terms_sha256: string | null; approve_in: string | null; memo: string }
const MEMO = "Untrusted text from the supplier is not shown here";
const onHost = (u: string | null | undefined, host: string) => { if (!u) return null; try { const x = new URL(u); return x.protocol === "https:" && x.host === host ? x.toString() : null; } catch { return null; } };
const amount = (s: string | null | undefined) => (s && /^-?\d{1,15}(\.\d{1,4})?$/.test(s) ? s : null);

export function cloudWaiting(raw: unknown, host: string): Waiting[] {
  const a = Answer.parse(raw), out: Waiting[] = [];
  a.invoices.forEach((x, n) => { const i = Invoice.safeParse(x); if (!i.success) { out.push(UNREADABLE(n, "invoice")); return; } const v = i.data;
    out.push({ proposal_id: v.proposal_id || v.id, kind: "invoice", payee: v.vendor ?? null, amount: amount(v.total), currency: v.currency && /^[A-Z]{3}$/.test(v.currency) ? v.currency : null, due: v.due_date ?? null, filed_at: null, terms_sha256: null, approve_in: onHost(v.approve_in, host), memo: MEMO }); });
  a.proposals.forEach((x, n) => { const p = Proposal.safeParse(x); if (!p.success) { out.push(UNREADABLE(n, "proposal")); return; } const v = p.data;
    out.push({ proposal_id: v.id, kind: "proposal", payee: null, amount: null, currency: null, due: null, filed_at: v.filed_at ?? null, terms_sha256: v.terms_sha256 ?? null, approve_in: onHost(v.approve_in, host), memo: `${v.kind ?? "proposal"}${v.filed_by ? `, filed by ${v.filed_by}` : ""}` }); });
  return out;
}
