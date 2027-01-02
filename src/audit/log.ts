// Append-only, hash-chained audit log (build plan 2.6).
// row_hash = SHA-256(prev_hash ‖ jcs(row without row_hash)). The database refuses UPDATE and DELETE.
// Where the host named the company (../lib/ledgerTag.ts), each new row's payload names it too, hashed with the rest.

import { jcs, type Json } from "@metalntwx/metal-pay/mandates";
import type { DB } from "../db/open.js";
import { accountsMaskedJson } from "../lib/personalData.js";
import { redactJson, redactSecrets } from "../lib/redact.js";
import { sha256Hex } from "../lib/terms.js";
import { MONEY_EVENTS, currentOrigin, parseOrigin } from "../provenance/origin.js";
import { afterAuditAppend, beforeAuditCommit } from "./checkpointer.js";
import { checkKeyId, sealText } from "./seal.js";
import { ledgerTag } from "./ledgerTenant.js";
import { foreignRow, LEDGER_TENANT } from "../lib/ledgerTag.js";

export type Actor =
  | "system" | "claude" | "sourcing" | "support" | "treasury" | "customer"
  | "human" | "owner-signer" | "awx-executor" | "checker" | "payer" // the last two: the payables agents (src/ap/*Agent.ts)
  // An outside agent connected through the agent API (P1).
  | `ext:${string}` | "controller" | "books" | "caseworker"
  // The runner's command line, run by a person on the company's own machine (npm run camt053).
  | "cli"
  // The Crypto Steward (src/crypto/steward/): its proposals and its optional briefing; it holds no key and changes nothing.
  | "crypto-steward"
  // Purser Sentinel's analyst (src/sentinel/briefing.ts): its optional briefing only; it holds no key and changes nothing.
  | "purser-sentinel"
  // Sentinel Guard (src/guard/): its tightening actions, refusals, proposals and optional triage; no key, no approval power.
  | "purser-guard";
export const GENESIS = "0".repeat(64);

/** A stored row, as in the table and in audit.jsonl. */
export type AuditRowStored = Row;

interface Row {
  seq: number;
  ts: string;
  actor: string;
  event: string;
  subject: string | null;
  payload_json: string;
  prev_hash: string;
  row_hash: string;
}

function hashRow(r: Omit<Row, "row_hash">): string {
  const body = jcs({ seq: r.seq, ts: r.ts, actor: r.actor, event: r.event, subject: r.subject, payload: JSON.parse(r.payload_json) as Json });
  return sha256Hex(r.prev_hash + body);
}

export function audit(db: DB, actor: Actor, event: string, subject: string | null, payload: Json, now = new Date(), opts: AuditOptions = {}): Row {
  if (opts.key !== undefined) checkKeyId(opts.key);
  // D24: a money event records who decided it, as it stood when the action ran: the origin the writer states, else the
  // one in force on this code path, else null (an error the origins check counts). It is hashed into the chain.
  if (MONEY_EVENTS.has(event) && payload && typeof payload === "object" && !Array.isArray(payload)) {
    // A stated origin must be a well-formed one; anything else is recorded as missing (an error), never kept.
    const stated = "origin" in payload ? parseOrigin(JSON.stringify(payload.origin)) : undefined;
    payload = { ...payload, origin: ((stated === undefined ? currentOrigin() : stated) as Json | null) ?? null };
  }
  const append = db.transaction(() => {
    const last = db.prepare("SELECT seq, row_hash FROM audit_log ORDER BY seq DESC LIMIT 1").get() as { seq: number; row_hash: string } | undefined;
    const kept = accountsMaskedJson(redactJson(payload));
    // Sealed in this transaction: the blob is stored if and only if the row that points to it is.
    const stored = opts.offChain?.length && kept && typeof kept === "object" && !Array.isArray(kept)
      ? Object.fromEntries(Object.entries(kept).map(([k, v]) => [k, opts.offChain!.includes(k) && typeof v === "string" && v !== "" ? sealText(db, v, opts.key, now) as unknown as Json : v]))
      : kept;
    // Whose log this is, by the ledger's host alone: a payload that brings the field itself never decides it.
    const tag = ledgerTag(db);
    const named = tag === null ? stored : { ...(stored && typeof stored === "object" && !Array.isArray(stored) ? stored : stored === null ? {} : { value: stored }), [LEDGER_TENANT]: tag };
    const row: Omit<Row, "row_hash"> = {
      seq: (last?.seq ?? 0) + 1,
      ts: now.toISOString(),
      actor,
      event,
      subject: subject === null ? null : redactSecrets(subject),
      // Round-trip through jcs so the stored text is exactly what was hashed. No credential is ever stored: the
      // log feeds the dashboard and the public relay (an error from viem, for one, quotes the RPC URL). No full account
      // either: the rows go to Purser Cloud, so an IBAN is kept as its last four (src/lib/personalData.ts). The runner's
      // vendor tables keep the whole account, where the payee check and Verification of Payee read it; nothing reads
      // one back from here. Rows written before stay as they were, hashed into the chain.
      payload_json: jcs(named as Json),
      prev_hash: last?.row_hash ?? GENESIS,
    };
    const full: Row = { ...row, row_hash: hashRow(row) };
    db.prepare(
      "INSERT INTO audit_log (seq, ts, actor, event, subject, payload_json, prev_hash, row_hash) VALUES (@seq, @ts, @actor, @event, @subject, @payload_json, @prev_hash, @row_hash)",
    ).run(full);
    // Outside audit 1.4: with a checkpoint key configured, a money row's signed intent goes out before it is committed
    // (src/audit/checkpointer.ts); with none, this does nothing.
    beforeAuditCommit(db, full);
    return full;
  });
  const row = append.immediate();
  // ...and a signed checkpoint follows it once it is committed.
  afterAuditAppend(db, row);
  return row;
}

/**
 * Fields kept off the chain (docs/privacy/crypto-shredding.md): each named top-level string field of the payload is
 * redacted like the rest, sealed beside the chain (src/audit/seal.ts) and replaced in the row by { erasable: <SHA-256> },
 * so it can be erased later without touching the chain. `key` seals them under a subject's key ("person:<id>"), erased
 * together; without one each record gets its own.
 */
export interface AuditOptions { offChain?: readonly string[]; key?: string }

export type ChainCheck = { ok: true; rows: number; head: string } | { ok: false; seq: number; reason: string };

/** Recomputes the whole chain from the genesis hash; where the ledger's host named its company, no row may name another. */
export function verifyAuditChain(db: DB): ChainCheck {
  return verifyAuditRowsFrom(db.prepare("SELECT * FROM audit_log ORDER BY seq").all() as Row[], { seq: 0, head: GENESIS, tenant: ledgerTag(db) });
}

/** The same check over rows from anywhere, such as an exported audit.jsonl, with no database. */
export function verifyAuditRows(rows: Row[]): ChainCheck {
  return verifyAuditRowsFrom(rows, { seq: 0, head: GENESIS });
}

/**
 * The chain's rows after a point already verified (its seq and row_hash), on from there: the first row must be seq + 1
 * and link to that hash. From { seq: 0, head: GENESIS } it is the whole chain (src/audit/intact.ts). `tenant`: the
 * company the rows must be of (its tag, ../lib/ledgerTag.ts); without it they must at least all be of one.
 */
export function verifyAuditRowsFrom(rows: Row[], from: { seq: number; head: string; tenant?: string | null }): ChainCheck {
  let prev = from.head;
  let expectSeq = from.seq + 1;
  for (const r of rows) {
    if (r.seq !== expectSeq) return { ok: false, seq: r.seq, reason: `gap: expected seq ${expectSeq}` };
    if (r.prev_hash !== prev) return { ok: false, seq: r.seq, reason: "prev_hash does not match the previous row" };
    if (hashRow(r) !== r.row_hash) return { ok: false, seq: r.seq, reason: "row_hash does not match the row" };
    prev = r.row_hash;
    expectSeq++;
  }
  const foreign = foreignRow(rows, from.tenant ?? null);
  if (foreign) return { ok: false, ...foreign };
  return { ok: true, rows: from.seq + rows.length, head: prev };
}

/**
 * The linkage alone, over a published list of {seq, prev_hash, row_hash} with no row content (the main run's companion
 * record, docs/demo/main-run-trace.json): the seqs run 1..n, the first prev_hash is the genesis and each prev_hash is the
 * previous row's row_hash. It proves the list is one unbroken chain ending at its head; it cannot recompute a row_hash,
 * so it does not prove what any row says (verifyAuditRows does, given the rows).
 */
export function checkChainLinks(links: { seq: number; prev_hash: string; row_hash: string }[]): ChainCheck {
  let prev = GENESIS;
  let expectSeq = 1;
  for (const l of links) {
    if (l.seq !== expectSeq) return { ok: false, seq: l.seq, reason: `gap: expected seq ${expectSeq}` };
    if (l.prev_hash !== prev) return { ok: false, seq: l.seq, reason: "prev_hash does not match the previous row" };
    if (!/^[0-9a-f]{64}$/.test(l.row_hash)) return { ok: false, seq: l.seq, reason: "row_hash is not a SHA-256 hex digest" };
    prev = l.row_hash;
    expectSeq++;
  }
  return { ok: true, rows: links.length, head: prev };
}

/**
 * A chain that verifies on its own can still have lost its last rows, or been rehashed from an edit onwards by
 * someone with write access. An anchor (a row's seq and hash, printed earlier in an audit report or a run log)
 * catches both: that row must still be there, with that hash.
 */
export function checkAnchor(rows: Row[], anchor: { seq: number; hash: string }): { ok: true } | { ok: false; reason: string } {
  const row = rows.find((r) => r.seq === anchor.seq);
  if (!row) return { ok: false, reason: `the log has ${rows.length} rows; the anchor is row ${anchor.seq}` };
  if (row.row_hash !== anchor.hash) return { ok: false, reason: `row ${anchor.seq} has hash ${row.row_hash.slice(0, 12)}…, the anchor says ${anchor.hash.slice(0, 12)}…` };
  return { ok: true };
}
