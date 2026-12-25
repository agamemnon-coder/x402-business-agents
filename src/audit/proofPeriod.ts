// What the engine gives for "Proof of a period" (24 Dec 2026; cloud/src/proofPeriod.ts makes the file): first the outline
// of the period (its unbroken run of the audit log and the payments named in it), then the log's rows, page by page, each
// page linked to the one before. Refused over a log that does not verify, with the row, as the audit pack is
// (./pack.ts periodAuditRows). Reads only.
import type { DB } from "../db/open.js";
import { verifyAuditRowsFrom, type AuditRowStored } from "./log.js";
import { deriveRules, deriveSection, periodAuditRows, type PackEvent } from "./pack.js";

export interface ProofPeriod { from: string; to: string }
export interface ProofOutline {
  /** The rows of the period, and the hash the first one links to. */
  first_seq: number; rows: number; before_head: string; head: string;
  /** The whole log as it stood, verified from its first row. */
  log_rows: number; log_head: string;
  /** Each payment the period's rows name, oldest first. */
  payments: string[];
}
/** `rows`: the period holds more rows than asked for, counted before any was read. */
export type OutlineAnswer = { ok: true; outline: ProofOutline } | { ok: false; reason: string; rows?: number };

export function proofOutline(db: DB, period: ProofPeriod, maxRows = Number.POSITIVE_INFINITY): OutlineAnswer {
  // The whole log is read and verified below: a period too large for one file is refused on its count alone.
  const { n } = db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE substr(ts, 1, 10) >= ? AND substr(ts, 1, 10) <= ?").get(period.from, period.to) as { n: number };
  if (n > maxRows) return { ok: false, reason: `this period holds ${n} rows of the audit log`, rows: n };
  let p: ReturnType<typeof periodAuditRows>;
  try { p = periodAuditRows(db, period); } catch (e) { return { ok: false, reason: e instanceof Error ? e.message : String(e) }; }
  const { decisions, approvals } = deriveRules();
  const named = new Set([...deriveSection(p.rows, decisions), ...deriveSection(p.rows, approvals)].map((e) => e.subject));
  // A batch the period names brings its lines: what happened to it happened to them.
  for (const l of db.prepare("SELECT batch_id, proposal_id FROM batch_lines").all() as { batch_id: string; proposal_id: string }[]) if (named.has(l.batch_id)) named.add(l.proposal_id);
  // A payment: a proposal whose terms carry an amount in a currency (a rule or a key is none). Asked of its invoice, too.
  const all = db.prepare(`SELECT p.proposal_id AS id, i.id AS invoice FROM proposals p LEFT JOIN ap_invoices i ON i.proposal_id = p.proposal_id
    WHERE json_extract(p.terms_json, '$.amount') IS NOT NULL AND json_extract(p.terms_json, '$.currency') IS NOT NULL ORDER BY p.created_at, p.proposal_id`).all() as { id: string; invoice: string | null }[];
  return { ok: true, outline: {
    first_seq: p.before.length + 1, rows: p.rows.length, before_head: p.beforeHead, head: p.rows.at(-1)?.row_hash ?? p.beforeHead,
    log_rows: p.chain.rows, log_head: p.chain.head, payments: [...new Set(all.filter((x) => named.has(x.id) || (x.invoice !== null && named.has(x.invoice))).map((x) => x.id))],
  } };
}

export type RowsAnswer = { ok: true; rows: AuditRowStored[]; rules: PackEvent[]; held: PackEvent[] } | { ok: false; reason: string };

/** The log's rows after `from` (a row already given: its number and hash) up to `to`, at most `limit`, checked again. */
export function proofRows(db: DB, from: { seq: number; head: string }, to: number, limit: number): RowsAnswer {
  const rows = db.prepare("SELECT * FROM audit_log WHERE seq > ? AND seq <= ? ORDER BY seq LIMIT ?").all(from.seq, to, limit) as AuditRowStored[];
  const chain = verifyAuditRowsFrom(rows, from);
  if (!chain.ok) return { ok: false, reason: `the audit log does not verify at row ${chain.seq} (${chain.reason})` };
  const r = deriveRules();
  return { ok: true, rows, rules: deriveSection(rows, r.policy_changes), held: deriveSection(rows, r.refusals_holds) };
}
