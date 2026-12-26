// What each rail did in this ledger, with its proof (awards item 1): Airwallex and Alta are where the money moves
// and where the limits hold; Purser is the control layer above them. Every item is read from the ledger and carries
// the id or transaction that proves it: an Airwallex id (as the sandbox API returns it), or an Alta testnet explorer
// link. Nothing here is typed in by hand; an item the ledger has no record of is left out.

import { SANDBOX_SETTLED } from "../config/brand.js";
import type { DB } from "../db/open.js";
import { fromCents } from "../lib/money.js";
import { EXPLORER_TX } from "../metal/network.js";
import { declinedSql } from "../policy/cardMoney.js";

export interface RailItem {
  /** What the rail did, in a few words. */
  what: string;
  /** The numbers, in plain words. */
  detail: string;
  /** The proof: an Airwallex id (no public link) or an Alta transaction (explorer link). */
  proof: { label: string; href: string | null } | null;
  /** True where the sandbox simulates the other side (a merchant's charge, a deposit), said so on the page. */
  simulated?: boolean;
}

export interface RailsView {
  airwallex: RailItem[];
  metal: RailItem[];
}

type Row = Record<string, unknown>;
const has = (db: DB, table: string) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);
const all = (db: DB, sql: string, ...a: unknown[]) => db.prepare(sql).all(...a) as Row[];
const one = (db: DB, sql: string, ...a: unknown[]) => db.prepare(sql).get(...a) as Row | undefined;
const short = (s: string) => (s.length > 14 ? `${s.slice(0, 10)}…${s.slice(-4)}` : s);
const tx = (hash: unknown): RailItem["proof"] => (typeof hash === "string" && /^0x[0-9a-fA-F]{64}$/.test(hash) ? { label: short(hash), href: `${EXPLORER_TX}${hash}` } : null);
const awxId = (id: unknown): RailItem["proof"] => (typeof id === "string" && id ? { label: `Airwallex id ${short(id)}`, href: null } : null);
const events = (db: DB, event: string) => all(db, "SELECT ts, subject, payload_json FROM audit_log WHERE event = ? ORDER BY seq", event).map((r) => ({ ts: String(r.ts), subject: String(r.subject ?? ""), p: JSON.parse(String(r.payload_json)) as Row }));
const AGENT = { sourcing: "Sourcing agent", support: "Support agent", treasury: "Treasury agent" } as Record<string, string>;

export function railsView(db: DB): RailsView {
  const airwallex: RailItem[] = [];
  const metal: RailItem[] = [];

  // Airwallex Issuing: the cards, and Airwallex's own approve or decline on each charge.
  const issued = events(db, "card.issued");
  if (issued.length) {
    airwallex.push({ what: "A company card per agent (Issuing)", detail: `${issued.length} virtual Visa cards; each card's limits, merchant categories and currency sit on the card at Airwallex`, proof: { label: issued.map((c) => `•••• ${String(c.p.last4)}`).join(" · "), href: null } });
  }
  if (has(db, "card_transactions")) {
    const ok = all(db, "SELECT transaction_id, amount_cents, merchant FROM card_transactions WHERE approved = 1 ORDER BY occurred_at");
    const no = all(db, `SELECT transaction_id, amount_cents, merchant, failure_reason FROM card_transactions WHERE ${declinedSql(db)} ORDER BY occurred_at`);
    if (ok.length) airwallex.push({ what: "Approved by Airwallex", detail: `${ok.length} charge${ok.length > 1 ? "s" : ""}, €${fromCents(ok.reduce((s, r) => s + Number(r.amount_cents), 0))} in all, inside the card's limits`, proof: awxId(ok[0]!.transaction_id), simulated: true });
    if (no.length) {
      const why = [...new Set(no.map((r) => String(r.failure_reason ?? "declined")))].join(", ");
      airwallex.push({ what: "Declined by Airwallex", detail: `${no.length} charge${no.length > 1 ? "s" : ""} the card refused itself (${why}); the agent could not spend past it`, proof: awxId(no[0]!.transaction_id), simulated: true });
    }
  }
  // FX and SWIFT: the conversion on the locked quote and the payout, both carrying the approval hash.
  if (has(db, "fx_conversions")) {
    for (const c of all(db, "SELECT conversion_id, buy_amount, sell_amount, status FROM fx_conversions")) {
      airwallex.push({ what: "FX conversion on a locked quote", detail: `USD ${c.sell_amount} → EUR ${c.buy_amount}, only the shortfall, ${String(c.status)}`, proof: awxId(c.conversion_id) });
    }
  }
  if (has(db, "transfers")) {
    for (const t of all(db, "SELECT transfer_id, amount, currency, status, fee_actual, invoice_no FROM transfers WHERE transfer_id IS NOT NULL")) {
      // PAID is the sandbox's settlement, which Purser itself triggers (settleInSandbox): said as simulated.
      airwallex.push({ what: "SWIFT payout of an invoice", detail: `${String(t.currency)} ${t.amount} to the allowlisted supplier, ${t.status === "PAID" ? `PAID ${SANDBOX_SETTLED}` : String(t.status)}${t.fee_actual ? `, fee ${t.fee_actual}` : ""}; the approval hash is in the transfer's metadata`, proof: awxId(t.transfer_id), simulated: t.status === "PAID" });
    }
  }
  // Global Accounts: retailers' payments, matched to their invoices by the receivables agent.
  if (has(db, "receipts")) {
    const r = all(db, "SELECT deposit_id, currency, outcome FROM receipts ORDER BY received_at");
    if (r.length) {
      const matched = r.filter((x) => x.outcome === "MATCHED").length;
      const cur = [...new Set(r.map((x) => String(x.currency)))].join(" and ");
      airwallex.push({ what: "Retailers pay into Global Accounts", detail: `${r.length} payments in ${cur}: ${matched} matched to their invoice, ${r.length - matched} escalated to the CFO (short, or no invoice)`, proof: awxId(r[0]!.deposit_id), simulated: true });
    }
  }
  // Webhooks: Airwallex tells the runner about each card, payout, conversion and deposit as it changes.
  if (has(db, "airwallex_events")) {
    const w = one(db, "SELECT COUNT(*) AS n, SUM(CASE WHEN agrees = 0 THEN 1 ELSE 0 END) AS odd, COUNT(DISTINCT object) AS kinds FROM airwallex_events");
    const first = one(db, "SELECT event_id FROM airwallex_events ORDER BY received_at, rowid LIMIT 1");
    if (w && Number(w.n) > 0) {
      airwallex.push({ what: "Airwallex reports each change by webhook", detail: `${Number(w.n)} events on ${Number(w.kinds)} kinds of object, each signed by Airwallex and checked at the relay and again on the runner; ${Number(w.odd) ? `${Number(w.odd)} the ledger could not explain, raised as an alarm` : "all matched the ledger"}`, proof: awxId(first?.event_id) });
    }
  }
  for (const d of events(db, "credit.deposited")) {
    airwallex.push({ what: "Alta earnings booked at Airwallex", detail: `USD ${String(d.p.amount)} booked once as a simulated sandbox deposit that names the sweep's testnet transaction (no test USD reached Airwallex)`, proof: awxId(d.p.deposit_id), simulated: true });
  }

  // Alta: the mandates, the payments under them, and the chain's own refusals.
  const bound = events(db, "mandate.bound").filter((m) => m.subject in AGENT);
  if (bound.length) {
    // As each agent's mandate stands now: the last bind or replacement.
    const now = [...bound, ...events(db, "mandate.replaced").filter((m) => m.subject in AGENT)].reduce((m, e) => m.set(e.subject, e), new Map<string, (typeof bound)[number]>());
    metal.push({ what: "A mandate per agent, on chain", detail: [...now.values()].map((m) => `${AGENT[m.subject]}: ${String(m.p.cap)} a payment, ${String(m.p.budget)} in total, one payee`).join("; "), proof: tx(bound[0]!.p.tx) });
  }
  if (has(db, "sales")) {
    const s = one(db, "SELECT COUNT(*) AS n, MIN(CASE WHEN tx_hash IS NOT NULL THEN tx_hash END) AS first FROM sales WHERE status = 'DELIVERED' AND scheme = 'exact'");
    if (s && Number(s.n) > 0) {
      const firstTx = one(db, "SELECT tx_hash FROM sales WHERE status = 'DELIVERED' AND tx_hash IS NOT NULL ORDER BY sale_id LIMIT 1");
      metal.push({ what: "Paid per request (x402), with a signed order", detail: `${String(s.n)} stock checks sold, each paid under the customer's mandate and settled by Alta's facilitator`, proof: tx(firstTx?.tx_hash) });
    }
  }
  if (has(db, "upstream_purchases")) {
    const n = one(db, "SELECT COUNT(*) AS n FROM upstream_purchases WHERE outcome = 'PAID'");
    const first = one(db, "SELECT tx_hash FROM upstream_purchases WHERE outcome = 'PAID' AND tx_hash IS NOT NULL ORDER BY created_at LIMIT 1");
    if (n && Number(n.n) > 0) metal.push({ what: "The agent buys from its supplier", detail: `${String(n.n)} purchases, each under the Sourcing agent's mandate`, proof: tx(first?.tx_hash) });
  }
  // Only real refusals over the mandate's cap: Purser's own before signing, and Alta's record of one on chain. A
  // purchase the agent's buy policy chose not to make is not a cap refusal; a payment under a revoked mandate is Alta's
  // own refusal, said apart.
  const refused = events(db, "upstream.refused");
  const overCap = refused.filter((r) => /^mandate_cap_exceeded|over the mandate's (per-payment )?cap/.test(String(r.p.reason ?? "")));
  const byPurser = overCap.filter((r) => r.p.refused_by !== "metal");
  const byMetal = overCap.filter((r) => r.p.refused_by === "metal");
  const onChain = events(db, "upstream.refused_on_chain");
  if (byPurser.length || byMetal.length || onChain.length) {
    const parts = [`${byPurser.length} refused by Purser before signing`, `${onChain.length} recorded by Alta on chain`];
    if (byMetal.length) parts.push(`${byMetal.length} refused by Alta's facilitator`);
    metal.push({ what: "Refused over the mandate's cap", detail: `${parts.join(", ")} (mandate_cap_exceeded): nothing moved`, proof: tx(onChain[0]?.p.tx) });
  }
  const revoked = refused.filter((r) => r.p.refused_by === "metal" && /mandate_revoked/.test(String(r.p.reason ?? "")));
  if (revoked.length) metal.push({ what: "Refused under a revoked mandate", detail: `${revoked.length} payment${revoked.length > 1 ? "s" : ""} refused by Alta's facilitator: the old mandate was revoked by its replacement (a 402, nothing moved)`, proof: null });
  const replaced = events(db, "mandate.replaced");
  if (replaced.length) metal.push({ what: "Mandate replaced after Face ID", detail: `${replaced.length} replacement${replaced.length > 1 ? "s" : ""} approved by the CFO's passkey; the old mandate is revoked on chain`, proof: tx(replaced[0]!.p.tx) });
  if (has(db, "refunds")) {
    const n = one(db, "SELECT COUNT(*) AS n, SUM(amount_cents) AS c FROM refunds WHERE outcome = 'PAID'");
    const first = one(db, "SELECT tx_hash FROM refunds WHERE outcome = 'PAID' AND tx_hash IS NOT NULL ORDER BY sale_id LIMIT 1");
    if (n && Number(n.n) > 0) metal.push({ what: "Refunds as mandate pulls", detail: `${String(n.n)} refund${Number(n.n) > 1 ? "s" : ""}, ${fromCents(Number(n.c))} test USD, back to the paying account only, each under its own payment id`, proof: tx(first?.tx_hash) });
  }
  const sweep = events(db, "credit.locked")[0];
  if (sweep) metal.push({ what: "Sweep, after finality", detail: `earnings moved once their block (${String(sweep.p.block)}) was finalized (${String(sweep.p.finalized_block)}); booked at Airwallex exactly once`, proof: tx(sweep.p.tx) });
  if (has(db, "clearing_ops")) {
    const c = one(db, "SELECT COUNT(*) AS n FROM sales WHERE scheme = 'bajillion' AND status = 'DELIVERED'");
    if (c && Number(c.n) > 0) metal.push({ what: "Pay-per-call clearing", detail: `${String(c.n)} sales paid by signed receipts from one deposit, no transaction each`, proof: null });
  }
  if (has(db, "quarantines")) {
    const q = one(db, "SELECT COUNT(*) AS n FROM quarantines");
    if (q && Number(q.n) > 0) metal.push({ what: "Receive policy: money from strangers held", detail: `${String(q.n)} payment${Number(q.n) > 1 ? "s" : ""} from unknown senders held by Alta until the CFO returns or accepts them with Face ID`, proof: null });
  }
  const decided = events(db, "dispute.decided");
  if (decided.length) {
    const opened = events(db, "dispute.opened")[0];
    // The opened case lists its sales as "5,6,7": count them, never the characters.
    const sales = opened && typeof opened.p.sales === "string" ? opened.p.sales.split(",").filter(Boolean).length : 0;
    const orders = sales ? String(sales) : "";
    metal.push({ what: "Dispute desk, decided from the chain", detail: `${decided.length} case${decided.length > 1 ? "s" : ""}${orders ? ` (${orders} orders)` : ""}: each payment checked against the customer's mandate and its signed order; refund ${String(decided[0]!.p.refund)} test USD`, proof: null });
  }
  return { airwallex, metal };
}
