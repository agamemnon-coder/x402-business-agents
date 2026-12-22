// Layer 4, "what you see is what you sign" (30 Nov). A relay or Cloudflare account that serves the phone a different
// script can show one waiting payment and ask the CFO's passkey to sign another. A browser-rendered confirmation of
// amount and payee (Secure Payment Confirmation) does not work on iPhone, so the owner chose two things outside the
// page's script instead:
//
//   - The confirmation. After a person approves a payment, Purser tells the company on a second channel what was signed,
//     rendered here from the signed terms (amount, currency, payee, the account's last four, the invoice, the proposal
//     and its hash) with how to cancel. Purser Cloud sends it to the company's alert targets (cloud/src/alerts.ts:
//     e-mail, WhatsApp, Slack, Teams), the runner to its Slack or Teams webhook (src/integrations/approvalNotify.ts).
//   - The cancel window (approval.cooldown_minutes, off by default). With it set, an approved payment does not run before
//     approved_at + the window, and the CFO can cancel it in the meantime (cancelApproved, src/policy/approvals.ts). The
//     execution guard enforces it (beginExecution, and hashFirst before any outside call). The window a payment waits is
//     the longer of the one recorded in its approval's audit row (cancel_window, hash-chained, and the chain is verified
//     before every payment) and the policy's now; it starts at the later of the approval row's time and that audit
//     row's, so editing the approval row or the policy row does not shorten it.
//
// What this does not do: a swapped script still gets the CFO's signature over terms the CFO did not mean. The CFO sees
// the real terms on another channel and, with a window set, can cancel before money moves; without a window, or when
// nobody reads the message in time, the payment runs. A payment approved by code within the CFO's limit to pay alone
// has no person's signature to swap and does not wait.

import type { DB } from "../db/open.js";
import { termsHash, type Terms } from "../lib/terms.js";
import { BATCH_KIND } from "./batchLines.js";
import { blockedApprovals } from "./blocked.js";
import { practiceNowIfSigned, practiceNowStands, type PracticeNow } from "./practiceNow.js";
import { POLICY_METHOD } from "./signedApproval.js";
import { cooldownMinutes } from "./cooldownRule.js";
import type { Confirmation, ConfirmedLine } from "./confirmText.js";

export { COOLDOWN_CHOICES, COOLDOWN_KEY, cooldownMinutes, planningFor } from "./cooldownRule.js";
export { confirmationText, type Confirmation } from "./confirmText.js";

/** The kinds that pay a supplier: an invoice's payment, a supplier payment, and a signed batch of them. */
// v1.7.0: and a bank file payment (src/payouts/bankFile.ts): its file waits out the window like any payout.
// 2 Dec: and a call the MCP approval firewall holds (src/mcpFirewall/firewall.ts): it is forwarded only after the window,
// and the CFO can cancel it in the meantime, as any payment.
export const COOLDOWN_KINDS: ReadonlySet<string> = new Set(["invoice_payment", "supplier_payment", "bank_file_payment", "mcp_firewall_call", BATCH_KIND]);
/** Kinds in the window that no executor runs: the firewall forwards its own call when the AI client calls it again. */
const FORWARDED_BY_CALLER: ReadonlySet<string> = new Set(["mcp_firewall_call"]);
/** How every refusal for a payment still in its window begins: a wait, never recorded as a block. */
export const CANCEL_WINDOW = "cancel window";
/** The audit row of a cancellation. */
export const CANCELLED_EVENT = "proposal.cancelled";

/** What an approval's audit row records of the window it starts (decide(), src/policy/approvals.ts); null when none. */
export function windowToRecord(db: DB, kind: string, method: string, now: Date): { minutes: number; not_before: string } | null {
  if (!COOLDOWN_KINDS.has(kind) || method === POLICY_METHOD) return null;
  const minutes = cooldownMinutes(db);
  return minutes > 0 ? { minutes, not_before: new Date(now.getTime() + minutes * 60_000).toISOString() } : null;
}

/**
 * What an approval's audit row records beside its window when the payment goes out at once (./practiceNow.ts): a practice
 * payment of an invoice Purser made, on the simulated bank. Null: it waits its window. Only a window has something to pass
 * over, and only a person's passkey does it.
 */
export function atOnceToRecord(db: DB, proposalId: string, method: string, window: { minutes: number } | null, now: Date): PracticeNow | null {
  return window && method === "passkey" ? practiceNowIfSigned(db, proposalId, now) : null;
}

export interface CancelWindow { proposal_id: string; kind: string; approved_at: string; minutes: number; not_before: string }

/** The kind inside the signed terms (the hash covers it), else the column's. */
function kindOf(p: { kind: string; terms_json: string }): string {
  try {
    const k = (JSON.parse(p.terms_json) as { kind?: unknown }).kind;
    return typeof k === "string" ? k : p.kind;
  } catch { return p.kind; }
}

/**
 * The cancel window of an approved payment, or null when it has none: not a payment, not approved, approved by code
 * within the limit to pay alone, no window recorded and none set now, or a practice payment whose approval recorded that
 * it goes out at once while every reason for that still holds (./practiceNow.ts; any doubt, and its window is back).
 * Read as the execution guard reads it.
 */
export function cancelWindowOf(db: DB, proposalId: string): CancelWindow | null {
  const p = db.prepare("SELECT kind, terms_json FROM proposals WHERE proposal_id = ?").get(proposalId) as { kind: string; terms_json: string } | undefined;
  if (!p) return null;
  const kind = kindOf(p);
  // Either kind naming a payment counts: a column changed beside the terms buys no way out.
  if (!COOLDOWN_KINDS.has(kind) && !COOLDOWN_KINDS.has(p.kind)) return null;
  const a = db.prepare("SELECT method, created_at FROM approvals WHERE proposal_id = ? AND decision = 'APPROVED'").get(proposalId) as { method: string; created_at: string } | undefined;
  if (!a) return null;
  const rec = db.prepare("SELECT seq, ts, payload_json FROM audit_log WHERE event = 'proposal.approved' AND subject = ? ORDER BY seq DESC LIMIT 1").get(proposalId) as { seq: number; ts: string; payload_json: string } | undefined;
  const said = (() => { try { return JSON.parse(rec?.payload_json ?? "{}") as { cancel_window?: { minutes?: unknown }; practice_now?: unknown }; } catch { return {}; } })();
  const m = said.cancel_window?.minutes, recorded = typeof m === "number" && Number.isSafeInteger(m) && m > 0 ? m : 0;
  // Code's own approval within the limit to pay alone: no person signed, so no signature to swap; it does not wait,
  // unless its audit row says a window was started.
  if (a.method === POLICY_METHOD && recorded === 0) return null;
  const minutes = Math.max(recorded, cooldownMinutes(db));
  if (minutes <= 0) return null;
  if (rec && said.practice_now && practiceNowStands(db, proposalId, said.practice_now, rec.seq)) return null;
  const times = [Date.parse(a.created_at), Date.parse(rec?.ts ?? "")].filter((t) => Number.isFinite(t));
  const approved = times.length ? Math.max(...times) : Number.POSITIVE_INFINITY;
  if (!Number.isFinite(approved)) return { proposal_id: proposalId, kind, approved_at: "unknown", minutes, not_before: "unknown" };
  return { proposal_id: proposalId, kind, approved_at: new Date(approved).toISOString(), minutes, not_before: new Date(approved + minutes * 60_000).toISOString() };
}

/** Whether this approval recorded that it goes out at once: with no window left, that is why. */
const practiceOnce = (db: DB, proposalId: string): boolean =>
  !!db.prepare("SELECT 1 FROM audit_log WHERE event = 'proposal.approved' AND subject = ? AND json_extract(payload_json, '$.practice_now') IS NOT NULL LIMIT 1").get(proposalId);

/** Why an approved payment may not run yet (it is in its cancel window), or null. Never recorded as a block. */
export function cooldownRefusal(db: DB, proposalId: string, now: Date): string | null {
  const w = cancelWindowOf(db, proposalId);
  if (!w) return null;
  const until = Date.parse(w.not_before);
  // An approval time that cannot be read is no reason to pay: it waits for a person.
  if (Number.isFinite(until) && now.getTime() >= until) return null;
  return `${CANCEL_WINDOW}: ${proposalId} was approved at ${w.approved_at} and waits until ${w.not_before} (the CFO's cancel window, ${w.minutes} minutes), so the CFO can still cancel it; nothing is paid before then`;
}

/** The batch a payment is a line of, when that batch was approved (the CFO signed the list): it runs, or is cancelled, with it. */
export function signedBatchOf(db: DB, proposalId: string): string | null {
  const r = db.prepare(`SELECT bl.batch_id FROM batch_lines bl JOIN proposals b ON b.proposal_id = bl.batch_id
    WHERE bl.proposal_id = ? AND b.status IN ('APPROVED', 'EXECUTING', 'EXECUTED', 'FAILED') LIMIT 1`).get(proposalId) as { batch_id: string } | undefined;
  return r?.batch_id ?? null;
}

/** Approved payments still in their cancel window, soonest first (for the CFO's pages and the runner's log). */
export function waitingInWindow(db: DB, now: Date): CancelWindow[] {
  const ids = (db.prepare("SELECT proposal_id FROM proposals WHERE status = 'APPROVED' ORDER BY proposal_id").all() as { proposal_id: string }[]).map((r) => r.proposal_id);
  return ids.map((id) => cancelWindowOf(db, id)).filter((w): w is CancelWindow => !!w && !signedBatchOf(db, w.proposal_id) && !(Date.parse(w.not_before) <= now.getTime()))
    .sort((x, y) => x.not_before.localeCompare(y.not_before));
}

/**
 * Approved payments whose cancel window has ended and that have not run: the runner's tick and the cloud engine hand
 * these to the executor, which checks everything again. A line of a signed batch runs with its batch, and one its
 * executor blocked waits for a person, so neither is listed.
 */
export function dueAfterWindow(db: DB, now: Date): string[] {
  const blocked = new Set(blockedApprovals(db, now).map((b) => b.proposal_id));
  const ids = (db.prepare("SELECT proposal_id FROM proposals WHERE status = 'APPROVED' ORDER BY proposal_id").all() as { proposal_id: string }[]).map((r) => r.proposal_id);
  return ids.filter((id) => {
    const w = cancelWindowOf(db, id);
    return !!w && !FORWARDED_BY_CALLER.has(w.kind) && Date.parse(w.not_before) <= now.getTime() && !blocked.has(id) && !signedBatchOf(db, id);
  });
}

// --- The confirmation (its words: src/policy/confirmText.ts) ---------------------------------------------------------

type T = Record<string, unknown>;
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

/** The last four letters or digits of the account as the terms show it (already masked there), or null. */
function lastFour(t: T): string | null {
  // A bank file names the payee's account under its creditor (src/payouts/bankFile.ts).
  const raw = str(t.iban_last4) ?? str(t.account) ?? str((t.creditor as T | undefined)?.iban_last4) ?? "";
  const alnum = raw.replace(/[^A-Za-z0-9]/g, "");
  return alnum.length >= 4 ? alnum.slice(-4) : null;
}

function lineOf(id: string, t: T): ConfirmedLine {
  return { proposal_id: id, amount: String(t.amount ?? ""), currency: String(t.currency ?? ""), payee: str(t.beneficiary_name) ?? str(t.vendor) ?? str(t.payee) ?? "the payee",
    account_last4: lastFour(t), invoice_no: str(t.invoice_no) ?? str(t.invoice) };
}

/**
 * The confirmation of an approved payment, from its terms only while they still hash to the stored hash and to the
 * hash the approval records; null otherwise, or when it is no payment.
 */
export function confirmationOf(db: DB, proposalId: string): Confirmation | null {
  const p = db.prepare("SELECT kind, terms_json, terms_sha256 FROM proposals WHERE proposal_id = ?").get(proposalId) as { kind: string; terms_json: string; terms_sha256: string } | undefined;
  const a = db.prepare("SELECT approved_sha256, approver, created_at FROM approvals WHERE proposal_id = ? AND decision = 'APPROVED'").get(proposalId) as { approved_sha256: string; approver: string; created_at: string } | undefined;
  if (!p || !a) return null;
  let t: T;
  try {
    t = JSON.parse(p.terms_json) as T;
    const h = termsHash(t as Terms);
    if (h !== p.terms_sha256 || h !== a.approved_sha256) return null;
  } catch { return null; }
  const kind = String(t.kind);
  if (!COOLDOWN_KINDS.has(kind)) return null;
  const w = cancelWindowOf(db, proposalId);
  const base = { ...(w || !practiceOnce(db, proposalId) ? {} : { practice: true as const }), kind, terms_sha256: p.terms_sha256, approver: a.approver, approved_at: w?.approved_at ?? a.created_at, minutes: w?.minutes ?? 0, not_before: w?.not_before ?? null, expires_at: String(t.expires_at ?? "") };
  if (kind === BATCH_KIND) {
    const lines = (Array.isArray(t.lines) ? (t.lines as T[]) : []).map((l) => lineOf(String(l.proposal_id ?? ""), (l.terms ?? {}) as T));
    const totals = Object.entries((t.totals ?? {}) as Record<string, string>);
    const one = totals.length === 1 ? totals[0]! : null;
    return { ...base, proposal_id: proposalId, amount: one ? one[1] : totals.map(([c, v]) => `${c} ${v}`).join(" + "), currency: one ? one[0] : "",
      payee: `${lines.length} payee${lines.length === 1 ? "" : "s"}`, account_last4: null, invoice_no: null, lines, test_money: t.test_money === true };
  }
  return { ...base, ...lineOf(proposalId, t), lines: [], test_money: t.test_money === true };
}

