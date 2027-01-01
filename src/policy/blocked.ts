// Approved, then blocked at execution (outside audit 2.1, 20 November). The chaos run for money movement found approved
// payments refused by their executor before anything was sent (the EUR floor, mostly) that stayed APPROVED with no
// alarm until they expired: nothing wrong was paid, but nobody was told. Now such a refusal is recorded at once
// (execution.blocked, with the reason and the time), the proposal shows as BLOCKED_NEEDS_REVIEW wherever its status
// is shown, /health raises approved_blocked, and a restart does not try it again by itself. It stays blocked until it
// expires or a person closes it; a payment on other terms is a new proposal with a new approval (the old signature
// never runs other terms: the hash checks in beginExecution and hashFirst are unchanged).
//
// The status is derived, not stored: the proposal is still APPROVED in the state machine (src/policy/approvals.ts),
// so every other rule about APPROVED holds as before.

import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";

/** The audit row of an approved proposal refused by its executor before it began. */
export const BLOCKED_EVENT = "execution.blocked";
/** The audit row of a look-up that clearly found nothing while an earlier one had found another payment: that finding is over. */
export const LOOKUP_CLEAR_EVENT = "execution.lookup_clear";
/** The status shown for it: approved, blocked at execution, waiting for a person. */
export const BLOCKED_STATUS = "BLOCKED_NEEDS_REVIEW";
/** The /health alarm. */
export const BLOCKED_ALERT = "approved_blocked";

/** Which check refused it, from the refusal's words (for the alarm, the dashboard and the chaos report). */
export function blockedCheck(reason: string): string {
  const rules: [RegExp, string][] = [
    [/terms do not match the approved hash/, "terms_changed"],
    // The notaries' refusals all name them (src/notary/guard.ts notaryRefusal); an approval signature's never do.
    [/execution_refused_unsigned: .*notar/, "notary_unsigned"],
    [/execution_refused_unsigned/, "unsigned"],
    [/ledger_tampered/, "ledger_tampered"],
    [/EUR would now drop under its floor/, "eur_floor"],
    [/USD would now drop under its floor/, "usd_floor"],
    // A person's stop (personStop.ts personStopWords) and an alarm's pause (alarmPause.ts alarmPauseWords) by their codes.
    [/^(stopped_by_person|alarm_paused): |emergency stop|stopped automatically|is paused|blocked by the CFO policy/, "policy_hold"],
    [/agent was paused after code approved/, "paused_since"],
    [/no longer the active account/, "payee_changed"],
    [/Verification of Payee: the payee.s bank answered no match/, "payee_no_match"],
    [/held as a possible invoice clone/, "clone_hold"],
    [/Your supplier collects this itself/, "direct_debit"],
    // A payment that was made, and one that is under way (its payout row SUBMITTING or SENT, or its file made): two words
    // for a person, "paid before" and "not over yet".
    [/already paid|already is paid|already has a payout \(PAID\)/, "already_paid"],
    [/already has a payout/, "payout_underway"],
    [/quote/, "quote"],
  ];
  return rules.find(([re]) => re.test(reason))?.[1] ?? "other";
}

/**
 * Terms changed, an approval with no signature behind it, or a notary co-signature on record that is forged or a policy
 * chain that does not stand (notary_tampered, sentinel-notary): a possible tamper, critical. The rest: a warning.
 */
const CRITICAL = new Set(["terms_changed", "unsigned", "ledger_tampered", "notary_tampered"]);

/**
 * Another payment of the invoice exists: paid, under way, a file for the company's own bank
 * (src/payouts/outside.ts), or one at the bank the ledger no longer knows after a restore (src/payouts/bankFile.ts).
 * Not payment_unchecked: that look-up gave no answer, nothing was found, and the same signed payment may be tried again.
 */
export const ANOTHER_PAYMENT = ["already_paid", "payout_underway", "filed_at_own_bank", "paid_before_restore"] as const;

/** Refusals after which nobody is told to pay the invoice again: another payment of it, or a possible tamper. */
export const NEVER_ANEW = new Set<string>([...CRITICAL, ...ANOTHER_PAYMENT]);

/**
 * Refusals that running the same signed terms again cannot get past: the terms, the signature or the payee are not what
 * they were, another payment of the invoice exists, an agent was paused since code approved it, or the locked quote is over. The way on is to cancel it and pay the invoice again
 * (the payment's page says so, and offers no second try), but never after NEVER_ANEW.
 */
export const CANNOT_RUN_AS_SIGNED = new Set<string>(["terms_changed", "unsigned", "ledger_tampered", "notary_tampered", "payee_changed", "payee_no_match", "quote", "paused_since", ...ANOTHER_PAYMENT]);

/**
 * Records that the executor refused `proposalId` before it began, while it is APPROVED (not a failed run's retry, not a
 * restart's resume). Committed on its own, so it survives the error the caller throws. A refusal for the same reason
 * as the last one recorded is not written again. Never throws: recording must not hide the refusal itself. `check`: the
 * refusing check's own code when the caller knows it (a notary refusal: notary_unsigned or notary_tampered, which the
 * words alone cannot tell apart); else it is read from the words (blockedCheck).
 */
export function recordBlocked(db: DB, proposalId: string, reason: string, now = new Date(), check?: string): void {
  try {
    db.transaction(() => {
      const p = db.prepare("SELECT status, terms_sha256 FROM proposals WHERE proposal_id = ?").get(proposalId) as { status: string; terms_sha256: string } | undefined;
      if (p?.status !== "APPROVED") return;
      const before = blocksOf(db, proposalId), last = before.at(-1);
      // The same words AND the same check: not written again, unless a clear look-up ended it since (then it is new). Another
      // check (an old co-signature, then a forgery with the same words) is written, so /health shows the newest check.
      const code = check ?? blockedCheck(reason);
      if (last && !last.ended && last.reason === reason.slice(0, 400) && last.check === code) return;
      // A look-up that gave no answer takes nothing back. What these terms were once refused for and cannot get past stays
      // the last word, another payment or a tamper before the rest; when a passing refusal was written after it, it is
      // written again, so every reader of the last row (the payment's page, /health, the portal's lists) says it. A finding
      // that a clear look-up ended since is not brought back (recordLookupClear).
      const live = before.filter((b) => !b.ended);
      const stands = code === "payment_unchecked" ? live.findLast((b) => NEVER_ANEW.has(b.check)) ?? live.findLast((b) => CANNOT_RUN_AS_SIGNED.has(b.check)) : undefined;
      if (stands && stands === last) return;
      audit(db, "system", BLOCKED_EVENT, proposalId, { reason: stands?.reason ?? reason.slice(0, 400), check: stands?.check ?? code, ...(stands ? { first_found: stands.first_found ?? stands.ts, look_up: reason.slice(0, 400) } : {}), terms_sha256: p.terms_sha256, status: "APPROVED", next: "nothing was paid; it is not tried again by itself; it stays blocked until it expires or a person closes it" }, now);
    }).immediate();
  } catch {
    // The refusal stands whatever happens here; a ledger that cannot be written is its own alarm.
  }
}

/** What a look-up can find and a later, clear one can end: a file whose note was dropped because it was never made, say. */
export type LookupFinding = "filed_at_own_bank" | "paid_before_restore";
/** A finding a clear look-up ends: whatever said so, or only the one with exactly these words, when only its source was asked. */
export type LookupEnd = LookupFinding | { check: LookupFinding; reason: string };
const isEnd = (e: unknown, b: { check: string; reason: string }): boolean =>
  e === b.check || (typeof e === "object" && e !== null && (e as { check?: unknown }).check === b.check && String((e as { reason?: unknown }).reason).slice(0, 400) === b.reason);

/**
 * Records that the look-up for another payment was answered and found nothing, while an earlier one had found `ends` and
 * that still stood: from here that finding is over, and a later look-up without an answer does not bring it back. `ends`
 * names only what this look-up really asked. A payment in this ledger (already_paid, payout_underway) and a possible
 * tamper are not its to end. `ended`: also of a payment that is over, whose finding is still told of its bill. Nothing standing: nothing is written. Never throws, as recordBlocked; unwritten, the finding stands.
 */
export function recordLookupClear(db: DB, proposalId: string, ends: readonly LookupEnd[], now = new Date(), o: { ended?: boolean } = {}): void {
  try {
    db.transaction(() => {
      const p = db.prepare("SELECT status, terms_sha256 FROM proposals WHERE proposal_id = ?").get(proposalId) as { status: string; terms_sha256: string } | undefined;
      if (!p || p.status !== "APPROVED" && !o.ended) return;
      const live = blocksOf(db, proposalId).filter((b) => !b.ended), over = ends.filter((e) => live.some((b) => isEnd(e, b)));
      if (over.length) audit(db, "system", LOOKUP_CLEAR_EVENT, proposalId, { ends: over, terms_sha256: p.terms_sha256 }, now);
    }).immediate();
  } catch {
    // The finding stands, which only keeps a payment back.
  }
}

/** `first_found`: when it was first found, on a row that repeats it. `ended`: a clear look-up since found nothing (recordLookupClear). */
interface Block { ts: string; reason: string; check: string; first_found?: string; ended: boolean }
/** Every refusal recorded for a proposal, oldest first. */
function blocksOf(db: DB, proposalId: string): Block[] {
  const rows = db.prepare("SELECT ts, event, payload_json FROM audit_log WHERE event IN (?, ?) AND subject = ? ORDER BY seq").all(BLOCKED_EVENT, LOOKUP_CLEAR_EVENT, proposalId) as { ts: string; event: string; payload_json: string }[];
  const out: Block[] = [];
  for (const r of rows) {
    const p = JSON.parse(r.payload_json) as { reason?: unknown; check?: unknown; first_found?: unknown; ends?: unknown };
    if (r.event === LOOKUP_CLEAR_EVENT) { for (const b of out) if (Array.isArray(p.ends) && p.ends.some((e) => isEnd(e, b))) b.ended = true; continue; }
    out.push({ ts: r.ts, reason: String(p.reason ?? ""), check: String(p.check ?? "other"), ...(typeof p.first_found === "string" ? { first_found: p.first_found } : {}), ended: false });
  }
  return out;
}

const FOUND_NOTHING = "an earlier look-up had found another payment of this bill; asked again, it found none";

/** The refusal that stands: the newest one no clear look-up ended. All of them ended: the newest, with `ended` set, so it is shown and never taken as the reason it can't run. */
export function lastBlock(db: DB, proposalId: string): Block | null {
  const all = blocksOf(db, proposalId);
  return all.findLast((b) => !b.ended) ?? all.at(-1) ?? null;
}
/** Whether what stands keeps these terms from ever running: another payment of the invoice, or a possible tamper, that no clear look-up ended. */
export const neverAnew = (b: Block | null): b is Block => !!b && !b.ended && NEVER_ANEW.has(b.check);

export interface Blocked {
  proposal_id: string;
  kind: string;
  /** The latest refusal, in the executor's words, and which check made it. */
  reason: string;
  check: string;
  severity: "critical" | "warning";
  /** When it was first refused, and last. */
  since: string;
  last: string;
  expires_at: string;
}

/**
 * Approved proposals blocked at execution and not resolved: still APPROVED, not past their expiry, with an
 * execution.blocked row. One that expires, is closed, or runs after all leaves this list (and the alarm clears).
 */
export function blockedApprovals(db: DB, now = new Date()): Blocked[] {
  const has = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'audit_log'").get();
  if (!has) return [];
  const rows = db.prepare(`SELECT p.proposal_id, p.kind, p.terms_json, p.expires_at FROM proposals p WHERE p.status = 'APPROVED'
      AND EXISTS (SELECT 1 FROM audit_log a WHERE a.event = ? AND a.subject = p.proposal_id) ORDER BY p.proposal_id`).all(BLOCKED_EVENT) as { proposal_id: string; kind: string; terms_json: string; expires_at: string }[];
  const out: Blocked[] = [];
  for (const r of rows) {
    const expires = earlier(r.expires_at, r.terms_json);
    if (Date.parse(expires) <= now.getTime()) continue;
    const first = db.prepare("SELECT MIN(ts) AS ts FROM audit_log WHERE event = ? AND subject = ?").get(BLOCKED_EVENT, r.proposal_id) as { ts: string };
    const stood = lastBlock(db, r.proposal_id)!;
    // A clear look-up since found nothing of it: still for a person to try again, and no longer said to be paid elsewhere.
    const last = stood.ended ? { ...stood, check: "other", reason: FOUND_NOTHING } : stood;
    out.push({ proposal_id: r.proposal_id, kind: r.kind, reason: last.reason, check: last.check, severity: CRITICAL.has(last.check) ? "critical" : "warning", since: first.ts, last: last.ts, expires_at: expires });
  }
  return out;
}

/** The expiry that counts: the one inside the signed terms when it is earlier than the column's (as beginExecution reads it). */
function earlier(column: string, termsJson: string): string {
  let inTerms: unknown;
  try { inTerms = (JSON.parse(termsJson) as { expires_at?: unknown }).expires_at; } catch { return column; }
  return typeof inTerms === "string" && Date.parse(inTerms) < Date.parse(column) ? inTerms : column;
}

/** Whether `proposalId` is approved and blocked at execution now. */
export function isBlocked(db: DB, proposalId: string, now = new Date()): boolean {
  return blockedApprovals(db, now).some((b) => b.proposal_id === proposalId);
}

/** The status to show for a proposal: BLOCKED_NEEDS_REVIEW for an approved one blocked at execution, else its own. */
export function shownStatus(db: DB, p: { proposal_id: string; status: string }, now = new Date()): string {
  return p.status === "APPROVED" && isBlocked(db, p.proposal_id, now) ? BLOCKED_STATUS : p.status;
}
