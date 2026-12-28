// camt.053 reconciliation: what the company's bank says it booked, matched to the bank files Purser wrote
// (src/payouts/bankFile.ts). A FILED payout means the file was written and handed out, not that the bank paid it; the
// statement is how Purser learns what happened. It only records and flags (CLAUDE.md, invariants 2, 3 and 6):
//
//   - it never moves money, never makes or resends a file, never changes a payout row, a proposal or terms: it writes
//     its own rows (bank_statements, bank_statement_entries) and audit rows, nothing else;
//   - a line matches a payout ONLY on an exact match of all four: the EndToEndId (the first 35 characters of the signed
//     terms hash, bankFileIds), the amount in cents, the currency, and the creditor's IBAN (its SHA-256 equal to the
//     signed creditor.iban_sha256); and the statement must be of the account the terms were signed to pay from;
//   - a debit the bank gave without an EndToEndId is looked up by the signed terms hash in its remittance text, which the
//     file carries too ("PURSER <terms hash>"); the other three still have to be exact;
//   - the direction is the entry's own CdtDbtInd. A debit is the payout booked (or pending). A credit carrying RtrInf,
//     or a credit with RvslInd true (ISO 20022: "CRDT and RvslInd true: the original operation was a debit"), is the
//     payout coming back: returned. A debit with RvslInd true reverses an earlier credit (a return cancelled: the
//     payout may stand after all): flagged return_reversed for a person, never read as "not paid";
//   - the outcomes: booked, pending, returned, and the flags a person reads: amount_mismatch, currency_mismatch,
//     iban_mismatch, unknown_end_to_end_id, duplicate_booking (the same payment booked twice in the same direction
//     under two entries: loudly, whatever the amounts; a debit an owner recorded as not paid does not count), return_reversed, conflicting_restatement (a later statement
//     restates an entry already recorded with other content: the first record stands, the restatement is flagged) and
//     booked_before_file (dated before the payment's file existed: never read as booked, whatever else matches; the
//     payment may already have been made, so a person asks the bank before anything is uploaded);
//   - one audit row per outcome (bank_statement.<outcome>), one for the import (bank_statement.imported) and one for a
//     statement refused (bank_statement.refused), each naming who imported it (a person, a key or the command line);
//   - idempotent: the same statement file again changes nothing (its SHA-256 is on file) and answers what was recorded;
//     an entry already recorded from an earlier statement (the bank's AcctSvcrRef and status), with the same content,
//     is not recorded again. The reads and the writes run in one IMMEDIATE transaction, so two imports at once cannot
//     both record a line; a conflict the ledger refuses comes back as a refusal, never a crash.
//
// The company is the ledger's own: a statement of any account other than the company's own account for bank files
// (bank_file.debtor_iban) is refused whole, so another company's statement can match nothing here. In Purser Cloud
// every company has its own ledger, chosen by the caller's tenant (cloud/src/engine/routes.ts).

import { accountMark, storeAccount } from "../db/accountMark.js";
import { createHash } from "node:crypto";
import { audit, type Actor } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { ibanSha } from "../agents/invoice.js";
import { fromCents, toCents } from "../lib/money.js";
import { BANK_FILE_METHOD, bankFileDebtor, bankFileIds, type BankFileTerms } from "./bankFile.js";
import { familyAlsoPaid } from "../ap/billFamily.js";
import { FILE_GIVEN_BACK } from "../lib/ownBankWords.js";
import { Camt053Refused, parseCamt053, type Camt053, type StatementEntry, type StatementTx } from "./camt053.js";

export type ReconOutcome = "booked" | "pending" | "returned" | "amount_mismatch" | "currency_mismatch" | "unknown_end_to_end_id" | "duplicate_booking" | "iban_mismatch"
  | "return_reversed" | "conflicting_restatement" | "booked_before_file";
export const RECON_OUTCOMES: readonly ReconOutcome[] = ["booked", "pending", "returned", "amount_mismatch", "currency_mismatch", "unknown_end_to_end_id", "duplicate_booking", "iban_mismatch",
  "return_reversed", "conflicting_restatement", "booked_before_file"];
/** The outcomes a person must read: the statement does not show what was signed, or not plainly. */
export const RECON_FLAGS: ReadonlySet<ReconOutcome> = new Set(["amount_mismatch", "currency_mismatch", "unknown_end_to_end_id", "duplicate_booking", "iban_mismatch", "return_reversed", "conflicting_restatement", "booked_before_file"]);

/** Who imports a statement: a signed-in person (their user id), an API key (its id), or the runner's command line. */
export type ImportBy = { kind: "session"; id: string } | { kind: "key"; id: string } | { kind: "cli"; id: null };

export interface ReconLine {
  entry_key: string;
  stmt_id: string;
  entry_ref: string | null;
  end_to_end_id: string | null;
  request_id: string | null;
  proposal_id: string | null;
  outcome: ReconOutcome;
  entry_status: StatementEntry["status"];
  /** The entry's own CdtDbtInd. */
  credit_debit: StatementEntry["creditDebit"];
  /** RvslInd true: the entry reverses an earlier one (a credit reverses a debit, a debit reverses a credit). */
  reversal: 0 | 1;
  amount_cents: number;
  currency: string;
  expected_amount_cents: number | null;
  booking_date: string | null;
  return_reason: string | null;
  iban_last4: string | null;
  remittance: string;
  detail: string;
}

/** What a line says first when it names a file an owner threw away: that file was at the bank after all. */
const THROWN_FIRST = "this file was recorded as not uploaded and thrown away, and the bank has it after all";
/** The same for a file an owner gave back (./ownBank.ts givesBack). */
const GIVEN_BACK_FIRST = "an owner recorded that the bank had nothing of this file, the bill was given back, and the bank has it after all";
/** Whether a person must read this line: its outcome says so, or it names a file that was thrown away or given back. */
export const needsPerson = (l: Pick<ReconLine, "outcome" | "detail">): boolean => RECON_FLAGS.has(l.outcome) || l.detail.startsWith(THROWN_FIRST) || l.detail.startsWith(GIVEN_BACK_FIRST);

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
  /** Lines of entries an earlier statement already recorded, with the same content: not recorded twice. */
  seen_before: number;
  /** Credits that are neither a return nor a reversal (money in): not Purser's payouts, not recorded. */
  ignored: number;
  counts: Record<ReconOutcome, number>;
}

export type ImportResult = { ok: true; import: StatementImport } | { ok: false; code: string; reason: string };

const shaBytes = (b: Uint8Array | string) => createHash("sha256").update(typeof b === "string" ? Buffer.from(b, "utf8") : b).digest("hex");
const last4 = (iban: string | null) => (iban ? iban.slice(-4) : null);
const eur = (c: number, ccy: string) => `${ccy} ${fromCents(c)}`;
const actorOf = (by: ImportBy): Actor => (by.kind === "session" ? "human" : by.kind === "cli" ? "cli" : "system");
const byLabel = (by: ImportBy) => (by.id === null ? by.kind : `${by.kind}:${by.id}`);

interface Payout { proposal_id: string; request_id: string; terms_sha256: string; terms: BankFileTerms; filed_at: string; invoice_no: string;
  /** The payout was closed: what a line that names its file says first. */
  closed: string | null }

/**
 * The earliest day a bank can give a payment whose file was made at `filedAt`. A statement gives a day without a time, in
 * the bank's own time zone, so the file's own day counts as possible; the hour covers the SEPA banks west of UTC (the
 * Azores, UTC-1), where that day can still be the day before.
 */
export const firstPossibleDay = (filedAt: string): string => new Date(Date.parse(filedAt) - 3_600_000).toISOString().slice(0, 10);

/**
 * The bank-file payout of this ledger, FILED or thrown away (./thrownAway.ts), whose EndToEndId is exactly `e2e`, or null: FILED, or given back by an owner (a line
 * that names such a file after all says the bank had it: src/policy/letGo.ts then stops the bill's next payment).
 */
function payoutOf(db: DB, e2e: string): Payout | null {
  // EndToEndId is the terms hash's first 35 hex characters (bankFileIds): anything else cannot be one of Purser's.
  if (!/^[0-9a-f]{35}$/.test(e2e)) return null;
  const rows = db.prepare(`SELECT b.proposal_id, b.request_id, b.terms_sha256, b.filed_at, p.terms_json, t.invoice_no, t.status, t.failure_type FROM bank_files b
      JOIN transfers t ON t.request_id = b.request_id JOIN proposals p ON p.proposal_id = b.proposal_id
      WHERE substr(b.terms_sha256, 1, 35) = ? AND t.status IN ('FILED', 'CANCELLED') AND t.method = ? AND t.approval_sha256 = b.terms_sha256 AND p.terms_sha256 = b.terms_sha256`)
    .all(e2e, BANK_FILE_METHOD) as { proposal_id: string; request_id: string; terms_sha256: string; filed_at: string; terms_json: string; invoice_no: string; status: string; failure_type: string | null }[];
  const mine = rows.filter((r) => bankFileIds(r.terms_sha256, r.request_id).endToEndId === e2e);
  // Two payouts under one EndToEndId would be a hash prefix collision: none is chosen.
  if (mine.length !== 1) return null;
  const r = mine[0]!;
  return { proposal_id: r.proposal_id, request_id: r.request_id, terms_sha256: r.terms_sha256, terms: JSON.parse(r.terms_json) as BankFileTerms, filed_at: r.filed_at, invoice_no: r.invoice_no, closed: r.status !== "CANCELLED" ? null : r.failure_type === FILE_GIVEN_BACK ? GIVEN_BACK_FIRST : THROWN_FIRST };
}

/**
 * The EndToEndId a debit without one still carries in its remittance text: the file writes "PURSER <terms hash>" there
 * (bankFile.ts). Banks wrap that text (camt053.ts joins the pieces with " / ") and may cut it short; what is left of the hash must be at least the 35 characters
 * an EndToEndId has. Null when there is none, or more than one. Whether it is a payment of this ledger is payoutOf's.
 */
function namedInText(remittance: string): string | null {
  const found = new Set([...remittance.replace(/[\s/]+/g, "").matchAll(/PURSER([0-9a-f]{35,64})/gi)].map((m) => m[1]!.slice(0, 35).toLowerCase()));
  return found.size === 1 ? [...found][0]! : null;
}

/**
 * The supplier's account on a credit back: of the two related accounts, the one that is not the company's own. Banks
 * report either the original parties (creditor: the supplier) or the returning one (debtor: the supplier); none, or two
 * that are not the company's, name no single account, and the line is flagged.
 */
function otherAccount(tx: StatementTx, own: string): string | null {
  const other = [tx.creditorIban, tx.debtorIban].filter((x): x is string => x !== null && x !== own);
  return other.length === 1 ? other[0]! : null;
}

const LINE_COLUMNS = "entry_key, stmt_id, entry_ref, end_to_end_id, request_id, proposal_id, outcome, entry_status, credit_debit, reversal, amount_cents, currency, expected_amount_cents, booking_date, return_reason, iban_last4, remittance, detail";

/** The lines of a statement, as stored: for an import asked again. */
function storedLines(db: DB, statementSha: string): ReconLine[] {
  return db.prepare(`SELECT ${LINE_COLUMNS} FROM bank_statement_entries WHERE statement_sha256 = ? ORDER BY rowid`).all(statementSha) as ReconLine[];
}

const countsOf = (lines: ReconLine[]): Record<ReconOutcome, number> => Object.fromEntries(RECON_OUTCOMES.map((o) => [o, lines.filter((l) => l.outcome === o).length])) as Record<ReconOutcome, number>;

type Stored = { msg_id: string; version: string; iban_last4: string };
const againOf = (db: DB, statementSha: string, s: Stored): ImportResult => {
  const lines = storedLines(db, statementSha);
  return { ok: true, import: { statement_sha256: statementSha, msg_id: s.msg_id, version: s.version, iban_last4: s.iban_last4, again: true, lines, seen_before: 0, ignored: 0, counts: countsOf(lines) } };
};

/** A ledger constraint (a primary key or a CHECK) refused a write: two imports at once, or a statement it cannot hold. */
const isConstraint = (e: unknown) => e instanceof Error && (/constraint/i.test(e.message) || /^SQLITE_CONSTRAINT/.test(String((e as { code?: unknown }).code ?? "")));

/**
 * Imports a camt.053 statement into this ledger: each debit line (and each credit that returns a payout) matched to a
 * FILED bank file payout or flagged, each recorded once with an audit row naming who imported it. Moves nothing;
 * changes no payout.
 */
export function importBankStatement(db: DB, input: Uint8Array | string, by: ImportBy, now = new Date()): ImportResult {
  const statementSha = shaBytes(input);
  const actor = actorOf(by);
  const refuse = (code: string, reason: string): ImportResult => {
    audit(db, actor, "bank_statement.refused", `camt053:${statementSha.slice(0, 16)}`, { statement_sha256: statementSha, code, reason: reason.slice(0, 300), by: byLabel(by) }, now);
    return { ok: false, code, reason };
  };
  const storedOf = () => db.prepare("SELECT msg_id, version, iban_last4 FROM bank_statements WHERE statement_sha256 = ?").get(statementSha) as Stored | undefined;
  // The same file again: nothing is read, nothing is written; what was recorded is answered.
  const before = storedOf();
  if (before) return againOf(db, statementSha, before);
  let doc: Camt053;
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
  const ownLast4 = own.debtor.iban.slice(-4);

  try {
    // Every read that decides a line and every write, in one IMMEDIATE transaction: a second import of the same file,
    // or of an overlapping one, waits and then sees what this one recorded.
    return db.transaction((): ImportResult => {
      const raced = storedOf();
      if (raced) return againOf(db, statementSha, raced);
      const { lines, seenBefore, ignored } = matchLines(db, doc, statementSha);
      db.prepare("INSERT INTO bank_statements (statement_sha256, msg_id, version, iban_last4, lines, imported_by, imported_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .run(statementSha, doc.msgId, doc.version, ownLast4, lines.length, byLabel(by), now.toISOString());
      const put = db.prepare(`INSERT INTO bank_statement_entries (${LINE_COLUMNS}, content_sha256, statement_sha256, recorded_at, iban_sha256) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
      for (const { line: l, content, account, thrown } of lines) {
        put.run(l.entry_key, l.stmt_id, l.entry_ref, l.end_to_end_id, l.request_id, l.proposal_id, l.outcome, l.entry_status, l.credit_debit, l.reversal,
          l.amount_cents, l.currency, l.expected_amount_cents, l.booking_date, l.return_reason, l.iban_last4, l.remittance, l.detail, content, statementSha, now.toISOString(), account === null ? null : storeAccount(db, account));
        audit(db, actor, `bank_statement.${l.outcome}`, l.request_id ?? (l.end_to_end_id ? `e2e:${l.end_to_end_id}` : `camt053:${statementSha.slice(0, 16)}`), {
          statement_sha256: statementSha, stmt_id: l.stmt_id, entry_ref: l.entry_ref, end_to_end_id: l.end_to_end_id, proposal_id: l.proposal_id,
          amount: eur(l.amount_cents, l.currency), expected: l.expected_amount_cents === null ? null : fromCents(l.expected_amount_cents), status: l.entry_status,
          credit_debit: l.credit_debit, reversal: l.reversal === 1, booking_date: l.booking_date, return_reason: l.return_reason, flag: needsPerson(l), detail: l.detail, by: byLabel(by),
        }, now);
        // The bill is closed to every payment from here (./rowConflict.ts); a person asks the bank.
        if (thrown) {
          const other = familyAlsoPaid(db, thrown);
          audit(db, actor, "bank_statement.after_thrown_away", l.entry_key, { request_id: thrown.request_id, proposal_id: thrown.proposal_id, invoice_no: thrown.invoice_no, amount: eur(l.amount_cents, l.currency), booking_date: l.booking_date, outcome: l.outcome, ...(other ? { other_request_id: other.request_id, other_status: other.status } : {}) }, now);
        }
      }
      const recorded = lines.map((x) => x.line);
      audit(db, actor, "bank_statement.imported", `camt053:${statementSha.slice(0, 16)}`, {
        statement_sha256: statementSha, msg_id: doc.msgId, version: doc.version, lines: recorded.length, seen_before: seenBefore, ignored,
        flags: recorded.filter(needsPerson).length, moves_money: false, by: byLabel(by),
      }, now);
      return { ok: true, import: { statement_sha256: statementSha, msg_id: doc.msgId, version: doc.version, iban_last4: ownLast4, again: false, lines: recorded, seen_before: seenBefore, ignored, counts: countsOf(recorded) } };
    }).immediate();
  } catch (e) {
    if (isConstraint(e)) return refuse("conflict", `the ledger refused the statement's lines (${(e as Error).message.slice(0, 120)}); nothing is recorded`);
    throw e;
  }
}

/** `thrown`: the payout this line names, when its file was thrown away or given back. */
interface Matched { line: ReconLine; content: string; account: string | null; thrown: Payout | null }

/** Each line of the statement, decided against this ledger: called inside the import's transaction. */
function matchLines(db: DB, doc: Camt053, statementSha: string): { lines: Matched[]; seenBefore: number; ignored: number } {
  const lines: Matched[] = [];
  const put = (line: ReconLine, content: string, account: string | null, p: Payout | null) => {
    if (p?.closed) line.detail = `${p.closed}: ${line.detail}. The bill is not paid again; a person asks the bank`;
    lines.push({ line, content, account, thrown: p?.closed ? p : null });
  };
  let seenBefore = 0;
  let ignored = 0;
  const storedContent = db.prepare("SELECT content_sha256, outcome FROM bank_statement_entries WHERE entry_key = ?");
  /**
   * Another entry, recorded earlier or in this statement, that booked the same payment (by its EndToEndId, or found by its
   * terms hash) in the same direction: for debits, bookings only (a debit reversing a return is not the payout booked
   * again), and none an owner recorded as not paid by the bank, except one that booked part (./ownBank.ts partPaidCents); for credits, any money back.
   */
  const bookedBefore = (e2e: string, proposalId: string, cd: "CRDT" | "DBIT", key: string): boolean =>
    lines.some(({ line: l }) => (l.end_to_end_id === e2e || l.proposal_id === proposalId) && l.credit_debit === cd && l.entry_status === "BOOK" && l.entry_key !== key && (cd === "CRDT" || l.reversal === 0) && l.outcome !== "conflicting_restatement")
    || !!db.prepare(`SELECT 1 AS x FROM bank_statement_entries e WHERE (end_to_end_id = ? OR proposal_id = ?) AND credit_debit = ? AND entry_status = 'BOOK' AND entry_key <> ?
        AND outcome <> 'conflicting_restatement' AND (credit_debit = 'CRDT' OR (reversal = 0
          AND (NOT EXISTS (SELECT 1 FROM bank_statement_clears c WHERE c.entry_key = e.entry_key AND c.answer = 'not_paid')
            OR EXISTS (SELECT 1 FROM bank_statement_clears c WHERE c.entry_key = e.entry_key AND c.answer = 'paid')
            OR (outcome = 'amount_mismatch' AND amount_cents < expected_amount_cents)))) LIMIT 1`).get(e2e, proposalId, cd, key);

  doc.statements.forEach((s, si) => {
    for (const n of s.entries) {
      // An entry with no transaction details is one line of its own, with no EndToEndId.
      const txs: (StatementTx | null)[] = n.transactions.length ? n.transactions : [null];
      txs.forEach((tx, ti) => {
        const cd = n.creditDebit;
        // Money back for a payout: a credit with return information, or a credit reversing a debit (RvslInd).
        const isReturn = cd === "CRDT" && (tx?.returnInfo != null || n.reversal);
        // A debit reversing an earlier credit: an earlier return of the payout may be cancelled.
        const reversesReturn = cd === "DBIT" && n.reversal;
        if (cd === "CRDT" && !isReturn) { ignored++; return; }
        // The line's identity: the bank's own reference (the same entry in a later statement is the same line), else
        // its place in this file (an entry with no reference in an overlapping statement is flagged, never missed).
        const key = n.ref !== null
          ? shaBytes(`ref\u0000${s.accountIban}\u0000${n.ref}\u0000${ti}\u0000${n.status}\u0000${cd}`)
          : shaBytes(`pos\u0000${statementSha}\u0000${si}\u0000${n.index}\u0000${ti}`);
        const amount = tx?.amountCents ?? n.amountCents;
        const currency = tx?.currency ?? n.currency;
        const e2e = tx?.endToEndId ?? null, inText = cd === "DBIT" ? namedInText(tx?.remittance ?? "") : null;
        // The counterparty's account: for a debit, the creditor's; for money back, the account that is not the company's own.
        const counterparty = !tx ? null : isReturn ? otherAccount(tx, s.accountIban) : tx.creditorIban;
        const account = counterparty === null ? null : ibanSha(counterparty);
        // Anybody who has seen the hash can write it in a text, a supplier on its own invoice too: it names the payout only
        // where the account, if the bank gives one, is that payout's own. Another amount to that account is still said of it.
        const meant = inText !== null && (e2e === null || !payoutOf(db, e2e)) ? payoutOf(db, inText) : null;
        const fits = meant !== null && (account === null || account === meant.terms.creditor.iban_sha256);
        const name = fits ? inText : e2e;
        const returnReason = isReturn ? (tx?.returnInfo?.reason ?? null) : null;
        // What the line says, as a hash: the same entry restated with other content is a conflict, never skipped.
        // It covers the account, so a converted ledger keeps its mark (src/db/accountMark.ts), not the hash.
        const plainContent = shaBytes(JSON.stringify([e2e, amount, currency, cd, n.reversal, n.status, n.bookingDate, account, returnReason])), content = accountMark(db, plainContent, "statement-line");
        const line: ReconLine = {
          entry_key: key, stmt_id: s.id, entry_ref: n.ref, end_to_end_id: e2e, request_id: null, proposal_id: null, outcome: "unknown_end_to_end_id",
          entry_status: n.status, credit_debit: cd, reversal: n.reversal ? 1 : 0, amount_cents: amount, currency, expected_amount_cents: null, booking_date: n.bookingDate,
          return_reason: returnReason, iban_last4: last4(counterparty), remittance: tx?.remittance ?? "", detail: "",
        };
        const p = name === null ? null : payoutOf(db, name);
        if (p) {
          line.request_id = p.request_id;
          line.proposal_id = p.proposal_id;
          line.expected_amount_cents = toCents(p.terms.amount);
        }

        const earlier = storedContent.get(key) as { content_sha256: string; outcome: string } | undefined;
        if (earlier) {
          if (earlier.content_sha256 === content) { seenBefore++; return; }
          // The bank restates an entry it reported before, with other content: the first record stands; this is flagged.
          const conflictKey = shaBytes(`conflict\u0000${key}\u0000${content}`);
          // One recorded before the ledger was converted is filed under the plain hash.
          if (storedContent.get(conflictKey) || storedContent.get(shaBytes(`conflict\u0000${key}\u0000${plainContent}`))) { seenBefore++; return; }
          line.entry_key = conflictKey;
          line.outcome = "conflicting_restatement";
          line.detail = `the bank's entry ${n.ref ?? "(no reference)"} was recorded before (${earlier.outcome}); this statement restates it with other content (${eur(amount, currency)} ${cd} ${n.status}). The first record stands; a person checks with the bank`;
          put(line, content, account, p);
          return;
        }

        if (!p) {
          line.detail = e2e === null ? "no EndToEndId: not a payout Purser can name" : "no bank file payout of this company carries this EndToEndId";
        } else if (reversesReturn) {
          line.outcome = "return_reversed";
          line.detail = `a debit reversing an earlier credit (RvslInd) under the EndToEndId of ${p.request_id} (${eur(amount, currency)}; signed ${eur(line.expected_amount_cents!, p.terms.currency)}): an earlier return may be cancelled and the payout may stand. Do not pay again; a person checks with the bank`;
        } else {
          const expected = line.expected_amount_cents!;
          // The day of the line; one with no day is no later than the statement that reports it.
          const dated = n.bookingDate ?? (/^\d{4}-\d{2}-\d{2}/.test(doc.createdAt) ? doc.createdAt.slice(0, 10) : null);
          const twice = n.status === "BOOK" && bookedBefore(name!, p.proposal_id, cd, key);
          if (twice) {
            line.outcome = "duplicate_booking";
            line.detail = `the EndToEndId of ${p.request_id} is ${isReturn ? "credited back" : "booked"} a second time (${eur(amount, currency)}; signed ${eur(expected, p.terms.currency)}); a person checks with the bank at once`;
          } else if (currency !== p.terms.currency) {
            line.outcome = "currency_mismatch";
            line.detail = `booked in ${currency}; the terms signed ${p.terms.currency}`;
          } else if (amount !== expected) {
            line.outcome = "amount_mismatch";
            line.detail = `${eur(amount, currency)} on the statement; the terms signed ${eur(expected, p.terms.currency)} (${amount > expected ? "+" : "-"}${fromCents(Math.abs(amount - expected))})${amount < expected && n.status === "BOOK" ? (isReturn ? ": only part came back" : `: booked in part. Purser pays neither the rest nor the whole again by itself`) : ""}`;
          } else if (s.accountIban !== p.terms.debtor.iban) {
            line.outcome = "iban_mismatch";
            line.detail = `the payout was signed to be paid from the account ending ${p.terms.debtor.iban.slice(-4)}; the statement is of the account ending ${s.accountIban.slice(-4)}`;
          } else if (counterparty === null || ibanSha(counterparty) !== p.terms.creditor.iban_sha256) {
            line.outcome = "iban_mismatch";
            line.detail = counterparty === null ? `the statement names no ${isReturn ? "returning" : "creditor"} IBAN; the terms signed the account ending ${p.terms.creditor.iban_last4}`
              : `the ${isReturn ? "returning" : "creditor"} account ends ${counterparty.slice(-4)}; the terms signed the account ending ${p.terms.creditor.iban_last4}`;
          } else if (dated !== null && dated < firstPossibleDay(p.filed_at)) {
            line.outcome = "booked_before_file";
            line.detail = `dated ${dated}${n.bookingDate ? "" : " (the statement's own day: the line gives none)"}, before the file of ${p.request_id} was made (${p.filed_at.slice(0, 10)}): this payment may already have been made. A person asks the bank before the file is uploaded`;
          } else if (n.status !== "BOOK") {
            line.outcome = "pending";
            line.detail = `${n.status === "PDNG" ? "pending at the bank" : "for information only: not booked"}${isReturn ? " (money back)" : ""}`;
          } else if (isReturn) {
            line.outcome = "returned";
            line.detail = `${tx?.returnInfo ? "returned" : "reversed"} by the bank${returnReason ? ` (reason ${returnReason})` : ""}: the money came back. Nothing is resent: a new payment needs a new proposal and the CFO's passkey`;
          } else {
            line.outcome = "booked";
            line.detail = `booked by the bank${n.bookingDate ? ` on ${n.bookingDate}` : ""}, exactly as signed`;
          }
        }
        put(line, content, account, p);
      });
    }
  });
  return { lines, seenBefore, ignored };
}

/** A short report a person reads: the flags first, loudly; then what was booked, pending and returned. */
export function statementReport(r: StatementImport): string {
  const out: string[] = [];
  out.push(`camt.053 ${r.msg_id} (${r.version}), account ending ${r.iban_last4}, sha256 ${r.statement_sha256.slice(0, 16)}…${r.again ? " — imported before: nothing recorded again" : ""}`);
  out.push(`${r.lines.length} line(s): ${RECON_OUTCOMES.filter((o) => r.counts[o]).map((o) => `${r.counts[o]} ${o}`).join(", ") || "none"}${r.seen_before ? `; ${r.seen_before} already recorded from an earlier statement` : ""}${r.ignored ? `; ${r.ignored} credit(s) not a payout, not recorded` : ""}`);
  const row = (l: ReconLine) => `${l.request_id ?? l.end_to_end_id ?? "(no EndToEndId)"}: ${eur(l.amount_cents, l.currency)} ${l.credit_debit}${l.reversal ? " (reversal)" : ""} ${l.entry_status}${l.booking_date ? ` ${l.booking_date}` : ""}: ${l.detail}`;
  for (const l of r.lines.filter((x) => x.outcome === "duplicate_booking")) out.push(`!! DUPLICATE BOOKING: ${row(l)}`);
  for (const l of r.lines.filter((x) => needsPerson(x) && x.outcome !== "duplicate_booking")) out.push(`!  ${l.outcome}: ${row(l)}`);
  for (const l of r.lines.filter((x) => !needsPerson(x))) out.push(`   ${l.outcome}: ${row(l)}`);
  out.push("A statement only records what the bank booked: nothing was paid, resent or changed.");
  return out.join("\n");
}
