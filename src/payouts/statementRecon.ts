// camt.053 reconciliation: what the company's bank says it booked, matched to the bank files Purser wrote
// (src/payouts/bankFile.ts). A FILED payout means the file was written and handed out, not that the bank paid it; the
// statement is how Purser learns what happened. It only records and flags (CLAUDE.md, invariants 2, 3 and 6):
//
//   - it never moves money, never makes or resends a file, never changes a payout row, a proposal or terms: it writes
//     its own rows (bank_statements, bank_statement_entries) and audit rows, nothing else;
//   - a debit line matches a payout ONLY on an exact match of all four: the EndToEndId (the first 35 characters of the
//     signed terms hash, bankFileIds), the amount in cents, the currency, and the creditor's IBAN (its SHA-256 equal to
//     the signed creditor.iban_sha256); and the statement must be of the account the terms were signed to pay from;
//   - the outcomes: booked (exact, BOOK), pending (exact, PDNG or INFO), returned (exact, a booked credit carrying RtrInf,
//     with its reason code), and the flags a person reads: amount_mismatch, currency_mismatch, iban_mismatch,
//     unknown_end_to_end_id, and duplicate_booking (the same EndToEndId booked twice, in the same direction, under two
//     entries: flagged loudly, whatever the amounts);
//   - one audit row per outcome (bank_statement.<outcome>), one for the import (bank_statement.imported) and one for a
//     statement refused (bank_statement.refused);
//   - idempotent: the same statement file again changes nothing (its SHA-256 is on file) and answers what was recorded;
//     an entry already recorded from an earlier statement (the bank's AcctSvcrRef and status) is not recorded again.
//
// The company is the ledger's own: a statement of any account other than the company's own account for bank files
// (bank_file.debtor_iban) is refused whole, so another company's statement can match nothing here. In Purser Cloud
// every company has its own ledger, chosen by the caller's tenant (cloud/src/engine/routes.ts).

import { createHash } from "node:crypto";
import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { ibanSha } from "../agents/invoice.js";
import { fromCents, toCents } from "../lib/money.js";
import { BANK_FILE_METHOD, bankFileDebtor, bankFileIds, type BankFileTerms } from "./bankFile.js";
import { Camt053Refused, parseCamt053, type StatementEntry, type StatementTx } from "./camt053.js";

export type ReconOutcome = "booked" | "pending" | "returned" | "amount_mismatch" | "currency_mismatch" | "unknown_end_to_end_id" | "duplicate_booking" | "iban_mismatch";
export const RECON_OUTCOMES: readonly ReconOutcome[] = ["booked", "pending", "returned", "amount_mismatch", "currency_mismatch", "unknown_end_to_end_id", "duplicate_booking", "iban_mismatch"];
/** The outcomes a person must read: the statement does not show what was signed. */
export const RECON_FLAGS: ReadonlySet<ReconOutcome> = new Set(["amount_mismatch", "currency_mismatch", "unknown_end_to_end_id", "duplicate_booking", "iban_mismatch"]);

export interface ReconLine {
  entry_key: string;
  stmt_id: string;
  entry_ref: string | null;
  end_to_end_id: string | null;
  request_id: string | null;
  proposal_id: string | null;
  outcome: ReconOutcome;
  entry_status: StatementEntry["status"];
  credit_debit: StatementEntry["creditDebit"];
  amount_cents: number;
  currency: string;
  expected_amount_cents: number | null;
  booking_date: string | null;
  return_reason: string | null;
  iban_last4: string | null;
  remittance: string;
  detail: string;
}

export interface StatementImport {
  statement_sha256: string;
  msg_id: string;
  version: string;
  /** The account the statement is of: its last four. */
  iban_last4: string;
  /** true: this file was imported before; nothing was recorded now, and `lines` are what was recorded then. */
  again: boolean;
  /** The lines recorded by this import (or, again, by the first one). */
  lines: ReconLine[];
  /** Lines of entries an earlier statement already recorded: not recorded twice. */
  seen_before: number;
  /** Credits that are not returns of a payout (money in): not Purser's payouts, not recorded. */
  ignored: number;
  counts: Record<ReconOutcome, number>;
}

export type ImportResult = { ok: true; import: StatementImport } | { ok: false; code: string; reason: string };

const shaBytes = (b: Uint8Array | string) => createHash("sha256").update(typeof b === "string" ? Buffer.from(b, "utf8") : b).digest("hex");
const last4 = (iban: string | null) => (iban ? iban.slice(-4) : null);
const eur = (c: number, ccy: string) => `${ccy} ${fromCents(c)}`;

interface Payout { proposal_id: string; request_id: string; terms_sha256: string; terms: BankFileTerms }

/** The FILED bank-file payout of this ledger whose EndToEndId is exactly `e2e`, or null. */
function payoutOf(db: DB, e2e: string): Payout | null {
  // EndToEndId is the terms hash's first 35 hex characters (bankFileIds): anything else cannot be one of Purser's.
  if (!/^[0-9a-f]{35}$/.test(e2e)) return null;
  const rows = db.prepare(`SELECT b.proposal_id, b.request_id, b.terms_sha256, p.terms_json FROM bank_files b
      JOIN transfers t ON t.request_id = b.request_id JOIN proposals p ON p.proposal_id = b.proposal_id
      WHERE substr(b.terms_sha256, 1, 35) = ? AND t.status = 'FILED' AND t.method = ? AND t.approval_sha256 = b.terms_sha256 AND p.terms_sha256 = b.terms_sha256`)
    .all(e2e, BANK_FILE_METHOD) as { proposal_id: string; request_id: string; terms_sha256: string; terms_json: string }[];
  const mine = rows.filter((r) => bankFileIds(r.terms_sha256, r.request_id).endToEndId === e2e);
  // Two payouts under one EndToEndId would be a hash prefix collision: none is chosen.
  if (mine.length !== 1) return null;
  const r = mine[0]!;
  return { proposal_id: r.proposal_id, request_id: r.request_id, terms_sha256: r.terms_sha256, terms: JSON.parse(r.terms_json) as BankFileTerms };
}

/**
 * The supplier's account on a return: of the two related accounts, the one that is not the company's own. Banks report
 * either the original parties (creditor: the supplier) or the returning one (debtor: the supplier); none, or two that
 * are not the company's, name no single account, and the line is flagged.
 */
function returningAccount(tx: StatementTx, own: string): string | null {
  const other = [tx.creditorIban, tx.debtorIban].filter((x): x is string => x !== null && x !== own);
  return other.length === 1 ? other[0]! : null;
}

/** The lines of a statement, as stored: for an import asked again. */
function storedLines(db: DB, statementSha: string): ReconLine[] {
  return db.prepare(`SELECT entry_key, stmt_id, entry_ref, end_to_end_id, request_id, proposal_id, outcome, entry_status, credit_debit, amount_cents, currency,
      expected_amount_cents, booking_date, return_reason, iban_last4, remittance, detail FROM bank_statement_entries WHERE statement_sha256 = ? ORDER BY rowid`).all(statementSha) as ReconLine[];
}

const countsOf = (lines: ReconLine[]): Record<ReconOutcome, number> => Object.fromEntries(RECON_OUTCOMES.map((o) => [o, lines.filter((l) => l.outcome === o).length])) as Record<ReconOutcome, number>;

/**
 * Imports a camt.053 statement into this ledger: each debit line (and each credit that returns a payout) matched to a
 * FILED bank file payout or flagged, each recorded once with an audit row. Moves nothing; changes no payout.
 */
export function importBankStatement(db: DB, input: Uint8Array | string, now = new Date()): ImportResult {
  const statementSha = shaBytes(input);
  const refuse = (code: string, reason: string): ImportResult => {
    audit(db, "system", "bank_statement.refused", `camt053:${statementSha.slice(0, 16)}`, { statement_sha256: statementSha, code, reason: reason.slice(0, 300) }, now);
    return { ok: false, code, reason };
  };
  // The same file again: nothing is read, nothing is written; what was recorded is answered.
  const before = db.prepare("SELECT msg_id, version, iban_last4 FROM bank_statements WHERE statement_sha256 = ?").get(statementSha) as { msg_id: string; version: string; iban_last4: string } | undefined;
  if (before) {
    const lines = storedLines(db, statementSha);
    return { ok: true, import: { statement_sha256: statementSha, msg_id: before.msg_id, version: before.version, iban_last4: before.iban_last4, again: true, lines, seen_before: 0, ignored: 0, counts: countsOf(lines) } };
  }
  let doc;
  try {
    doc = parseCamt053(input);
  } catch (e) {
    if (e instanceof Camt053Refused) return refuse(e.code, e.message);
    throw e;
  }
  // The company's own account: a statement of any other account is not this company's, and matches nothing here.
  const own = bankFileDebtor(db);
  if (!own.ok) return refuse("no_account", `${own.reason}; no statement is read`);
  const foreign = doc.statements.find((s) => s.accountIban !== own.debtor.iban);
  if (foreign) return refuse("not_our_account", `the statement ${foreign.id} is of the account ending ${foreign.accountIban.slice(-4)}, not the company's own account for bank files (ending ${own.debtor.iban.slice(-4)}); nothing is recorded`);

  const lines: ReconLine[] = [];
  let seenBefore = 0;
  let ignored = 0;
  const exists = db.prepare("SELECT 1 AS x FROM bank_statement_entries WHERE entry_key = ?");
  /** Another entry, recorded earlier or in this statement, that booked the same EndToEndId in the same direction. */
  const bookedBefore = (e2e: string, cd: string, key: string): ReconLine | { entry_key: string } | undefined =>
    lines.find((l) => l.end_to_end_id === e2e && l.credit_debit === cd && l.entry_status === "BOOK" && l.entry_key !== key)
    ?? (db.prepare("SELECT entry_key FROM bank_statement_entries WHERE end_to_end_id = ? AND credit_debit = ? AND entry_status = 'BOOK' AND entry_key <> ? LIMIT 1").get(e2e, cd, key) as { entry_key: string } | undefined);

  doc.statements.forEach((s, si) => {
    for (const n of s.entries) {
      // An entry with no transaction details is one line of its own, with no EndToEndId.
      const txs: (StatementTx | null)[] = n.transactions.length ? n.transactions : [null];
      txs.forEach((tx, ti) => {
        // The direction money moved: a reversal (RvslInd) turns the reported one around, so a reversed debit is money
        // back, read as a return, and never as a booking of the payout.
        const direction: StatementEntry["creditDebit"] = n.reversal ? (n.creditDebit === "CRDT" ? "DBIT" : "CRDT") : n.creditDebit;
        const isReturn = direction === "CRDT" && (tx?.returnInfo != null || n.reversal);
        if (direction === "CRDT" && !isReturn) { ignored++; return; }
        // The line's identity: the bank's own reference (the same entry in a later statement is the same line), else
        // its place in this file (an entry with no reference in an overlapping statement is flagged, never missed).
        const key = n.ref !== null
          ? shaBytes(`ref\u0000${s.accountIban}\u0000${n.ref}\u0000${ti}\u0000${n.status}\u0000${n.creditDebit}`)
          : shaBytes(`pos\u0000${statementSha}\u0000${si}\u0000${n.index}\u0000${ti}`);
        if (exists.get(key)) { seenBefore++; return; }
        const amount = tx?.amountCents ?? n.amountCents;
        const currency = tx?.currency ?? n.currency;
        const e2e = tx?.endToEndId ?? null;
        // The counterparty's account: for a debit, the creditor's; for a return, the account that is not the company's
        // own (a bank reports either the original parties or the returning one).
        const counterparty = !tx ? null : isReturn ? returningAccount(tx, s.accountIban) : tx.creditorIban;
        const line: ReconLine = {
          entry_key: key, stmt_id: s.id, entry_ref: n.ref, end_to_end_id: e2e, request_id: null, proposal_id: null, outcome: "unknown_end_to_end_id",
          entry_status: n.status, credit_debit: direction, amount_cents: amount, currency, expected_amount_cents: null, booking_date: n.bookingDate,
          return_reason: isReturn ? (tx?.returnInfo?.reason ?? null) : null, iban_last4: last4(counterparty), remittance: tx?.remittance ?? "", detail: "",
        };
        const p = e2e === null ? null : payoutOf(db, e2e);
        if (!p) {
          line.detail = e2e === null ? "no EndToEndId: not a payout Purser can name" : "no bank file payout of this company carries this EndToEndId";
        } else {
          line.request_id = p.request_id;
          line.proposal_id = p.proposal_id;
          const expected = toCents(p.terms.amount);
          line.expected_amount_cents = expected;
          const twice = n.status === "BOOK" ? bookedBefore(e2e!, direction, key) : undefined;
          if (twice) {
            line.outcome = "duplicate_booking";
            line.detail = `the EndToEndId of ${p.request_id} is ${isReturn ? "returned" : "booked"} a second time (${eur(amount, currency)}; signed ${eur(expected, p.terms.currency)}); a person checks with the bank at once`;
          } else if (currency !== p.terms.currency) {
            line.outcome = "currency_mismatch";
            line.detail = `booked in ${currency}; the terms signed ${p.terms.currency}`;
          } else if (amount !== expected) {
            line.outcome = "amount_mismatch";
            line.detail = `${eur(amount, currency)} on the statement; the terms signed ${eur(expected, p.terms.currency)} (${amount > expected ? "+" : "-"}${fromCents(Math.abs(amount - expected))})`;
          } else if (s.accountIban !== p.terms.debtor.iban) {
            line.outcome = "iban_mismatch";
            line.detail = `the payout was signed to be paid from the account ending ${p.terms.debtor.iban.slice(-4)}; the statement is of the account ending ${s.accountIban.slice(-4)}`;
          } else if (counterparty === null || ibanSha(counterparty) !== p.terms.creditor.iban_sha256) {
            line.outcome = "iban_mismatch";
            line.detail = counterparty === null ? `the statement names no ${isReturn ? "returning" : "creditor"} IBAN; the terms signed the account ending ${p.terms.creditor.iban_last4}`
              : `the ${isReturn ? "returning" : "creditor"} account ends ${counterparty.slice(-4)}; the terms signed the account ending ${p.terms.creditor.iban_last4}`;
          } else if (n.status !== "BOOK") {
            line.outcome = "pending";
            line.detail = `${n.status === "PDNG" ? "pending at the bank" : "for information only: not booked"}${isReturn ? " (a return)" : ""}`;
          } else if (isReturn) {
            line.outcome = "returned";
            line.detail = `${n.reversal ? "reversed" : "returned"} by the bank${line.return_reason ? ` (reason ${line.return_reason})` : ""}; the payout was not paid. Nothing is resent: a new payment needs a new proposal and the CFO's passkey`;
          } else {
            line.outcome = "booked";
            line.detail = `booked by the bank${n.bookingDate ? ` on ${n.bookingDate}` : ""}, exactly as signed`;
          }
        }
        lines.push(line);
      });
    }
  });

  const ownLast4 = own.debtor.iban.slice(-4);
  db.transaction(() => {
    db.prepare("INSERT INTO bank_statements (statement_sha256, msg_id, version, iban_last4, lines, imported_at) VALUES (?, ?, ?, ?, ?, ?)")
      .run(statementSha, doc.msgId, doc.version, ownLast4, lines.length, now.toISOString());
    const put = db.prepare(`INSERT INTO bank_statement_entries (entry_key, statement_sha256, stmt_id, entry_ref, end_to_end_id, request_id, proposal_id, outcome, entry_status, credit_debit,
        amount_cents, currency, expected_amount_cents, booking_date, return_reason, iban_last4, remittance, detail, recorded_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const l of lines) {
      put.run(l.entry_key, statementSha, l.stmt_id, l.entry_ref, l.end_to_end_id, l.request_id, l.proposal_id, l.outcome, l.entry_status, l.credit_debit,
        l.amount_cents, l.currency, l.expected_amount_cents, l.booking_date, l.return_reason, l.iban_last4, l.remittance, l.detail, now.toISOString());
      audit(db, "system", `bank_statement.${l.outcome}`, l.request_id ?? (l.end_to_end_id ? `e2e:${l.end_to_end_id}` : `camt053:${statementSha.slice(0, 16)}`), {
        statement_sha256: statementSha, stmt_id: l.stmt_id, entry_ref: l.entry_ref, end_to_end_id: l.end_to_end_id, proposal_id: l.proposal_id,
        amount: eur(l.amount_cents, l.currency), expected: l.expected_amount_cents === null ? null : fromCents(l.expected_amount_cents), status: l.entry_status,
        credit_debit: l.credit_debit, booking_date: l.booking_date, return_reason: l.return_reason, flag: RECON_FLAGS.has(l.outcome), detail: l.detail,
      }, now);
    }
    audit(db, "system", "bank_statement.imported", `camt053:${statementSha.slice(0, 16)}`, {
      statement_sha256: statementSha, msg_id: doc.msgId, version: doc.version, lines: lines.length, seen_before: seenBefore, ignored,
      flags: lines.filter((l) => RECON_FLAGS.has(l.outcome)).length, moves_money: false,
    }, now);
  }).immediate();
  return { ok: true, import: { statement_sha256: statementSha, msg_id: doc.msgId, version: doc.version, iban_last4: ownLast4, again: false, lines, seen_before: seenBefore, ignored, counts: countsOf(lines) } };
}

/** A short report a person reads: the flags first, loudly; then what was booked, pending and returned. */
export function statementReport(r: StatementImport): string {
  const out: string[] = [];
  out.push(`camt.053 ${r.msg_id} (${r.version}), account ending ${r.iban_last4}, sha256 ${r.statement_sha256.slice(0, 16)}…${r.again ? " — imported before: nothing recorded again" : ""}`);
  out.push(`${r.lines.length} line(s): ${RECON_OUTCOMES.filter((o) => r.counts[o]).map((o) => `${r.counts[o]} ${o}`).join(", ") || "none"}${r.seen_before ? `; ${r.seen_before} already recorded from an earlier statement` : ""}${r.ignored ? `; ${r.ignored} credit(s) not a payout, not recorded` : ""}`);
  const row = (l: ReconLine) => `${l.request_id ?? l.end_to_end_id ?? "(no EndToEndId)"}: ${eur(l.amount_cents, l.currency)} ${l.credit_debit} ${l.entry_status}${l.booking_date ? ` ${l.booking_date}` : ""}: ${l.detail}`;
  const dup = r.lines.filter((l) => l.outcome === "duplicate_booking");
  for (const l of dup) out.push(`!! DUPLICATE BOOKING: ${row(l)}`);
  for (const l of r.lines.filter((x) => RECON_FLAGS.has(x.outcome) && x.outcome !== "duplicate_booking")) out.push(`!  ${l.outcome}: ${row(l)}`);
  for (const l of r.lines.filter((x) => !RECON_FLAGS.has(x.outcome))) out.push(`   ${l.outcome}: ${row(l)}`);
  out.push("A statement only records what the bank booked: nothing was paid, resent or changed.");
  return out.join("\n");
}
