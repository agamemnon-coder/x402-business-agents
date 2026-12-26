// What an approved card charge really cost (P13-034). An authorisation is a promise: the merchant may take all of it,
// part of it, more than once, or none; and money may come back later as a refund or, after a dispute, as a chargeback.
// Each is a state of its own here:
//   - PART_SETTLED: the merchant took part so far. Only that part is booked; the rest stays counted against the card's
//     limit until it is taken or released;
//   - SETTLED: what was taken, which can be less or more than authorised (more: a person is told);
//   - RELEASED: nothing was taken; nothing stays booked;
//   - money back (refund, chargeback, a settled payment taken back) is an entry of its own, never a charge, never a
//     charge undone: the card's spend of that month stays what it was;
//   - a dispute with the merchant (card_disputes) is shown with its state and books nothing. Winning it books nothing
//     either: only the money coming back does.
//
// A webhook only asks (askCardMoney): the card's events, and the dispute, are read from Airwallex (readCardMoney, on the
// runner's card poll) and only that answer counts. Nothing here pays, thaws a card, opens a window or sends anything, and
// a charge released, refunded or charged back keeps the purchase window it used: the same purchase is never made again
// by itself (./cards.ts expectedByWindow, ./remoteAuth.ts windowExpects).

import type { IssuingRail } from "../airwallex/issuing.js";
import type { CardEvent, CardMoneyKind } from "../airwallex/cardEvents.js";
import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { fromCents } from "../lib/money.js";

/** An older ledger opened to be read only (the dashboard, the reports) has not got the columns yet: there the authorisation is all that is known. */
const knows = (db: DB): boolean => (db.prepare("PRAGMA table_info(card_transactions)").all() as { name: string }[]).some((c) => c.name === "money_state");
/** SQL: what the books take for an approved charge: what was taken so far, else what is still authorised. */
export const bookedSql = (db: DB): string => (knows(db) ? "COALESCE(settled_cents, open_cents, amount_cents)" : "amount_cents");
/** SQL: what it counts for against a limit: taken, plus what the merchant may still take. */
export const heldSql = (db: DB): string => (knows(db) ? "COALESCE(COALESCE(settled_cents, 0) + open_cents, settled_cents, amount_cents)" : "amount_cents");
/** SQL: a charge Airwallex declined. One it approved and the merchant let go is none: no limit stopped it. */
export const declinedSql = (db: DB): string => (knows(db) ? "(approved = 0 AND money_state IS NULL)" : "approved = 0");
/** The kinds that give the company money back, and the one that takes such money away again. */
const MONEY_BACK: readonly CardMoneyKind[] = ["refund", "chargeback", "payment_reversed"];

const CARD_MONEY_ASKED = "card.money_asked";
const CARD_MONEY_READ = "card.money_read";
const CARD_MONEY_READ_FAILED = "card.money_read_failed";
const CARD_DISPUTE_ASKED = "card.dispute_asked";
const DISPUTE_READ = "card.dispute_read", DISPUTE_READ_FAILED = "card.dispute_read_failed";
/** After a read that failed, the next try waits this long. */
const RETRY_MS = 5 * 60_000;

const lastOf = (db: DB, event: string, subject: string) =>
  db.prepare("SELECT seq, ts, payload_json FROM audit_log WHERE event = ? AND subject = ? ORDER BY seq DESC LIMIT 1").get(event, subject) as { seq: number; ts: string; payload_json: string } | undefined;

/** Asks for the card's events to be read again: once for each piece of news (`key`), whoever reports it and however often. */
export function askCardMoney(db: DB, cardId: string, key: string, why: string, now: Date): void {
  if (db.prepare("SELECT 1 FROM audit_log WHERE event = ? AND subject = ? AND json_extract(payload_json, '$.key') = ?").get(CARD_MONEY_ASKED, cardId, key)) return;
  audit(db, "system", CARD_MONEY_ASKED, cardId, { key, why, note: "Airwallex is read for it; the news itself books nothing" }, now);
}

/** Asks for one dispute to be read (its id from a webhook, nothing else of the webhook). */
export function askCardDispute(db: DB, disputeId: string, event: string, now: Date): void {
  audit(db, "system", CARD_DISPUTE_ASKED, disputeId, { webhook: event, note: "the dispute is read at Airwallex; the webhook's body is not trusted" }, now);
}

/**
 * The subjects asked for and not read since, leaving out those whose last read failed moments ago; `seq`: the newest ask
 * the read answers. An ask that comes while Airwallex is being read is not in that answer, so it is read for again.
 */
function due(db: DB, asked: string, read: string, failed: string, now: Date): { subject: string; seq: number }[] {
  const rows = db.prepare(`SELECT subject, MAX(seq) AS seq FROM audit_log WHERE event = ? AND subject IS NOT NULL GROUP BY subject ORDER BY seq`).all(asked) as { subject: string; seq: number }[];
  return rows.filter((r) => {
    const done = lastOf(db, read, r.subject);
    if (done && (JSON.parse(done.payload_json) as { asked: number }).asked >= r.seq) return false;
    const f = lastOf(db, failed, r.subject);
    return !f || now.getTime() - Date.parse(f.ts) >= RETRY_MS;
  });
}

/** For a person: an alarm in the audit log, once for each reason. */
function flag(db: DB, subject: string, outcome: string, now: Date): void {
  if (db.prepare("SELECT 1 FROM audit_log WHERE event = 'airwallex.disagrees' AND subject = ? AND json_extract(payload_json, '$.outcome') = ?").get(subject, outcome)) return;
  audit(db, "system", "airwallex.disagrees", subject, { event: "card money read at Airwallex", object: "card_transaction", outcome }, now);
}

interface ChargeRow { agent: string; amount_cents: number; currency: string; merchant: string; status: string; approved: number; settled_cents: number | null; open_cents: number | null; money_state: string | null }
const chargeOf = (db: DB, id: string) => db.prepare("SELECT agent, amount_cents, currency, merchant, status, approved, settled_cents, open_cents, money_state FROM card_transactions WHERE transaction_id = ?").get(id) as ChargeRow | undefined;

/** Records the events not on record yet and brings each charge they are about in line. Returns how many were new. */
function recordCardEvents(db: DB, events: readonly CardEvent[], now = new Date()): number {
  return db.transaction((): number => {
    let fresh = 0;
    const touched = new Set<string>();
    for (const e of [...events].sort((a, b) => a.occurredAt.localeCompare(b.occurredAt))) {
      if (e.kind === null) continue;
      const card = db.prepare("SELECT agent FROM cards WHERE card_id = ?").get(e.cardId) as { agent: string } | undefined;
      if (!card) throw new Error(`card event ${e.eventId} is on a card that is not an agent's`);
      // An event in another currency than its charge cannot be added up with it.
      const charge = chargeOf(db, e.transactionId);
      const kind = charge && charge.currency !== e.currency ? "unknown" as const : e.kind;
      const r = db.prepare(`INSERT INTO card_money_events (event_id, transaction_id, lifecycle_id, card_id, agent, kind, amount_cents, currency, merchant, mcc, occurred_at, recorded_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(event_id) DO NOTHING`).run(e.eventId, e.transactionId, e.lifecycleId, e.cardId, card.agent, kind, e.amountCents, e.currency, e.merchant, e.mcc, e.occurredAt, now.toISOString());
      touched.add(e.transactionId);
      if (!r.changes) continue;
      fresh++;
      if (kind === "unknown") { flag(db, e.transactionId, `Airwallex reports something about a card transaction Purser does not know (${e.eventId}); nothing is booked for it, a person checks it`, now); continue; }
      if (MONEY_BACK.includes(kind) || kind === "credit_taken_back") {
        audit(db, "system", `card.${kind}`, e.transactionId, { agent: card.agent, event_id: e.eventId, lifecycle_id: e.lifecycleId, merchant: e.merchant, amount: fromCents(e.amountCents), currency: e.currency, note: kind === "credit_taken_back" ? "money given back earlier was taken away again" : "money back to the company; it is no charge, and nothing is paid again for it" }, now);
        overReturned(db, e, now);
      }
    }
    for (const id of touched) settle(db, id, now);
    return fresh;
  }).immediate();
}

/** More came back than was ever taken for the same payment: a person checks it. */
function overReturned(db: DB, e: CardEvent, now: Date): void {
  if (!e.lifecycleId || e.kind === "credit_taken_back") return;
  const sum = (kinds: readonly string[]) => (db.prepare(`SELECT COALESCE(SUM(amount_cents), 0) AS n FROM card_money_events WHERE lifecycle_id = ? AND currency = ? AND kind IN (${kinds.map(() => "?").join(", ")})`).get(e.lifecycleId, e.currency, ...kinds) as { n: number }).n;
  const taken = sum(["settled", "part_settled"]), back = sum(MONEY_BACK) - sum(["credit_taken_back"]);
  if (taken > 0 && back > taken) flag(db, e.transactionId, `more came back (${e.currency} ${fromCents(back)}) than the merchant took (${fromCents(taken)}) for one card payment; a person checks it`, now);
}

/** The charge's own state, from every event on record for it. A charge Purser has no row of is left to the card poll. */
function settle(db: DB, id: string, now: Date): void {
  const row = chargeOf(db, id);
  if (!row) return;
  const ev = db.prepare("SELECT kind, amount_cents, lifecycle_id FROM card_money_events WHERE transaction_id = ?").all(id) as { kind: CardMoneyKind; amount_cents: number; lifecycle_id: string | null }[];
  const sum = (...k: CardMoneyKind[]) => ev.filter((e) => k.includes(e.kind)).reduce((n, e) => n + e.amount_cents, 0);
  const taken = sum("settled", "part_settled"), released = sum("released");
  const authorised = (sum("authorised") || row.amount_cents) + sum("raised");
  // A charge on record as refused is not brought back to life by an event; money taken on it all the same is for a person.
  // One that was approved and then let go (the list says so before the events do) ends as its events say.
  const letGo = (row.status === "REVERSED" || row.status === "EXPIRED") && (taken > 0 || released >= authorised);
  if (row.approved !== 1 && row.money_state === null && !letGo) {
    if (taken) flag(db, id, `${row.merchant || "a merchant"} took ${row.currency} ${fromCents(taken)} on a charge that was not approved; not booked, a person checks it`, now);
    return;
  }
  if (!taken && !released && !sum("raised")) return;
  const over = ev.some((e) => e.kind === "settled") || taken + released >= authorised;
  const state = taken ? (over ? "SETTLED" : "PART_SETTLED") : released >= authorised ? "RELEASED" : "AUTHORISED";
  const open = state === "SETTLED" || state === "RELEASED" ? 0 : authorised - taken - released;
  const settled = taken || null;
  if (row.money_state === state && row.settled_cents === settled && row.open_cents === open) return;
  db.prepare("UPDATE card_transactions SET money_state = ?, settled_cents = ?, open_cents = ?, lifecycle_id = COALESCE(lifecycle_id, ?), status = ?, approved = ? WHERE transaction_id = ?")
    .run(state, settled, open, ev.find((e) => e.lifecycle_id)?.lifecycle_id ?? null, state === "RELEASED" ? "REVERSED" : state === "SETTLED" ? "CLEARED" : row.status, state === "RELEASED" ? 0 : 1, id);
  audit(db, "system", `card.${state.toLowerCase()}`, id, {
    agent: row.agent, merchant: row.merchant, currency: row.currency, authorised: fromCents(authorised), taken: fromCents(taken), released: fromCents(released), open: fromCents(open),
  }, now);
  if (taken > authorised) flag(db, id, `${row.merchant || "a merchant"} took ${row.currency} ${fromCents(taken)}, more than the ${fromCents(authorised)} that was authorised; a person checks it`, now);
}

/**
 * Reads at Airwallex what was asked for: a card's events, a dispute. A read that fails books nothing and is tried again
 * later. Returns how many events were new. `rail` without these reads (an older stand-in): the asks stay open.
 */
export async function readCardMoney(db: DB, rail: Pick<IssuingRail, "listCardEvents" | "getDispute">, now = new Date()): Promise<number> {
  let fresh = 0;
  const failed = (event: string, subject: string, e: unknown) => audit(db, "system", event, subject, { error: (e as Error).message.slice(0, 200) }, now);
  if (rail.getDispute) for (const { subject: id, seq } of due(db, CARD_DISPUTE_ASKED, DISPUTE_READ, DISPUTE_READ_FAILED, now)) {
    try {
      const d = await rail.getDispute(id);
      db.transaction(() => {
        const was = db.prepare("SELECT status FROM card_disputes WHERE dispute_id = ?").get(id) as { status: string } | undefined;
        db.prepare(`INSERT INTO card_disputes (dispute_id, event_id, status, detailed_status, reason, amount_cents, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(dispute_id) DO UPDATE SET status = excluded.status, detailed_status = excluded.detailed_status, reason = excluded.reason, amount_cents = excluded.amount_cents, updated_at = excluded.updated_at`)
          .run(d.id, d.eventId, d.status, d.detailedStatus, d.reason, d.amountCents, now.toISOString());
        audit(db, "system", DISPUTE_READ, id, { asked: seq, status: d.status, was: was?.status ?? null, amount: fromCents(d.amountCents), note: "shown only: a dispute books nothing, the money coming back does" }, now);
        // Won: the money back is an event of the card, on its way or there already.
        const about = db.prepare("SELECT card_id FROM card_money_events WHERE event_id = ?").get(d.eventId) as { card_id: string } | undefined;
        for (const c of d.status === "WON" ? (about ? [about] : db.prepare("SELECT card_id FROM cards").all() as { card_id: string }[]) : []) askCardMoney(db, c.card_id, `dispute:${id}:WON`, "a dispute was won", now);
      }).immediate();
    } catch (e) { failed(DISPUTE_READ_FAILED, id, e); }
  }
  if (rail.listCardEvents) for (const { subject: cardId, seq } of due(db, CARD_MONEY_ASKED, CARD_MONEY_READ, CARD_MONEY_READ_FAILED, now)) {
    try {
      const events = await rail.listCardEvents(cardId);
      const n = recordCardEvents(db, events, now);
      fresh += n;
      audit(db, "system", CARD_MONEY_READ, cardId, { asked: seq, events: events.length, fresh: n }, now);
    } catch (e) {
      // Once can be the line; twice in a row is for a person: what merchants took on this card is not up to date.
      const before = lastOf(db, CARD_MONEY_READ_FAILED, cardId);
      failed(CARD_MONEY_READ_FAILED, cardId, e);
      if (before && before.seq > (lastOf(db, CARD_MONEY_READ, cardId)?.seq ?? 0)) flag(db, cardId, `what merchants took on this card could not be read at Airwallex (${(e as Error).message.slice(0, 120)}); a person checks it`, now);
    }
  }
  // A charge that reached the ledger only after its events were read (its webhook was lost, the list shows it later).
  for (const c of db.prepare("SELECT DISTINCT e.transaction_id AS id FROM card_money_events e JOIN card_transactions t ON t.transaction_id = e.transaction_id WHERE t.money_state IS NULL").all() as { id: string }[]) db.transaction(() => settle(db, c.id, now)).immediate();
  return fresh;
}

const BACK: Record<string, string> = { refund: "refunded", chargeback: "charged back", payment_reversed: "taken back", credit_taken_back: "a refund taken away again" };
export interface CardMoneyBack { event_id: string; transaction_id: string; agent: string; kind: string; merchant: string; mcc: string | null; currency: string; occurred_at: string; /** Signed: money in, or such money taken away again. */ cents: number; words: string }
/** Money the cards' payments gave back, each as Airwallex reported it. */
export function cardMoneyBack(db: DB): CardMoneyBack[] {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'card_money_events'").get()) return [];
  const rows = db.prepare(`SELECT *, CASE WHEN kind = 'credit_taken_back' THEN -amount_cents ELSE amount_cents END AS cents FROM card_money_events WHERE kind IN ('${Object.keys(BACK).join("', '")}') ORDER BY occurred_at, event_id`).all() as Omit<CardMoneyBack, "words">[];
  return rows.map((r) => ({ ...r, words: BACK[r.kind]! }));
}

/** How a charge stands, in a few plain words; null when only its authorisation is known. */
export function cardMoneyWords(db: DB, transactionId: string): string | null {
  if (!knows(db)) return null;
  const c = chargeOf(db, transactionId);
  if (!c?.money_state) return null;
  const lifecycle = (db.prepare("SELECT lifecycle_id FROM card_transactions WHERE transaction_id = ?").get(transactionId) as { lifecycle_id: string | null }).lifecycle_id;
  const back = lifecycle ? db.prepare("SELECT kind, SUM(amount_cents) AS n FROM card_money_events WHERE lifecycle_id = ? AND kind IN ('refund', 'chargeback', 'payment_reversed') GROUP BY kind ORDER BY kind").all(lifecycle) as { kind: string; n: number }[] : [];
  const open = db.prepare("SELECT d.status FROM card_disputes d JOIN card_money_events e ON e.event_id = d.event_id WHERE e.transaction_id = ? AND d.status IN ('SUBMITTED', 'IN_PROGRESS') LIMIT 1").get(transactionId);
  const words = c.money_state === "PART_SETTLED" ? `paid in part: ${fromCents(c.settled_cents!)} taken, ${fromCents(c.open_cents!)} still open`
    : c.money_state === "RELEASED" ? "released by the merchant, nothing paid" : c.money_state === "SETTLED" ? "paid" : "authorised, not taken yet";
  return [words, ...back.map((b) => `${fromCents(b.n)} ${BACK[b.kind]}`), ...(open ? ["in dispute with the merchant"] : [])].join("; ");
}
