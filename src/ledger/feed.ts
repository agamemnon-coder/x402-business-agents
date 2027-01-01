// The ledger fed from what Purser already records (bookkeeping core, decision 2). Every journal line that
// src/accounting/gl.ts derives (and the opening balances books.ts adds) posts once as a two-line entry: money in debits
// the bank and credits the GL account, money out the other way round, exactly as doubleEntry does. No VAT code is set:
// Purser's records do not say which VAT applies, and the ledger does not guess.
//
// A source line is known by what never changes about it (review of PR #108, finding 1): its source, its reference,
// its accounts and currency, never its date (a payout's moves from SENT to PAID). A card charge is known by the card,
// the moment and the amount, so Airwallex re-keying it under another transaction id is the same charge. Each sync
// reconciles: a line already posted with the same amounts is left alone; a line whose amounts or accounts changed, or
// that is gone (a reversed card charge, a duplicate merged away), is reversed, and the new version posted under the
// same key with a version suffix. The ledger never loses or doubles a movement, and never changes a posted entry.

import { journal } from "../accounting/gl.js";
import { accrualVatCode, AP_ACCOUNTS, bookable, codedAccrual, elsewhereEntries, purchaseEntries, seededSettlementEntries } from "../ap/books.js";
import { ledgerInvoiceNo } from "../ap/ledgerKey.js";
import { apInvoices } from "../ap/store.js";
import { openingLines } from "../accounting/books.js";
import { claimsOf, isMonthEnd, monthEndPosts } from "../accounting/monthEndPosts.js";
import type { DB } from "../db/open.js";
import { toCents } from "../lib/money.js";
import { ACCRUAL, billHistory, carriedVat, copiesToMove, correctionKey, corrections, fits, moveKey, movePair, takenOutTwice, turnedDown, vatFixLines } from "./billHistory.js";
import { closedThrough, postEntry, reverseEntry, type LineInput } from "./core.js";
import { signedTermsRefusal } from "./termsLock.js";

export const FEED_ACTOR = "purser-feed";

const cents = (amount: string) => (amount.startsWith("-") ? -toCents(amount.slice(1)) : toCents(amount));
const VERSION = /@v(\d+)$/;

/** A purchase's line as a credit note's: the sides change, and its VAT counts the other way in the VAT overview (as in reverseEntry). */
const turned = ({ debit, credit, ...l }: LineInput): LineInput => ({ ...l, ...(debit ? { credit: debit } : { debit: credit! }), ...(l.vat_cents === undefined ? {} : { vat_cents: -l.vat_cents }) });

/** What identifies the source line: never its date. A card charge by card, moment and amount, not its transaction id. */
function identityOf(db: DB, l: { source: string; ref: string; gl_account: string; bank_account: string; currency: string }): string {
  if (l.source === "card") {
    const c = db.prepare("SELECT card_id, occurred_at, amount_cents FROM card_transactions WHERE transaction_id = ?").get(l.ref) as { card_id: string; occurred_at: string; amount_cents: number } | undefined;
    if (c) return ["card", c.card_id, c.occurred_at, c.amount_cents, l.gl_account, l.bank_account, l.currency].join("|");
  }
  return [l.source, l.ref, l.gl_account, l.bank_account, l.currency].join("|");
}

const shape = (lines: { account: string; debit: number; credit: number; currency: string }[]) =>
  JSON.stringify(lines.map((l) => [l.account, l.debit, l.credit, l.currency]).sort());

/** A posting's lines with what the Coder's coding adds to them: the cost centre, the VAT code and its VAT. */
const detail = (lines: { account: string; debit: number; credit: number; currency: string; cost_centre?: string | null | undefined; vat_code?: string | null | undefined; vat_cents?: number | null | undefined; own_account?: string | null | undefined }[]) =>
  JSON.stringify(lines.map((l) => [l.account, l.debit, l.credit, l.currency, l.cost_centre ?? null, l.vat_code ?? null, l.vat_code ? l.vat_cents ?? 0 : null, l.own_account ?? null]).sort());

interface Active { entry_id: number; base: string; version: number; doc_date: string; shape: string; detail: string }

/** The feed's postings still standing: posted by the feed, not a reversal, and not reversed since. And the VAT corrections a person approved, which follow their bill. */
function activeFeed(db: DB): Active[] {
  const rows = db.prepare(`SELECT e.entry_id, e.source_key, e.doc_date FROM ledger_entries e WHERE (e.created_by = ? OR e.source_key LIKE 'controller:%') AND e.reverses IS NULL AND e.source_key IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM ledger_entries r WHERE r.reverses = e.entry_id) ORDER BY e.entry_id`).all(FEED_ACTOR) as { entry_id: number; source_key: string; doc_date: string }[];
  const lines = db.prepare("SELECT account, debit_cents AS debit, credit_cents AS credit, currency, cost_centre, vat_code, vat_cents, own_account FROM ledger_lines WHERE entry_id = ?");
  return rows.map((r) => {
    const m = VERSION.exec(r.source_key);
    const posted = lines.all(r.entry_id) as { account: string; debit: number; credit: number; currency: string; cost_centre: string | null; vat_code: string | null; vat_cents: number | null; own_account: string | null }[];
    return { entry_id: r.entry_id, base: m ? r.source_key.slice(0, m.index) : r.source_key, version: m ? Number(m[1]) : 1, doc_date: r.doc_date, shape: shape(posted), detail: detail(posted) };
  });
}

/**
 * A bill's own entry, a VAT correction on it and what the month's end rests on it go back on the day they stood on and not today: posted again on that day, its
 * month counts it once (1 January 2027: a December bill corrected in January stood twice in December). A closed month is never posted into.
 */
const onItsOwnDay = (key: string): boolean => key.startsWith(ACCRUAL) || key.startsWith(correctionKey("")) || isMonthEnd(key);

/** The highest version ever posted under a key, reversed ones included, so a new version never reuses a key. */
function lastVersion(db: DB, base: string): number {
  const keys = (db.prepare("SELECT source_key FROM ledger_entries WHERE (created_by = ? OR source_key LIKE 'controller:%') AND source_key >= ? AND source_key < ?").all(FEED_ACTOR, base, `${base}￿`) as { source_key: string }[])
    .map((r) => r.source_key).filter((k) => k === base || (k.startsWith(`${base}@v`) && VERSION.test(k.slice(base.length))));
  return keys.reduce((n, k) => Math.max(n, k === base ? 1 : Number(VERSION.exec(k)![1])), 0);
}

/**
 * Brings the ledger in line with Purser's records. `posted`: new postings; `already`: lines posted earlier and
 * unchanged; `reversed`: earlier postings reversed because their source changed or is gone.
 */
const hasAp = (db: DB) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'ap_invoices'").get();

const changedByHand = (db: DB): Set<string> => new Set(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'ap_booking_changes'").get()
  ? (db.prepare("SELECT DISTINCT invoice_id AS id FROM ap_booking_changes").all() as { id: string }[]).map((r) => r.id) : []);

/**
 * The keys a person took out of the books by approving the Controller's proposal that a bill came twice
 * (src/agents/controllerAgent.ts decideProposal): their source still shows them, and they are not posted again. A person who corrects that
 * bill or books it otherwise later has the last word, and it is posted as any other.
 */
export function takenOut(db: DB): Set<string> {
  const has = (t: string): boolean => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
  if (!has("controller_proposals")) return new Set();
  const rows = db.prepare(`SELECT e.source_key, p.decided_at FROM controller_proposals p JOIN ledger_entries e ON e.entry_id = p.entry_id
    WHERE p.status = 'approved' AND json_extract(p.correction_json, '$.action') = 'reverse_entry' AND e.created_by = ? AND e.source_key IS NOT NULL`).all(FEED_ACTOR) as { source_key: string; decided_at: string }[];
  const later = [...(has("ap_booking_changes") ? ["SELECT 1 FROM ap_booking_changes WHERE invoice_id = @id AND changed_at > @at"] : []), ...(has("ap_corrections") ? ["SELECT 1 FROM ap_corrections WHERE invoice_id = @id AND at > @at"] : [])];
  const changed = later.length ? db.prepare(later.join(" UNION ALL ")) : null;
  return new Set(rows.map((r) => ({ key: r.source_key.replace(VERSION, ""), at: r.decided_at })).filter(({ key, at }) => !changed?.get({ id: key.slice(key.indexOf("|") + 1), at })).map((r) => r.key));
}

export interface LedgerSync {
  posted: number;
  already: number;
  reversed: number;
  /**
   * What was not booked because a signed proposal speaks for it and its stored terms no longer hash to the hash the CFO
   * signed (src/ledger/termsLock.ts): one plain sentence each. Nothing was posted or reversed for these. Present only
   * when there is one.
   */
  refused?: string[];
}

export function syncLedger(db: DB, now = new Date()): LedgerSync {
  const moved = journal(db);
  // The books' lock on signed terms: a source line or an invoice a signed proposal speaks for is booked only while its
  // stored terms still hash to what the CFO signed. A refused key is left as it stands: nothing posted, nothing reversed.
  const refusals = new Map<string, string>();
  const held = new Set<string>();
  const lines = [...openingLines(db, moved, { arBooked: true }), ...moved]; // the receivables payments are booked here (ar:pay)
  const want = new Map<string, { date: string; description: string; doc_ref: string; pair: LineInput[]; coded?: boolean; rebooked?: boolean }>();
  const seen = new Map<string, number>();
  const invoiceOf = db.prepare("SELECT invoice_no FROM transfers WHERE request_id = ?");
  for (const l of lines) {
    const c = cents(l.amount);
    if (c === 0) continue;
    const base = identityOf(db, l);
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    const why = l.approval ? signedTermsRefusal(db, l.approval) : null;
    if (why) { refusals.set(l.approval, why); held.add(n === 1 ? base : `${base}#${n}`); continue; }
    // A payout that settles an inbox payable names the invoice on its 2100 line, as the accrual does, so ageing nets them.
    const settles = l.source === "transfer" && l.gl_account === "2100" ? (invoiceOf.get(l.ref) as { invoice_no: string } | undefined)?.invoice_no : undefined;
    const gl: LineInput = { account: l.gl_account, currency: l.currency, cost_centre: l.cost_centre || undefined, party: l.counterparty || undefined, memo: l.rule || undefined, ...(settles ? { doc_ref: settles } : {}) };
    const bank: LineInput = { account: l.bank_account, currency: l.currency };
    want.set(n === 1 ? base : `${base}#${n}`, { date: l.date, description: l.description, doc_ref: l.proof || l.ref, pair: c > 0 ? [{ ...bank, debit: c }, { ...gl, credit: c }] : [{ ...gl, debit: -c }, { ...bank, credit: -c }] });
  }
  // The payables inbox's invoices the books hold, on receipt: the expense (with its Dutch VAT code when the invoice's
  // tax is 21% or 9% of its net, so it counts in 5b; with PF_DE19 when a supplier with a German VAT id charged 19%, so
  // it counts on the overview's own foreign-VAT row, never in 5b) and its VAT (input VAT 1510, or for PF_DE19 foreign VAT
  // to reclaim, 1515) against what is owed (2100), the same entries as the
  // inbox's CSV sink (src/ap/books.ts accrualEntries). One posting per invoice; one that leaves the books (rejected) is
  // reversed like any other source that is gone. An invoice the Coder coded (src/ap/coderAgent.ts) posts its entries line
  // for line: each net line with its own cost centre, VAT code and VAT (for a reverse-charge code the VAT the company
  // owes itself, so the VAT overview counts it in its rubric and in 5b); a line without a VAT code carries none.
  // A bill a person once booked by hand is compared to the last detail, also when that booking no longer stands (a correction
  // of the reading ended it): the account it had must leave the ledger, even where the amounts stayed the same.
  // A credit note a person accepted is the same posting the other way round, under the same kind of key: one that is refused
  // or corrected afterwards is taken back like any bill.
  const rebooked = changedByHand(db);
  const bills = hasAp(db) ? apInvoices(db) : [];
  for (const inv of bills.filter(bookable)) {
    const key = ledgerInvoiceNo(inv.invoice_no, inv.vendor);
    const locked = inv.proposal_id ? signedTermsRefusal(db, inv.proposal_id, { amount_cents: toCents(inv.total), currency: inv.currency }) : null;
    if (locked) { refusals.set(inv.proposal_id!, locked); held.add(`${ACCRUAL}${inv.id}`); continue; }
    // Its reading does not open now, so neither does its supplier's VAT number: what is posted stands, what is not waits.
    if (inv.unopened) { held.add(`${ACCRUAL}${inv.id}`).add(`ap-seeded-paid|${inv.id}`); continue; }
    const es = purchaseEntries(inv), note = inv.doc_kind === "credit_note";
    const coded = codedAccrual(inv);
    // Input VAT (1510), or a German supplier's VAT on its own account (1515, src/ap/books.ts accrualEntries).
    const vat = es.find((e) => e.account === AP_ACCOUNTS.inputVat || e.account === AP_ACCOUNTS.foreignVat);
    const net = es[0]!;
    // Dutch VAT (21% or 9%) counts in 5b; a German supplier's 19% is Germany's VAT and goes on its own row.
    const code = vat && !coded ? accrualVatCode(toCents(net.debit), toCents(vat.debit), inv.reading?.vat_id) : null;
    const pair: LineInput[] = es.map((e) => {
      const debit = e.debit ? toCents(e.debit) : 0;
      const credit = e.credit ? toCents(e.credit) : 0;
      const base: LineInput = { account: e.account, currency: e.currency, ...(debit ? { debit } : { credit }), party: inv.vendor, memo: e.memo };
      if (coded && e.account !== "2100") return { ...base, ...(e.cost_centre ? { cost_centre: e.cost_centre } : {}), ...(e.vat_code ? { vat_code: e.vat_code, vat_cents: e.vat_cents ?? 0 } : {}), ...(e.own_account ? { own_account: e.own_account } : {}) };
      if (!coded && e === net) return { ...base, ...(inv.cost_centre ? { cost_centre: inv.cost_centre } : {}), ...(code ? { vat_code: code, vat_cents: toCents(vat!.debit) } : {}) };
      if (e.account === "2100") return { ...base, doc_ref: key, ...(inv.due_date && !note ? { due_date: inv.due_date } : {}) };
      return base;
    }).map((l) => (note ? turned(l) : l));
    want.set(`${ACCRUAL}${inv.id}`, { date: net.date, description: note ? `${inv.vendor} credit note ${inv.invoice_no} (accepted)` : `${inv.vendor} invoice ${inv.invoice_no} (received)`, doc_ref: key, pair, ...(coded || rebooked.has(inv.id) ? { coded: true } : {}), ...(inv.coding?.changed ? { rebooked: true } : {}) });
    // Seeded as paid with no payout (a test company's history, simulated): settled against equity, so 2100 does not stay open.
    // A bill a person closed as paid another way (src/ap/paidElsewhere.ts) is settled the same way; opening it again reverses it.
    const away = elsewhereEntries(db, inv);
    if (away.length) {
      want.set(`ap-paid-elsewhere|${inv.id}`, { date: away[0]!.date, description: `${inv.vendor} invoice ${inv.invoice_no} (paid another way, not by Purser)`, doc_ref: key,
        pair: away.map((e) => ({ account: e.account, currency: e.currency, ...(e.debit ? { debit: toCents(e.debit) } : { credit: toCents(e.credit) }), party: inv.vendor, memo: e.memo, ...(e.account === AP_ACCOUNTS.payable ? { doc_ref: key } : {}) })) });
    }
    const settled = seededSettlementEntries(db, inv);
    if (settled.length) {
      want.set(`ap-seeded-paid|${inv.id}`, { date: settled[0]!.date, description: `${inv.vendor} invoice ${inv.invoice_no} (paid before the company started, simulated)`, doc_ref: key,
        pair: settled.map((e) => ({ account: e.account, currency: e.currency, ...(e.debit ? { debit: toCents(e.debit) } : { credit: toCents(e.credit) }), party: inv.vendor, memo: e.memo, ...(e.account === AP_ACCOUNTS.payable ? { doc_ref: key } : {}) })) });
    }
  }

  // What a person booked at a month's end, for as long as its reason stands (src/accounting/monthEndPosts.ts).
  for (const key of takenOut(db)) want.delete(key);
  const active = activeFeed(db), history = billHistory(db), twice = takenOutTwice(db), down = turnedDown(bills, history, twice, () => now.toISOString().slice(0, 10));
  // A VAT correction stands for as long as the bill is in the books with the VAT it was made for.
  const fixes = corrections(db), fixOf = new Map(fixes.map((c) => [c.key, c.bill]));
  for (const c of fixes) {
    if (c.bill && held.has(ACCRUAL + c.bill)) { held.add(c.key); continue; }
    const lines = c.bill ? want.get(ACCRUAL + c.bill)?.pair : db.prepare("SELECT 1 FROM ledger_entries WHERE reverses = ?").get(c.entry_id) ? undefined : c.on.lines;
    if (!lines || (c.bill && fits(fixes, c.bill, lines) !== c)) continue;
    // On the account the cost stands on now, when a person chose another one.
    const account = lines.some((l) => l.account === c.fix.account) ? c.fix.account : lines.find((l) => l.vat_code === c.fix.vat_code)?.account;
    want.set(c.key, { date: c.date, description: c.description, doc_ref: "", pair: vatFixLines(c.id, c.fix, carriedVat(c.on.lines, c.fix.vat_code), account), coded: c.coded });
  }
  // A copy a person took out went back on the day of the approval until 1 January 2027: its own month still has it, unless that one is closed.
  for (const m of copiesToMove(twice, db)) {
    const key = moveKey(m.back.entry_id);
    if (m.entry.posting_date.slice(0, 7) > (closedThrough(db) ?? "") || active.some((a) => a.base.startsWith(`${key}|`))) for (const p of movePair(m)) want.set(key + p.key, { date: p.date, description: `Entry ${m.entry.entry_id} was booked twice: taken back on its own day${p.key === "|day" ? ", and not on the day that was approved" : ""}`, doc_ref: "", pair: p.lines, coded: true });
  }
  const claims = claimsOf([...want].flatMap(([key, w]) => (key.startsWith(ACCRUAL) ? [[key.slice(ACCRUAL.length), w.pair] as const] : [])), down, fixes);
  const monthEnd = monthEndPosts(db, bills, { claims, down, history, twice }, (id) => held.has(ACCRUAL + id));
  for (const [key, w] of monthEnd.want) want.set(key, { ...w, coded: true });

  const standing = new Map<string, Active>();
  const extra: Active[] = [];
  for (const a of active) {
    if (held.has(a.base) || monthEnd.left.some((k) => a.base === k || a.base.startsWith(`${k}|`))) continue;
    const had = standing.get(a.base);
    if (had) extra.push(had);
    standing.set(a.base, a);
  }
  let posted = 0;
  let already = 0;
  let reversed = 0;
  for (const [key, { date, description, doc_ref, pair, coded, rebooked }] of want) {
    const a = standing.get(key);
    standing.delete(key);
    const lines = pair.map((p) => ({ ...p, debit: p.debit ?? 0, credit: p.credit ?? 0 }));
    // A coded accrual is also the same only when its cost centres and VAT codes are: one posted before the coding was
    // stored is reversed and posted again with them.
    // The day can move too: a bill's own date was corrected, its last day, or the day it was paid.
    if (a && a.shape === shape(lines) && (!coded || a.detail === detail(lines)) && (!onItsOwnDay(key) || a.doc_date === date)) { already += 1; continue; }
    if (a) { reverseEntry(db, a.entry_id, rebooked ? "a person changed its booking" : "its source changed", FEED_ACTOR, now, onItsOwnDay(key) ? a.doc_date : undefined); reversed += 1; }
    const v = lastVersion(db, key) + 1;
    const r = postEntry(db, { date, description, created_by: FEED_ACTOR, source_key: v === 1 ? key : `${key}@v${v}`, doc_ref, lines: pair }, now);
    if (r.duplicate) already += 1;
    else posted += 1;
  }
  // What the records no longer show (a card charge reversed, a duplicate merged away) is reversed, never deleted.
  // A bill turned down leaves the books today. One that is held or waits again may come back, on its own day: then that month would count it twice.
  const known = new Set(bills.map((i) => i.id));
  for (const a of [...standing.values(), ...extra]) {
    const id = a.base.startsWith(ACCRUAL) ? a.base.slice(ACCRUAL.length) : fixOf.get(a.base) ?? null, today = id !== null && (down.has(id) || !known.has(id));
    reverseEntry(db, a.entry_id, "its source no longer shows this movement", FEED_ACTOR, now, onItsOwnDay(a.base) && !today ? a.doc_date : undefined);
    reversed += 1;
  }
  return { posted, already, reversed, ...(refusals.size ? { refused: [...refusals.values()] } : {}) };
}
