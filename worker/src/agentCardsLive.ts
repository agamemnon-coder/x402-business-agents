// /airwallex's live block (15 Nov): each agent's live card at the Airwallex sandbox and its older test cards, from one
// read of GET /issuing/cards through the card desk (./awxCards.ts, last four digits only), sorted by the same function
// Purser Cloud's Agents tab uses (src/airwallex/agentCardSet.ts) against the CFO policy (src/config/policy.ts CARDS).
// Only the cards of Purser's own records: every company's card has the same kind of name at the one shared account.
// Read only, public, one answer a minute for everyone. Never a full card number, a CVV or a cardholder.
import { CARDS as POLICY_CARDS } from "../../src/config/policy.js";
import { CARD_AGENTS, cardSetSummary, classifyAgentCards, type CardAgentId, type CardLite, type PolicyLimits } from "../../src/airwallex/agentCardSet.js";
import { isOwnCard, ownOnly } from "../../src/airwallex/ownRecords.js";
import type { CardsAnswer, CardsAsk, SafeCard } from "../../src/airwallex/cardGate.js";

export const AGENT_CARDS_PATH = "/api/awx/agent-cards";
const TTL_MS = 60_000;

export const POLICY_LIMITS = Object.fromEntries(CARD_AGENTS.map((a) => [a, { per_tx_cents: POLICY_CARDS[a].perTxCents, monthly_cents: POLICY_CARDS[a].monthlyCents }])) as Record<CardAgentId, PolicyLimits>;

export const liteOf = (c: SafeCard): CardLite => ({ id: c.card_id, last4: c.last4, status: c.status, nickname: c.nickname, created_at: c.created_at, per_tx_cents: c.limits?.per_tx_cents ?? null, monthly_cents: c.limits?.monthly_cents ?? null });
/** A card as a public page may show it: last four, the card id's last four, status and limits. */
const shown = (c: CardLite) => ({ last4: c.last4, card_id_last4: c.id.slice(-4), status: c.status, per_tx_cents: c.per_tx_cents, monthly_cents: c.monthly_cents, created_at: c.created_at });

export type AgentCardsAnswer =
  | { source: "airwallex-sandbox"; read_at: string; cut: boolean; summary: { ok: boolean; text: string }; agents: unknown[]; not_shown: number }
  | { source: "unavailable"; reason: string; checked_at: string };

/** How long a visitor waits for another's read of the same list before reading it alone. */
export const READ_WAIT_MS = 4_000;
const LOOK_EVERY_MS = 50;

let cache: { at: number; body: AgentCardsAnswer } | null = null;
/**
 * When the read under way began, if any: reads at the same moment make one list (security review, 16 Nov). Its time
 * and never its promise: that belongs to the visitor who made it, and never settles once they have left (21 December
 * 2026, cloud/src/oncePerDb.ts). The others look for its answer in the cache, on their own timers.
 */
let reading: { at: number } | null = null;

/** The live answer, cached a minute. `ask` is the card desk's one method. */
export async function agentCardsLive(ask: (a: CardsAsk) => Promise<CardsAnswer>, opts: { off?: boolean; now?: () => number } = {}): Promise<AgentCardsAnswer> {
  const now = opts.now ?? Date.now;
  if (opts.off) return { source: "unavailable", reason: "live reads are switched off", checked_at: new Date(now()).toISOString() };
  const came = Date.now();
  for (;;) {
    if (cache && now() - cache.at < TTL_MS) return cache.body;
    const t = Date.now();
    if (!reading || t - reading.at >= READ_WAIT_MS || t - came >= READ_WAIT_MS) break;
    await new Promise((r) => setTimeout(r, LOOK_EVERY_MS));
  }
  const mine = reading = { at: Date.now() };
  try { return await readOnce(ask, now); } finally { if (reading === mine) reading = null; }
}

async function readOnce(ask: (a: CardsAsk) => Promise<CardsAnswer>, now: () => number): Promise<AgentCardsAnswer> {
  const a = await ask({ op: "list" });
  let body: AgentCardsAnswer;
  if (!a.ok || a.op !== "list") body = { source: "unavailable", reason: a.ok ? "an unexpected answer" : a.reason, checked_at: new Date(now()).toISOString() };
  else {
    const own = ownOnly(a.cards.map(liteOf), (c) => isOwnCard(c.id, c.last4));
    const sets = classifyAgentCards(own.rows, POLICY_LIMITS);
    body = {
      source: "airwallex-sandbox", read_at: new Date(now()).toISOString(), cut: a.cut, summary: cardSetSummary(sets), not_shown: own.not_shown,
      agents: sets.map((s) => ({ agent: s.agent, policy: s.policy, in_sync: s.in_sync, live: s.live ? shown(s.live) : null, older: s.older.map((o) => ({ ...shown(o.card), frozen: o.frozen })) })),
    };
  }
  // A read that failed never replaces an answer another visitor got meanwhile.
  if (body.source === "unavailable" && cache?.body.source === "airwallex-sandbox" && now() - cache.at < TTL_MS) return cache.body;
  cache = { at: now(), body };
  return body;
}
export const resetAgentCardsCache = () => { cache = null; reading = null; };
