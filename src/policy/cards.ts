// The agents' company cards (K2). The CFO policy holds each card's limits (card.<agent>.per_tx / .monthly); this
// code makes the card at Airwallex match them, so Airwallex itself declines anything over the limit, whatever the
// agent does. A limit goes UP only on a verified passkey signature over the exact new limit (src/policy/cardRaise.ts,
// 19 November); lowering is free. Every authorisation Airwallex makes on a card is recorded once, from whichever source sees it first.

import { currentOrigin, parseOrigin, type Origin } from "../provenance/origin.js";
import { AGENTS, CARDS, type Agent } from "../config/policy.js";
import { agentCardControls } from "./cardRules.js";
import { audit, type Actor } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { fromCents } from "../lib/money.js";
import type { Card, CardLimits, CardTransaction, IssuingRail, IssuingSim, CardControls } from "../airwallex/issuing.js";
import { cardLimits, halt, halted, paused, policyValue, ruleFor } from "./rules.js";
import { stopped, velocityObserve } from "./velocity.js";
import { principalActive } from "./principals.js";
import { autonomyOn } from "../config/agents.js";
import { AGENT_NAMES, publish, type AgentName } from "../autonomy/bus.js";
import { allowedCardControls, allowedCardHours, allowedCardLimits, recordRaiseRefusals } from "./cardRaise.js";
import { cardHoursRefusal, effectiveCardHours, refuseOutsideCardHours, storedCardHours } from "./cardHoursGate.js";
import { cardHoursWords, listOf } from "./cardHours.js";
import { policyVersion } from "./versions.js";
import { cardMetadata } from "../airwallex/cardBody.js";
import { askCardMoney, heldSql, readCardMoney } from "./cardMoney.js";

export interface CardRow {
  /** An own agent (sourcing, support, treasury) or an outside one (ext:<name>, P1). */
  agent: string;
  cardholder_id: string;
  card_id: string;
  last4: string;
  nickname: string;
  currency: string;
  per_tx_cents: number;
  monthly_cents: number;
  status: string;
  synced_at: string;
  /** What the card may pay at all, as Airwallex has it (comma-separated; empty for any) and its end date. */
  allowed_mccs: string;
  allowed_currencies: string;
  active_to: string | null;
  /** The hours Purser enforces on the card ("" or null for any time): Purser's control, not Airwallex's. */
  hours: string | null;
}

export function cardRows(db: DB): CardRow[] {
  return db.prepare("SELECT * FROM cards ORDER BY agent").all() as CardRow[];
}

export function cardOf(db: DB, agent: string): CardRow | undefined {
  return db.prepare("SELECT * FROM cards WHERE agent = ?").get(agent) as CardRow | undefined;
}

const words = (l: { perTxCents: number; monthlyCents: number } | null) => (l ? `${fromCents(l.perTxCents)} / ${fromCents(l.monthlyCents)}` : "none");
const same = (a: CardLimits | null, b: CardLimits) => !!a && a.currency === b.currency && a.perTxCents === b.perTxCents && a.monthlyCents === b.monthlyCents;

export function storeCard(db: DB, agent: string, card: Card, now: Date): void {
  if (!card.limits) throw new Error(`the ${agent} agent's card has no EUR limits at Airwallex`);
  const c = card.controls ?? { mccs: [], currencies: [], activeTo: null };
  db.prepare(
    `INSERT INTO cards (agent, cardholder_id, card_id, last4, nickname, currency, per_tx_cents, monthly_cents, status, synced_at, created_at, allowed_mccs, allowed_currencies, active_to)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(agent) DO UPDATE SET last4 = excluded.last4, per_tx_cents = excluded.per_tx_cents,
       monthly_cents = excluded.monthly_cents, status = excluded.status, synced_at = excluded.synced_at,
       allowed_mccs = excluded.allowed_mccs, allowed_currencies = excluded.allowed_currencies, active_to = excluded.active_to`,
  ).run(agent, card.cardholderId, card.cardId, card.last4, card.nickname, card.limits.currency, card.limits.perTxCents, card.limits.monthlyCents, card.status, now.toISOString(), now.toISOString(),
    c.mccs.join(","), c.currencies.join(","), c.activeTo);
}

/**
 * What a card may pay at all, besides its limits: our agents' cards the merchant categories and currencies of the CFO
 * policy (card.<agent>.mccs / .currencies; at first the categories of their own plans, in euros), an outside agent's
 * card only OUTSIDE_AGENT_MCCS in euros; for CARD_ACTIVE_DAYS from issue. Airwallex declines the rest
 * (MERCHANT_CATEGORY_NOT_ALLOWED, CURRENCY_NOT_ALLOWED). What the policy adds reaches the card only once the CFO signed
 * it (syncOne, src/policy/cardRaise.ts allowedCardControls).
 */
export function cardControls(agent: string, now: Date, db?: DB): CardControls {
  if (agent.startsWith("task:")) {
    // A task card (Ask Purser): only its task's merchant categories, in euros, once, until the task's end.
    const t = db?.prepare("SELECT mccs, valid_until FROM task_cards WHERE task_id = ?").get(agent) as { mccs: string; valid_until: string } | undefined;
    if (!t) throw new Error(`no task card ${agent}`);
    return { mccs: t.mccs.split(",").sort(), currencies: ["EUR"], activeTo: t.valid_until, singleUse: true };
  }
  const code = agentCardControls(agent, now);
  if (!db || !ruleFor(db, `card.${agent}.mccs`)) return code;
  const list = (key: string, fallback: string[]) => {
    const items = listOf(policyValue(db, key));
    return items.length ? [...new Set(items)].sort() : fallback;
  };
  return { ...code, mccs: list(`card.${agent}.mccs`, code.mccs), currencies: list(`card.${agent}.currencies`, code.currencies) };
}

const controlWords = (c: Pick<CardControls, "mccs" | "currencies"> | null | undefined) =>
  !c || (!c.mccs.length && !c.currencies.length) ? "any merchant, any currency" : `${c.mccs.length ? `MCC ${c.mccs.join(", ")}` : "any merchant"}, ${c.currencies.length ? c.currencies.join(", ") : "any currency"}`;
const sameControls = (a: Pick<CardControls, "mccs" | "currencies"> | null | undefined, b: Pick<CardControls, "mccs" | "currencies">) =>
  !!a && a.mccs.join(",") === b.mccs.join(",") && a.currencies.join(",") === b.currencies.join(",");

const taskUsed = (db: DB, agent: string) => agent.startsWith("task:") && !!db.prepare("SELECT 1 FROM task_cards WHERE task_id = ? AND status = 'USED'").get(agent);
/**
 * Whether the policy lets this card pay at all: not under the emergency stop, its agent's velocity stop or pause, not a
 * used task card, and its agent's identity (B5) is neither revoked nor expired; the other agents' cards stay as they are.
 */
export const policyAllowsCard = (db: DB, agent: string, now = new Date()): boolean => !(halted(db, now) || stopped(db, agent) || paused(db, agent) || taskUsed(db, agent) || !principalActive(db, agent));

/** The card's words for a halt (src/policy/rules.ts halt): `stop` for the CFO's emergency stop, the alarm pause's own, or null. */
const haltCardWords = (db: DB, now: Date, stop: string): string | null => {
  const h = halt(db, now);
  return !h ? null : h.by === "freeze" ? stop : h.by === "person" ? "stopped by a person (every payment, until it is started again with an approval passkey)" : "alarm pause (a critical alarm paused every payment, at most an hour)";
};

/**
 * Freeze by default (19 Nov, red team hidden-payment). An agent's card is INACTIVE at Airwallex except inside a window
 * Purser opens for one purchase it approved under the policy (src/agents/cardBuyer.ts, the outside agents' payWithCard,
 * a renewal it expects): thawed for that charge, frozen again as soon as Airwallex answers, when the window runs out
 * (the runner's card sync, every few seconds), or at the first authorisation it did not expect, whichever comes first.
 * A charge that reaches the card outside a window is declined by Airwallex itself (CARD_INACTIVE) before money moves.
 * A task card (Ask Purser) is issued for one approved purchase, single-use, and keeps the status the policy allows.
 */
export const CARD_WINDOW_MS = 2 * 60_000;
/** How far apart Airwallex's clock and ours may be when an authorisation is matched to a window. */
export const WINDOW_SKEW_MS = 60_000;
export interface CardWindow { agent: string; amount: string; merchant: string; until: string; why: string }

/** The window open on this card at `now`, if any: the newest window event for it is an opening that has not run out. */
export function openWindow(db: DB, agent: string, now = new Date()): CardWindow | undefined {
  const r = db.prepare("SELECT event, payload_json FROM audit_log WHERE subject = ? AND event IN ('card.window_opened', 'card.window_closed') ORDER BY seq DESC LIMIT 1").get(agent) as { event: string; payload_json: string } | undefined;
  if (r?.event !== "card.window_opened") return undefined;
  const w = JSON.parse(r.payload_json) as CardWindow;
  return Date.parse(w.until) > now.getTime() ? w : undefined;
}

/** Whether Purser opened a purchase window on this card in the last few minutes (a status webhook for its thaw is late news). */
export function recentWindow(db: DB, agent: string, now = new Date()): boolean {
  return !!db.prepare("SELECT 1 FROM audit_log WHERE subject = ? AND event = 'card.window_opened' AND ts >= ? LIMIT 1").get(agent, new Date(now.getTime() - CARD_WINDOW_MS - WINDOW_SKEW_MS).toISOString());
}

/**
 * Whether the card's hours (card.<agent>.hours) shut it at `now`. The hours are Purser's control, not Airwallex's
 * (src/policy/cardHours.ts): Airwallex has no recurring time window, so Purser keeps the card frozen at Airwallex
 * outside them. At the hours' end a card thawed for a purchase is frozen (the runner's sync, every few seconds); at
 * their start nothing is thawed: the card stays frozen by default until Purser opens a window for a purchase.
 */
export const outsideCardHours = (db: DB, agent: string, now = new Date()): boolean => !agent.startsWith("task:") && cardHoursRefusal(db, agent, now) !== null;

/** The status the policy wants a card in: an agent's card frozen except inside an open window within its hours; a task card as the policy allows. */
export const wantCardStatus = (db: DB, agent: string, now = new Date()): "ACTIVE" | "INACTIVE" =>
  !policyAllowsCard(db, agent, now) ? "INACTIVE" : agent.startsWith("task:") ? "ACTIVE" : openWindow(db, agent, now) && !outsideCardHours(db, agent, now) ? "ACTIVE" : "INACTIVE";

/** What thaws and refreezes a card: Airwallex's status switch (the REST client and the test double both have it). */
type StatusSwitch = Pick<IssuingRail, "setCardStatus">;

/**
 * Opens a window for one purchase Purser approved: records it in the audit log (so the runner's sync, in another
 * process, leaves the card thawed until it closes or runs out) and thaws the card at Airwallex. Nothing is opened while
 * the policy has the card frozen: the charge then meets a frozen card and Airwallex declines it.
 */
export async function openCardWindow(db: DB, rail: StatusSwitch, agent: string, a: { amountCents: number; merchant: string; why: string }, now: Date): Promise<CardWindow | null> {
  const card = cardOf(db, agent);
  if (!card) throw new Error(`the ${agent} agent has no card`);
  // Outside the card's hours no window opens either (Purser's control: Airwallex has no recurring time window).
  if (agent.startsWith("task:") || card.status === "CLOSED" || !policyAllowsCard(db, agent, now) || outsideCardHours(db, agent, now)) return null;
  const w: CardWindow = { agent, amount: fromCents(a.amountCents), merchant: a.merchant, until: new Date(now.getTime() + CARD_WINDOW_MS).toISOString(), why: a.why };
  // The policy version the purchase is allowed under: the charge it answers is recorded with it (ingestCardTransaction).
  const version = policyVersion(db, now).version;
  audit(db, "awx-executor", "card.window_opened", agent, { ...w, last4: card.last4, currency: "EUR", policy_version: version }, now);
  // The ledger says "thawed" before the thaw is sent (card drill, 20 Nov): if this process dies after Airwallex thawed
  // the card, or the answer is lost, a stale INACTIVE here would make the runner's cheap sync skip the card for good
  // once the window ran out. ACTIVE makes it read the card at Airwallex and freeze it again.
  db.prepare("UPDATE cards SET status = 'ACTIVE', synced_at = ? WHERE agent = ?").run(now.toISOString(), agent);
  let after: Card;
  try {
    // The thaw also writes the card's metadata at Airwallex: the agent, the task it is thawed for, the policy version.
    after = await rail.setCardStatus(card.card_id, "ACTIVE", cardMetadata({ agentId: agent, taskId: a.why, policyVersion: version }));
  } catch (e) {
    // The row stays ACTIVE: the thaw may have reached Airwallex, so the next sync reads the card and freezes it.
    audit(db, "awx-executor", "card.window_closed", agent, { agent, last4: card.last4, why: `not thawed at Airwallex: ${(e as Error).message.slice(0, 120)}` }, now);
    throw new Error(`the ${agent} agent's card was not thawed for the purchase at Airwallex: ${(e as Error).message}`, { cause: e });
  }
  db.prepare("UPDATE cards SET status = ?, synced_at = ? WHERE agent = ?").run(after.status, now.toISOString(), agent);
  return w;
}

/**
 * Closes the card's window and freezes it again at Airwallex. A refreeze Airwallex refuses is recorded, not thrown: the
 * charge it follows must still reach the ledger, and the runner's next sync freezes the card (the policy wants it so).
 */
export async function closeCardWindow(db: DB, rail: StatusSwitch, agent: string, why: string, now: Date): Promise<void> {
  const card = cardOf(db, agent);
  if (!card) return;
  audit(db, "awx-executor", "card.window_closed", agent, { agent, last4: card.last4, why }, now);
  if (wantCardStatus(db, agent, now) !== "INACTIVE" || card.status === "CLOSED") return;
  try {
    const after = await rail.setCardStatus(card.card_id, "INACTIVE");
    db.prepare("UPDATE cards SET status = ?, synced_at = ? WHERE agent = ?").run(after.status, now.toISOString(), agent);
  } catch (e) {
    audit(db, "awx-executor", "card.refreeze_failed", agent, { agent, last4: card.last4, error: (e as Error).message.slice(0, 200), next: "the runner's card sync freezes it" }, now);
  }
}

/**
 * One approved purchase on an agent's card: the window opens, the merchant charges (in the sandbox, Airwallex's
 * simulation endpoint), and the window closes the moment Airwallex answers, approved or declined. Airwallex still
 * decides on the card's own limits, merchant categories and currencies.
 */
export async function chargeInWindow(db: DB, sim: IssuingSim, agent: string, a: { cardId: string; amountCents: number; currency: "EUR"; merchant: string; mcc: string }, now: Date, why = "a purchase Purser approved under the policy"): Promise<CardTransaction> {
  // Outside the card's hours Purser starts no purchase: refused here, before anything reaches Airwallex.
  refuseOutsideCardHours(db, agent, { amountCents: a.amountCents, merchant: a.merchant, why }, now);
  const w = await openCardWindow(db, sim, agent, { amountCents: a.amountCents, merchant: a.merchant, why }, now);
  if (!w) return sim.simulateCardCharge(a);
  try {
    return await sim.simulateCardCharge(a);
  } finally {
    await closeCardWindow(db, sim, agent, "Airwallex answered the purchase", now);
  }
}

/**
 * Whether an authorisation Purser did not start itself fits a window it opened: the same card, the same amount, at a
 * moment the window was open, and a window not used already. A window is opened for one purchase, so it expects one
 * authorisation: a second one of the same amount in it is unexpected too (card drill, 20 Nov: a second EUR 1.00 inside
 * the window of a EUR 1.00 purchase was approved by Airwallex and taken for the purchase). One that does not fit is
 * unexpected: the window closes, and the card is frozen again.
 */
export function expectedByWindow(db: DB, agent: string, transactionId: string, amountCents: number, at: Date): boolean {
  const rows = db.prepare("SELECT ts, payload_json FROM audit_log WHERE subject = ? AND event = 'card.window_opened' AND ts <= ? ORDER BY seq DESC LIMIT 20")
    .all(agent, new Date(at.getTime() + WINDOW_SKEW_MS).toISOString()) as { ts: string; payload_json: string }[];
  const fits = rows.filter((r) => {
    const w = JSON.parse(r.payload_json) as CardWindow;
    return w.amount === fromCents(amountCents) && Date.parse(w.until) + WINDOW_SKEW_MS >= at.getTime();
  });
  if (!fits.length) return false;
  // The other approved authorisations of this amount on this card since the first of these windows opened: each used one.
  const from = new Date(Math.min(...fits.map((r) => Date.parse(r.ts))) - WINDOW_SKEW_MS).toISOString();
  // One the merchant let go or that came back used its window too: the same purchase is not made again by itself.
  const used = (db.prepare("SELECT COUNT(*) AS n FROM card_transactions WHERE agent = ? AND amount_cents = ? AND (approved = 1 OR status IN ('REVERSED', 'EXPIRED')) AND transaction_id <> ? AND occurred_at >= ? AND occurred_at <= ?")
    .get(agent, amountCents, transactionId, from, new Date(at.getTime() + WINDOW_SKEW_MS).toISOString()) as { n: number }).n;
  return used < fits.length;
}

/**
 * The purchase window an authorisation of this amount on this card answers (the newest one open at `at`, as
 * expectedByWindow matches them), with the purpose it was opened for and the policy version it was opened under.
 */
function windowFor(db: DB, agent: string, amountCents: number, at: Date): (CardWindow & { policy_version?: number }) | undefined {
  const rows = db.prepare("SELECT payload_json FROM audit_log WHERE subject = ? AND event = 'card.window_opened' AND ts <= ? ORDER BY seq DESC LIMIT 20")
    .all(agent, new Date(at.getTime() + WINDOW_SKEW_MS).toISOString()) as { payload_json: string }[];
  return rows.map((r) => JSON.parse(r.payload_json) as CardWindow & { policy_version?: number })
    .find((w) => w.amount === fromCents(amountCents) && Date.parse(w.until) + WINDOW_SKEW_MS >= at.getTime());
}

/**
 * A purchase window on a card the policy now blocks (the emergency stop, a velocity stop, a pause, a revoked identity)
 * is closed for good, not only overruled: the purchase it was opened for is cancelled by the stop. Before 20 Nov (stop
 * drill), lifting the emergency stop within a window's two minutes thawed every card that was mid-purchase when the
 * stop was pulled. Returns true if a window was closed.
 */
export function closeBlockedWindow(db: DB, agent: string, now: Date): boolean {
  if (agent.startsWith("task:") || !openWindow(db, agent, now)) return false;
  const allowed = policyAllowsCard(db, agent, now);
  // The card's hours ended while a purchase window was open: closed too (Purser's hours; Airwallex has no time window).
  if (allowed && !outsideCardHours(db, agent, now)) return false;
  const card = cardOf(db, agent);
  const why = !allowed ? (haltCardWords(db, now, "the emergency stop cancelled the purchase") ?? "a stop on this agent cancelled the purchase")
    : `the card's hours ended (${cardHoursWords(effectiveCardHours(db, agent))}, enforced by Purser)`;
  audit(db, "awx-executor", "card.window_closed", agent, { agent, last4: card?.last4 ?? "", why }, now);
  return true;
}

/** Makes one card match the policy (status, then limits). Returns true if Airwallex had something else. */
export async function syncOne(db: DB, rail: IssuingRail, agent: string, card: Card, now: Date): Promise<boolean> {
  closeBlockedWindow(db, agent, now);
  // A closed card (a used single-use card) is final at Airwallex: no status or limit can change it.
  if (card.status === "CLOSED") {
    storeCard(db, agent, card, now);
    return false;
  }
  let changed = false;
  const status = wantCardStatus(db, agent, now);
  if (card.status !== status) {
    let after: Card;
    try {
      after = await rail.setCardStatus(card.cardId, status);
    } catch (e) {
      throw new Error(`the ${agent} agent's card was not ${status === "INACTIVE" ? "frozen" : "thawed"} at Airwallex: ${(e as Error).message}`, { cause: e });
    }
    if (after.status !== status) throw new Error(`the ${agent} agent's card is ${after.status} at Airwallex, not ${status}`);
    const why = haltCardWords(db, now, "emergency stop") ?? (!policyAllowsCard(db, agent, now) ? "velocity limit"
      : outsideCardHours(db, agent, now) ? `outside its hours (${cardHoursWords(effectiveCardHours(db, agent))}, enforced by Purser)` : "frozen by default between approved purchases");
    audit(db, "awx-executor", status === "INACTIVE" ? "card.frozen" : "card.thawed", agent, { agent, last4: after.last4, ...(status === "INACTIVE" ? { why } : {}) }, now);
    card = after;
    changed = true;
  }
  // What the card may pay at all: a card whose merchant categories or currencies differ is brought back to the policy.
  // A merchant category or currency the policy adds reaches the card only as the CFO signed it; removing one is free.
  const gated = await allowedControlsOf(db, agent, card.controls, now);
  recordRaiseRefusals(db, agent, gated.refused, now, "card.loosening_refused");
  const wantControls = gated.controls;
  if (!sameControls(card.controls, wantControls)) {
    let after: Card;
    try {
      after = await rail.setCardControls(card.cardId, wantControls);
    } catch (e) {
      throw new Error(`the ${agent} agent's card controls were not updated at Airwallex: ${(e as Error).message}`, { cause: e });
    }
    if (!sameControls(after.controls, wantControls)) throw new Error(`the ${agent} agent's card allows ${controlWords(after.controls)} at Airwallex, not ${controlWords(wantControls)}`);
    audit(db, "awx-executor", "card.controls_synced", agent, { agent, last4: after.last4, from: controlWords(card.controls), to: controlWords(wantControls) }, now);
    card = after;
    changed = true;
  }
  // A raise only as signed: any limit the policy would raise without a verified signature stays as the card has it.
  const allowed = await allowedCardLimits(db, agent, card.limits, cardLimits(db, agent));
  recordRaiseRefusals(db, agent, allowed.refused, now);
  const want = allowed.limits;
  if (same(card.limits, want)) {
    storeCard(db, agent, card, now);
    await syncCardHours(db, agent, now);
    return changed;
  }
  let after: Card;
  try {
    after = await rail.setCardLimits(card.cardId, want);
  } catch (e) {
    throw new Error(`the ${agent} agent's card was not updated at Airwallex: ${(e as Error).message}`, { cause: e });
  }
  // Trust what Airwallex says the card now has, not what we asked for.
  if (!same(after.limits, want)) throw new Error(`the ${agent} agent's card has ${words(after.limits)} at Airwallex, not ${words(want)}`);
  storeCard(db, agent, after, now);
  audit(db, "awx-executor", "card.limits_synced", agent, { agent, last4: after.last4, from: words(card.limits), to: words(want), currency: want.currency }, now);
  await syncCardHours(db, agent, now);
  return true;
}

/**
 * The merchant categories and currencies the card may have now: the policy's (cardControls), with anything it adds to
 * what the card has at Airwallex kept out unless the CFO signed it (src/policy/cardRaise.ts allowedCardControls). Only
 * our own agents' cards have these in the policy; a task card's and an outside agent's come from the code.
 */
async function allowedControlsOf(db: DB, agent: string, has: Pick<CardControls, "mccs" | "currencies"> | null | undefined, now: Date) {
  const want = cardControls(agent, now, db);
  if (agent.startsWith("task:") || !ruleFor(db, `card.${agent}.mccs`)) return { controls: want, refused: [] };
  return allowedCardControls(db, agent, has, want, agentCardControls(agent, now));
}

/**
 * Makes the hours Purser enforces on the card (cards.hours) match the policy: narrower at once, wider only as the CFO
 * signed it (src/policy/cardRaise.ts allowedCardHours). Purser's own control: nothing is sent to Airwallex here (the
 * status sync freezes the card outside the hours). Returns true if the card's hours changed.
 */
export async function syncCardHours(db: DB, agent: string, now: Date): Promise<boolean> {
  if (agent.startsWith("task:") || !ruleFor(db, `card.${agent}.hours`)) return false;
  const has = storedCardHours(db, agent);
  const want = policyValue(db, `card.${agent}.hours`);
  if (want === has) return false;
  const allowed = await allowedCardHours(db, agent, has, want);
  recordRaiseRefusals(db, agent, allowed.refused, now, "card.loosening_refused");
  if (allowed.hours === has) return false;
  db.prepare("UPDATE cards SET hours = ? WHERE agent = ?").run(allowed.hours, agent);
  audit(db, "awx-executor", "card.hours_synced", agent, { agent, from: cardHoursWords(has), to: cardHoursWords(allowed.hours), enforced_by: "Purser (Airwallex has no recurring time window)" }, now);
  return true;
}

/**
 * The card's name at Airwallex. A world with a business account gets its own cards (the name ends in that account's
 * last six characters), so a fresh demo world never inherits another world's spend against the monthly limit.
 */
export function cardNickname(db: DB, agent: Agent): string {
  const business = db.prepare("SELECT address FROM metal_accounts WHERE role = 'business'").get() as { address: string } | undefined;
  return business ? `${CARDS[agent].nickname} (${business.address.slice(-6).toLowerCase()})` : CARDS[agent].nickname;
}

/** Issues each agent's card, or adopts the one already there, and syncs its limits. Safe to run again. */
export async function setupCards(db: DB, rail: IssuingRail, now = new Date(), o: { agents?: readonly Agent[]; nicknameSuffix?: string } = {}): Promise<CardRow[]> {
  for (const agent of o.agents ?? AGENTS) {
    const known = cardOf(db, agent);
    if (known) {
      await syncOne(db, rail, agent, await rail.getCard(known.card_id), now);
      continue;
    }
    const c = CARDS[agent];
    const holder = (await rail.findCardholderByEmail(c.email)) ?? (await rail.createCardholder({ email: c.email, firstName: c.firstName, lastName: "Agent" }));
    // D25 review B1: a world without a business account of its own (the live TAP run) names its cards itself, so it
    // never adopts another world's card with the plain name.
    const nickname = o.nicknameSuffix ? `${c.nickname} (${o.nicknameSuffix})` : cardNickname(db, agent);
    const found = await rail.findCard(holder.id, nickname);
    // A new card starts at no more than the signed limits: above the limit in the code only on a verified signature.
    const issue = await allowedCardLimits(db, agent, { currency: "EUR", perTxCents: c.perTxCents, monthlyCents: c.monthlyCents }, cardLimits(db, agent));
    recordRaiseRefusals(db, agent, issue.refused, now);
    const card = found ?? (await rail.createCard({
      cardholderId: holder.id, nickname, createdBy: "Northwind CFO policy", limits: issue.limits, controls: cardControls(agent, now),
      // The card names its agent and the CFO policy version it was issued under (Airwallex card metadata).
      metadata: cardMetadata({ agentId: agent, policyVersion: policyVersion(db, now).version }),
    }));
    // An adopted card is recorded with the limits it has; syncOne then logs any change it makes to them.
    storeCard(db, agent, card, now);
    audit(db, "awx-executor", found ? "card.adopted" : "card.issued", agent, { agent, last4: card.last4, nickname, limits: words(card.limits), currency: "EUR" }, now);
    await syncOne(db, rail, agent, card, now);
  }
  return cardRows(db);
}

/** Reads every card back from Airwallex and fixes any that differs from the policy. Returns the agents changed. */
export async function syncCards(db: DB, rail: IssuingRail, now = new Date()): Promise<string[]> {
  const changed: string[] = [];
  for (const row of cardRows(db)) if (await syncOne(db, rail, row.agent, await rail.getCard(row.card_id), now)) changed.push(row.agent);
  return changed;
}

/**
 * Once, when the runner starts (card drill, 20 Nov): a purchase window left open by a process that died between the
 * thaw and the refreeze is closed, and every card is read back from Airwallex (not from the ledger) and made to match
 * the policy, so a card thawed before a crash is frozen at the restart, not only once its window would have run out.
 * A purchase another process still has under way then meets a frozen card and is declined: the safe side.
 */
export async function recoverCardWindows(db: DB, rail: IssuingRail, now = new Date()): Promise<{ closed: string[]; changed: string[] }> {
  const closed: string[] = [];
  for (const row of cardRows(db)) {
    if (row.agent.startsWith("task:") || row.status === "CLOSED" || !openWindow(db, row.agent, now)) continue;
    audit(db, "awx-executor", "card.window_closed", row.agent, { agent: row.agent, last4: row.last4, why: "the runner restarted: the purchase that opened this window is no longer running" }, now);
    closed.push(row.agent);
  }
  return { closed, changed: await syncCards(db, rail, now) };
}

/**
 * The cheap check the runner makes every few seconds: only a card whose stored limits differ from what it may have
 * (the policy's, a raise only as signed) is touched. A refused raise is recorded here without calling Airwallex.
 */
export async function syncCardsIfChanged(db: DB, rail: IssuingRail, now = new Date()): Promise<string[]> {
  const changed: string[] = [];
  for (const row of cardRows(db)) {
    if (row.status === "CLOSED") continue;
    closeBlockedWindow(db, row.agent, now);
    // The card's hours are Purser's own: brought to the policy here, with no call to Airwallex.
    await syncCardHours(db, row.agent, now);
    const allowed = await allowedCardLimits(db, row.agent, { currency: "EUR", perTxCents: row.per_tx_cents, monthlyCents: row.monthly_cents }, cardLimits(db, row.agent));
    const want = allowed.limits;
    if (row.per_tx_cents === want.perTxCents && row.monthly_cents === want.monthlyCents && row.status === wantCardStatus(db, row.agent, now)) {
      recordRaiseRefusals(db, row.agent, allowed.refused, now);
      continue;
    }
    await syncOne(db, rail, row.agent, await rail.getCard(row.card_id), now);
    changed.push(row.agent);
  }
  return changed;
}

/** After an approved policy change: pushes any card limit it touched to Airwallex. */
export async function syncCardsAfterPolicy(db: DB, proposalId: string, rail: IssuingRail | null, now = new Date()): Promise<string[]> {
  const p = db.prepare("SELECT terms_json FROM proposals WHERE proposal_id = ? AND kind = 'policy_change'").get(proposalId) as { terms_json: string } | undefined;
  const keys = p ? (JSON.parse(p.terms_json) as { changes: { key: string }[] }).changes.map((c) => c.key) : [];
  if (!keys.some((k) => k.startsWith("card.") || k.startsWith("stop.") || k.startsWith("pause.") || k === "freeze")) return [];
  if (!rail) throw new Error("the policy changed, but the Airwallex sandbox keys are not set, so the card is not updated yet");
  // A card's merchant categories or currencies are read back from Airwallex (the cheap check compares limits only).
  return keys.some((k) => /^card\.[^.]+\.(mccs|currencies)$/.test(k)) ? syncCards(db, rail, now) : syncCardsIfChanged(db, rail, now);
}

/**
 * How often the runner polls every card's transactions (src/cli/relay.ts): every 5 s, unless the world sets
 * KIT11_CARD_POLL_MS (at least 1000) or turns the poll off ("off": awx-1, where the webhooks bring every transaction and
 * each poll is a counted Airwallex call; the run polls once at its close instead). Limits still sync either way.
 */
export function cardPollMs(env: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env): number | null {
  const v = env.KIT11_CARD_POLL_MS;
  if (v === undefined || v === "") return 5000;
  if (v === "off") return null;
  if (!/^\d+$/.test(v)) throw new Error(`KIT11_CARD_POLL_MS is a number of milliseconds or "off", not ${JSON.stringify(v.slice(0, 20))}`);
  if (Number(v) < 1000) throw new Error("KIT11_CARD_POLL_MS is at least 1000 (half the sandbox's rate limit is the client's own pace)");
  return Number(v);
}

export type CardTxSource = "simulation" | "poll" | "webhook";

/** D24: the purchase this charge answers, if any: the newest purchase started on this card for this amount within the
 *  last 15 minutes before the charge that no charge has answered yet. Its origin is the charge's (null when the
 *  purchase recorded none: a missing origin is not hidden behind the merchant). A merchant's own charge finds none. */
const ANSWER_WINDOW_MS = 15 * 60_000;
function purchaseAnswered(db: DB, agent: string, last4: string, amount: string, at: Date): { origin: Origin | null } | undefined {
  // Purchases and charges on this card for this amount pair up in order: the charge answers the oldest purchase in
  // the window that the charges since have not answered yet.
  const purchases = db.prepare(`SELECT seq, payload_json FROM audit_log WHERE event = 'card.purchase_started' AND json_extract(payload_json, '$.agent') = ?
    AND json_extract(payload_json, '$.last4') = ? AND json_extract(payload_json, '$.amount') = ? AND ts >= ? AND ts <= ? ORDER BY seq`)
    .all(agent, last4, amount, new Date(at.getTime() - ANSWER_WINDOW_MS).toISOString(), new Date(at.getTime() + 60_000).toISOString()) as { seq: number; payload_json: string }[];
  if (!purchases.length) return undefined;
  const charges = (db.prepare(`SELECT COUNT(*) AS n FROM audit_log WHERE seq > ? AND event IN ('card.charge_approved', 'card.charge_declined')
    AND json_extract(payload_json, '$.last4') = ? AND json_extract(payload_json, '$.amount') = ?`).get(purchases[0]!.seq, last4, amount) as { n: number }).n;
  const p = purchases[charges];
  return p ? { origin: parseOrigin(JSON.stringify((JSON.parse(p.payload_json) as { origin?: unknown }).origin ?? null)) } : undefined;
}

/** A refund, a chargeback or a release: news about money that comes back or was never taken, not a charge. */
export const movesBack = (t: CardTransaction): boolean => /REFUND|REVERSAL|CREDIT/i.test(t.type) || /CREDIT/.test(t.category ?? "") || t.subtype === "CLEARING_REVERSAL";
/** One piece of news, however often it is told: its event's id, else what it says and when it happened (two parts of one amount are two). */
const newsKey = (t: CardTransaction): string => t.eventId ?? `${t.transactionId}:${t.type}:${t.status}:${t.amountCents}:${t.occurredAt}`;

/** Records an Airwallex authorisation once. Returns true if it was new. */
export function ingestCardTransaction(db: DB, t: CardTransaction, source: CardTxSource, now = new Date(), purpose?: string): boolean {
  const card = db.prepare("SELECT agent, last4 FROM cards WHERE card_id = ?").get(t.cardId) as { agent: string; last4: string } | undefined;
  if (!card) throw new Error(`transaction ${t.transactionId} is on ${t.cardId}, which is not an agent's card`);
  return db.transaction(() => {
    // Airwallex names an authorisation by two ids: its card transaction id (webhooks, the simulation) and an older
    // transaction id (its list, which may show a fresh one under that id alone). Where both are known, one row is
    // kept under the card transaction id: a row under the older id is re-keyed, or merged if both were recorded.
    if (t.legacyId && t.legacyId !== t.transactionId) {
      const legacy = db.prepare("SELECT amount_cents FROM card_transactions WHERE transaction_id = ?").get(t.legacyId) as { amount_cents: number } | undefined;
      if (legacy) {
        if (db.prepare("SELECT 1 FROM card_transactions WHERE transaction_id = ?").get(t.transactionId)) {
          db.prepare("DELETE FROM card_transactions WHERE transaction_id = ?").run(t.legacyId);
          audit(db, "system", "card.duplicate_merged", t.legacyId, {
            agent: card.agent, amount: fromCents(legacy.amount_cents), currency: t.currency, kept: t.transactionId,
            reason: "the same authorisation, recorded under its older transaction id and under its card transaction id; recorded once from now on",
          }, now);
        } else {
          db.prepare("UPDATE card_transactions SET transaction_id = ? WHERE transaction_id = ?").run(t.transactionId, t.legacyId);
        }
      }
    }
    // A declined one in the list has only the older id, its webhook the card transaction id: the same card, amount,
    // outcome and moment is the same authorisation.
    const old = (db.prepare("SELECT status, approved, money_state FROM card_transactions WHERE transaction_id = ?").get(t.transactionId)
      ?? db.prepare("SELECT status, approved, money_state FROM card_transactions WHERE card_id = ? AND amount_cents = ? AND approved = ? AND occurred_at = ?")
        .get(t.cardId, t.amountCents, t.approved ? 1 : 0, t.occurredAt)) as { status: string; approved: number; money_state: string | null } | undefined;
    // Money coming back, or a charge let go: never a charge of its own (P13-034). Airwallex's events are read for it.
    if (movesBack(t)) {
      askCardMoney(db, t.cardId, newsKey(t), `${t.category ?? t.type} on the ${card.agent} card`, now);
      if (old && old.status !== t.status && !t.approved) db.prepare("UPDATE card_transactions SET status = ? WHERE transaction_id = ? AND approved = 0").run(t.status, t.transactionId);
      return false;
    }
    // The merchant took it, all or part: how much is read from the events, not from this one.
    if (t.approved && (t.type === "CLEARING" || t.subtype === "INCREMENTAL_AUTHORIZATION")) askCardMoney(db, t.cardId, newsKey(t), `${t.subtype ?? t.type} on the ${card.agent} card`, now);
    if (old) {
      // Later news about the same authorisation (it cleared, or was reversed) updates the row.
      // What the events settled stands: a late or repeated word about the authorisation does not undo it.
      if (old.status !== t.status && old.money_state === null) db.prepare("UPDATE card_transactions SET status = ?, approved = ? WHERE transaction_id = ?").run(t.status, t.approved ? 1 : 0, t.transactionId);
      if (old.approved === 1 && !t.approved && old.money_state === null) {
        audit(db, card.agent as Actor, "card.charge_reversed", t.transactionId, { origin: { actor: "external", party: "merchant", name: t.merchant || "a merchant" }, agent: card.agent, last4: card.last4, merchant: t.merchant, amount: fromCents(t.amountCents), currency: t.currency, status: t.status, source }, now);
      }
      return false;
    }
    const at = Number.isFinite(Date.parse(t.occurredAt)) ? new Date(t.occurredAt) : now;
    // Freeze by default: an approval Purser did not start (seen by the webhook or the poll) that fits no window it opened.
    const unexpected = t.approved && source !== "simulation" && !card.agent.startsWith("task:") && !expectedByWindow(db, card.agent, t.transactionId, t.amountCents, at);
    // Governance: every transaction leads back to the agent (the card's), the task (the purpose: the caller's, else the
    // purchase window's) and the policy version that allowed it (the window's, else the one in force now).
    const win = unexpected || card.agent.startsWith("task:") ? undefined : windowFor(db, card.agent, t.amountCents, at);
    const why = purpose ?? win?.why;
    const policyVersionNo = typeof win?.policy_version === "number" ? win.policy_version : policyVersion(db, now).version;
    db.prepare(
      `INSERT INTO card_transactions (transaction_id, card_id, agent, merchant, mcc, amount_cents, currency, status, approved, failure_reason, purpose, source, occurred_at, recorded_at, policy_version, lifecycle_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(t.transactionId, t.cardId, card.agent, t.merchant, t.mcc, t.amountCents, t.currency, t.status, t.approved ? 1 : 0, t.failureReason, why ?? null, source, t.occurredAt, now.toISOString(), policyVersionNo, t.lifecycleId ?? null);
    // Logged under the agent whose card it is; the decision itself is Airwallex's. D24: who started the charge is the
    // purchase's own origin (the agent's run, the CFO's task card), or the merchant charging the card by itself.
    const own = source === "simulation" ? currentOrigin() : null;
    const answers = own ? { origin: own } : purchaseAnswered(db, card.agent, card.last4, fromCents(t.amountCents), Number.isFinite(Date.parse(t.occurredAt)) ? new Date(t.occurredAt) : now);
    const chargeOrigin: Origin | null = answers ? answers.origin : { actor: "external", party: "merchant", name: t.merchant || "a merchant" };
    audit(db, card.agent as Actor, t.approved ? "card.charge_approved" : "card.charge_declined", t.transactionId, {
      origin: chargeOrigin as never,
      agent: card.agent, last4: card.last4, merchant: t.merchant, amount: fromCents(t.amountCents), currency: t.currency,
      ...(t.approved ? {} : { reason: t.failureReason ?? t.status }), ...(why ? { purpose: why } : {}), source, policy_version: policyVersionNo,
    }, now);
    // D22: a decline Airwallex made, seen by its webhook or the poll, is news for the agent whose card it is (autonomy
    // only). Not for the agent's own purchase (it has Airwallex's answer already) nor a task card (not an agent).
    if (!t.approved && source !== "simulation" && autonomyOn() && (AGENT_NAMES as string[]).includes(card.agent)) {
      publish(db, "card.declined", {
        merchant: t.merchant, amount: fromCents(t.amountCents), currency: t.currency, reason: t.failureReason ?? t.status, transaction_id: t.transactionId,
        last4: card.last4, via: source === "webhook" ? "Airwallex webhook" : "Airwallex poll", decided_by: "Airwallex",
      }, card.agent as AgentName, "system", now);
    }
    // Freeze by default: an approval Purser did not start (seen by the webhook or the poll) that fits no window it opened
    // closes any open window, so the card is frozen again at the next sync (every few seconds on the runner).
    if (unexpected) {
      audit(db, "system", "card.unexpected_authorization", t.transactionId, { agent: card.agent, last4: card.last4, merchant: t.merchant, amount: fromCents(t.amountCents), currency: t.currency, source, action: "window closed; the card is frozen again" }, now);
      if (openWindow(db, card.agent, now)) audit(db, "awx-executor", "card.window_closed", card.agent, { agent: card.agent, last4: card.last4, why: `an authorisation Purser did not expect (${t.transactionId})` }, now);
    }
    // Counted against the agent's velocity limits at the moment it happened; a breach stops the agent, and the next
    // card sync (every few seconds on the runner) freezes its card at Airwallex.
    // A task card (Ask Purser) is not an agent: Airwallex lets it pay once, up to the approved amount, which is
    // stricter than any velocity limit, so it is not counted there.
    if (!card.agent.startsWith("task:")) velocityObserve(db, card.agent, t.amountCents, t.approved, at);
    return true;
  }).immediate();
}

const FRESH_LISTING_MS = 2 * 60 * 1000;

/** Asks Airwallex for every card's transactions and records the new ones. Returns how many were new. */
export async function pollCardTransactions(db: DB, rail: IssuingRail, now = new Date()): Promise<number> {
  let fresh = 0;
  for (const row of cardRows(db)) {
    // Oldest first, so the audit log reads in the order things happened (Airwallex's list order is not promised).
    const txs = (await rail.listCardTransactions(row.card_id)).sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));
    for (const t of txs) {
      // A fresh approval listed under its older id alone gets its card transaction id within moments (seen live):
      // wait for it rather than record it under an id the webhook will not use.
      if (t.approved && t.legacyId === t.transactionId && now.getTime() - Date.parse(t.occurredAt) < FRESH_LISTING_MS) continue;
      if (ingestCardTransaction(db, t, "poll", now)) fresh++;
    }
  }
  // What the webhooks and the list asked for: settled in part, released, refunded, charged back (./cardMoney.ts).
  await readCardMoney(db, rail, now);
  return fresh;
}

/** What the agent's card spent (approved) in the calendar month of `now`, in cents, with what a merchant may still take. */
export function cardSpendCents(db: DB, agent: string, now = new Date()): number {
  const month = now.toISOString().slice(0, 7);
  const r = db.prepare(`SELECT COALESCE(SUM(${heldSql(db)}), 0) AS s FROM card_transactions WHERE agent = ? AND approved = 1 AND substr(occurred_at, 1, 7) = ?`).get(agent, month) as { s: number };
  return r.s;
}
