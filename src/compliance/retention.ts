// Retention on the runner's ledger (26 Nov): how long each kind of record is kept by default, and a check that reports
// the rows older than that. The check never deletes. Since 5 Dec (control D3) `retentionApply` carries out each rule's
// action for the rows past their period: the books and the evidence (`keep`) are never deleted row by row: the audit
// log is append-only (the database refuses an edit or a delete) and the ledger is a hash chain, so they leave whole, by
// the archive procedure in docs/compliance/retention.md; operational rows that no chain covers (`delete`) are deleted;
// free text sealed beside the audit chain (`shred`) is crypto-shredded by the erasable-blob design (src/audit/erasable.ts):
// key and blob destroyed, the chain untouched and still verifying, each erasure an audit row naming only hashes. Every
// application is itself an audit row. Purser Cloud's own retention is in docs/privacy/retention.md and cloud/src/privacy.ts.
//
// The periods are defaults to adopt and adapt: the books follow the seven years docs/privacy/retention.md gives (Article
// 2:10 BW, Article 52 AWR, until 31 December of the seventh year), which is longer than the six months the EU AI Act
// asks logs to be kept at least (Arts. 19(1) and 26(6)). A deployer confirms them with its adviser.

import type { Json } from "@metalntwx/metal-pay/mandates";
import { eraseAuditText } from "../audit/erasable.js";
import { audit, verifyAuditChain } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { TAP_MAX_WINDOW_S } from "../visa/tap.js";

/** Kept until 31 December of the `years`-th year after the record, or for `days` days. */
export type Period = { years_to_year_end: number } | { days: number };

export interface RetentionRule {
  table: string;
  /** The column that dates a row (ISO 8601 text, as the code writes it). */
  at: string;
  /** The table's level in docs/security/data-classification.md. */
  level: "Secret" | "Restricted" | "Internal";
  kind: string;
  keep: Period;
  basis: string;
  /** What happens past the period: kept whole (archived by procedure), deleted, or crypto-shredded beside the chain. */
  action: "keep" | "delete" | "shred";
}

const BOOKS: Period = { years_to_year_end: 7 };
const BOOKS_BASIS = "bookkeeping: Article 2:10 BW, Article 52 AWR (docs/privacy/retention.md)";
const EVIDENCE_BASIS = "evidence for a payment's decision, kept with the books; longer than the 6 months of EU AI Act Arts. 19(1) and 26(6)";

export const RETENTION: readonly RetentionRule[] = [
  { table: "audit_log", at: "ts", level: "Restricted", kind: "The hash-chained audit log: every decision, refusal and approval", keep: BOOKS, basis: EVIDENCE_BASIS, action: "keep" },
  { table: "ledger_entries", at: "created_at", level: "Restricted", kind: "The double-entry ledger", keep: BOOKS, basis: BOOKS_BASIS, action: "keep" },
  { table: "proposals", at: "created_at", level: "Restricted", kind: "Proposals with their exact terms", keep: BOOKS, basis: EVIDENCE_BASIS, action: "keep" },
  { table: "approvals", at: "created_at", level: "Restricted", kind: "Approvals: who, how, which terms hash", keep: BOOKS, basis: EVIDENCE_BASIS, action: "keep" },
  { table: "passkey_assertions", at: "verified_at", level: "Restricted", kind: "The stored passkey signatures behind approvals", keep: BOOKS, basis: EVIDENCE_BASIS, action: "keep" },
  { table: "cosignatures", at: "created_at", level: "Restricted", kind: "First signatures of two-person approvals", keep: BOOKS, basis: EVIDENCE_BASIS, action: "keep" },
  { table: "policy_versions", at: "created_at", level: "Internal", kind: "Every version of the CFO policy, hashed", keep: BOOKS, basis: EVIDENCE_BASIS, action: "keep" },
  { table: "ap_invoices", at: "received_at", level: "Restricted", kind: "Supplier invoices as read", keep: BOOKS, basis: BOOKS_BASIS, action: "keep" },
  { table: "ap_documents", at: "received_at", level: "Restricted", kind: "The invoice documents as received", keep: BOOKS, basis: BOOKS_BASIS, action: "keep" },
  { table: "card_transactions", at: "recorded_at", level: "Restricted", kind: "The agents' card transactions", keep: BOOKS, basis: BOOKS_BASIS, action: "keep" },
  { table: "card_money_events", at: "recorded_at", level: "Restricted", kind: "What became of each card charge: settled, released, refunded, charged back", keep: BOOKS, basis: BOOKS_BASIS, action: "keep" },
  { table: "card_disputes", at: "updated_at", level: "Restricted", kind: "Disputes with a merchant about a card charge", keep: BOOKS, basis: EVIDENCE_BASIS, action: "keep" },
  { table: "airwallex_events", at: "received_at", level: "Restricted", kind: "Airwallex webhooks, after their signature verified", keep: BOOKS, basis: EVIDENCE_BASIS, action: "keep" },
  { table: "payee_changes", at: "created_at", level: "Restricted", kind: "Changes of a supplier's bank details and their checks", keep: BOOKS, basis: BOOKS_BASIS, action: "keep" },
  { table: "agent_messages", at: "created_at", level: "Restricted", kind: "Messages between the agents (may quote invoice data)", keep: { days: 365 }, basis: "proposed default: not bookkeeping; a year to investigate an incident", action: "delete" },
  { table: "balance_snapshots", at: "taken_at", level: "Restricted", kind: "The runner's balance snapshots", keep: { days: 365 }, basis: "proposed default: operational; kept whole (money-path review, 5 Dec): the books' opening balances read the first snapshot (src/accounting/books.ts openingLines)", action: "keep" },
  { table: "passkey_pending", at: "created_at", level: "Restricted", kind: "Passkeys waiting for their fingerprint to be confirmed", keep: { days: 1 }, basis: "short-lived: an enrolment window lasts minutes", action: "delete" },
  { table: "tap_nonces", at: "seen_at", level: "Internal", kind: "Nonces of signed agent requests (replay protection)", keep: { days: 1 }, basis: "short-lived: a nonce is checked within minutes", action: "delete" },
  { table: "audit_blobs", at: "created_at", level: "Secret", kind: "Free text sealed beside the audit chain (an agent's words, a person's message); the chain keeps its hash", keep: { days: 365 }, basis: "proposed default (5 Dec): as the agents' messages; longer than the 6 months of EU AI Act Arts. 19(1) and 26(6); crypto-shredded, the chain still verifies", action: "shred" },
];

/** The instant before which a row is past its period, at `now`. */
export function cutoff(keep: Period, now: Date): Date {
  if ("days" in keep) return new Date(now.getTime() - keep.days * 86_400_000);
  // Kept until 31 December of the n-th year after the record: past once that year has ended.
  return new Date(Date.UTC(now.getUTCFullYear() - keep.years_to_year_end, 0, 1));
}

export const periodWords = (keep: Period): string => ("days" in keep
  ? keep.days === 1 ? "1 day" : keep.days === 365 ? "1 year" : `${keep.days} days`
  : `${keep.years_to_year_end} years, to 31 December`);

export interface RetentionFinding { table: string; kind: string; keep: string; present: boolean; rows: number; past: number; oldest_past: string | null; cutoff: string }

/** A row's date as an instant: ISO text as the code writes it, or a number of seconds (tap_nonces.seen_at) or milliseconds. */
const instantOf = (v: unknown): number => (typeof v === "number" ? (v < 1e11 ? v * 1000 : v) : Date.parse(String(v)));

const ident = (s: string) => { if (!/^[a-z_][a-z0-9_]*$/.test(s)) throw new Error(`not a table or column name: ${s}`); return `"${s}"`; };

/** For each rule, the rows dated before its cutoff at `now`. Reads only; never deletes. */
export function retentionCheck(db: DB, now: Date, rules: readonly RetentionRule[] = RETENTION): RetentionFinding[] {
  return rules.map((r) => {
    const c = cutoff(r.keep, now);
    const present = Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(r.table));
    if (!present) return { table: r.table, kind: r.kind, keep: periodWords(r.keep), present, rows: 0, past: 0, oldest_past: null, cutoff: c.toISOString() };
    // Compared by instant, not text: a column holds ISO strings the code wrote.
    const dates = (db.prepare(`SELECT ${ident(r.at)} AS at FROM ${ident(r.table)}`).all() as { at: unknown }[]).map((x) => instantOf(x.at));
    const past = dates.filter((d) => Number.isFinite(d) && d < c.getTime()).sort((a, b) => a - b);
    return { table: r.table, kind: r.kind, keep: periodWords(r.keep), present, rows: dates.length, past: past.length, oldest_past: past.length ? new Date(past[0]!).toISOString() : null, cutoff: c.toISOString() };
  });
}

/** The rules as a Markdown table, for docs/compliance/retention.md (a test holds the page to it). */
export function retentionTable(rules: readonly RetentionRule[] = RETENTION): string {
  const L = ["| Table | What it holds | Level | Kept for | Then | Basis |", "|---|---|---|---|---|---|"];
  const then = { keep: "kept whole: archived by procedure", delete: "deleted (`--apply`)", shred: "crypto-shredded (`--apply`)" } as const;
  for (const r of rules) L.push(`| \`${r.table}\` (by \`${r.at}\`) | ${r.kind} | ${r.level} | ${periodWords(r.keep)} | ${then[r.action]} | ${r.basis} |`);
  return L.join("\n");
}

/** The generated block of docs/compliance/retention.md, markers included. */
export const retentionBlock = (): string => `<!-- retention:start -->\n${retentionTable()}\n<!-- retention:end -->`;

export const RETENTION_EVENT = "retention.applied";

export interface RetentionApplied { seq: number; deleted: Record<string, number>; shredded: string[]; kept_past: Record<string, number> }

/**
 * Carries out each rule's action on the rows past their period at `now` (control D3). Refuses on a ledger whose audit
 * chain does not verify (nothing is deleted from evidence that may be tampered), without who asked and why, and when
 * nothing is past its period. Deletions run in one transaction; the shredding reuses eraseAuditText per blob (its own
 * audit row each); one `retention.applied` row records the counts and the cutoffs. The books (`keep`) are never touched.
 */
export function retentionApply(db: DB, now: Date, why: { by: string; reason: string }, rules: readonly RetentionRule[] = RETENTION, clock: () => number = () => Date.now()): RetentionApplied {
  if (!why.by.trim() || !why.reason.trim()) throw new RetentionRefused("retention is applied by a named person, for a stated reason");
  // Money-path review, 5 Dec: a time later than the real clock would delete what is not yet past its period.
  if (!Number.isFinite(now.getTime()) || now.getTime() > clock() + CLOCK_LEEWAY_MS) throw new RetentionRefused("the time given is later than the clock: retention is applied as of now, never ahead of it");
  const chain = verifyAuditChain(db);
  if (!chain.ok) throw new RetentionRefused(`the audit chain breaks at row ${chain.seq}: nothing is deleted from a ledger that does not verify`);
  const found = retentionCheck(db, now, rules);
  if (!found.some((f) => f.past)) throw new RetentionRefused("nothing is past its period");
  const deleted: Record<string, number> = {};
  const kept_past: Record<string, number> = {};
  const shredded: string[] = [];
  db.transaction(() => {
    for (const r of rules.filter((x) => x.action === "delete")) {
      const f = found.find((x) => x.table === r.table);
      if (!f?.present || !f.past) continue;
      const c = deleteCutoff(r, now);
      const ids = (db.prepare(`SELECT rowid AS id, ${ident(r.at)} AS at FROM ${ident(r.table)}`).all() as { id: number; at: unknown }[]).filter((x) => { const t = instantOf(x.at); return Number.isFinite(t) && t < c; });
      for (const x of ids) db.prepare(`DELETE FROM ${ident(r.table)} WHERE rowid = ?`).run(x.id);
      deleted[r.table] = ids.length;
    }
  }).immediate();
  for (const r of rules.filter((x) => x.action === "shred")) {
    const f = found.find((x) => x.table === r.table);
    if (!f?.present || !f.past) continue;
    const c = cutoff(r.keep, now).getTime();
    const refs = (db.prepare(`SELECT sha256, ${ident(r.at)} AS at FROM ${ident(r.table)}`).all() as { sha256: string; at: unknown }[]).filter((x) => { const t = instantOf(x.at); return Number.isFinite(t) && t < c; }).map((x) => x.sha256);
    for (const ref of refs) shredded.push(...eraseAuditText(db, { blob: ref }, { by: why.by, reason: `retention: past ${periodWords(r.keep)} (${why.reason})` }, now).refs);
  }
  for (const r of rules.filter((x) => x.action === "keep")) { const f = found.find((x) => x.table === r.table); if (f?.past) kept_past[r.table] = f.past; }
  const cutoffs = Object.fromEntries(rules.map((r) => [r.table, cutoff(r.keep, now).toISOString()]));
  const row = audit(db, "human", RETENTION_EVENT, null, { by: why.by, reason: why.reason, deleted, shredded: shredded.length, kept_past, cutoffs } as Json, now);
  return { seq: row.seq, deleted, shredded, kept_past };
}

export class RetentionRefused extends Error {}

/** How far ahead of the machine's clock `now` may be (a run started a moment ago). */
export const CLOCK_LEEWAY_MS = 60_000;
/** The most clock skew a TAP signature may carry (src/visa/tap.ts allows 5 s by default; a caller may set more, never assumed above this). */
export const TAP_MAX_SKEW_S = 300;
/** A nonce is kept at least as long as a signature carrying it can be valid: its window plus the skew either way. */
export const TAP_NONCE_MIN_KEEP_S = TAP_MAX_WINDOW_S + 2 * TAP_MAX_SKEW_S;

/** The instant before which a deletable row goes: the rule's cutoff, never sooner than a nonce can still be replayed. */
function deleteCutoff(r: RetentionRule, now: Date): number {
  const c = cutoff(r.keep, now).getTime();
  return r.table === "tap_nonces" ? Math.min(c, now.getTime() - TAP_NONCE_MIN_KEEP_S * 1000) : c;
}
