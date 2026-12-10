// The treasury agent's planning for a supplier price rise (scenario S1). Everything here is code:
// it reads the chain, prices the options and writes proposals. It moves nothing.

import { autonomyOn } from "../config/agents.js";
import { readFileSync } from "node:fs";
import { basename, dirname } from "node:path";
import { extractTerms, hashCredential, parseCredential } from "@metalntwx/metal-pay/mandates";
import type { Address } from "viem";
import { audit } from "../audit/log.js";
import {
  INITIAL_MANDATES, MANDATE_PROPOSAL_TTL_MS, TOTAL_BUDGET_CENTS, type Agent,
} from "../config/policy.js";
import type { DB } from "../db/open.js";
import { issueReplacementCredential } from "../executors/ownerSigner.js";
import { carriedCents, chainBudgetCents, lifetime, moveTargets } from "../policy/pause.js";
import { baseUnitsToCents, fromCents } from "../lib/money.js";
import { sha256Hex, type Terms } from "../lib/terms.js";
import { termsEnvelopeV3 } from "../policy/termsV3.js";
import { activeMandate, mandateSpent, type LoadedMandate } from "../metal/mandate.js";
import { createProposal, nextProposalId } from "../policy/approvals.js";
import { planReplaceSteps, type MandateNow, type MandateTarget } from "../policy/mandates.js";
import type { Addresses } from "../world/runtime.js";
import { blockedWords, fallbackPricePlan, type PricePlan } from "./treasuryAgent.js";

export interface ReplaceStepTerms {
  [k: string]: string | string[];
  order: string;
  agent: string;
  principal: string;
  cap: string;
  budget: string;
  payees: string[];
  expires_at: string;
  credential_hash: string;
  replaces_credential_hash: string;
  spent_at_proposal: string;
}

export interface MandateReplaceTerms extends Terms {
  kind: "mandate_replace";
  option: string;
  query_price: string;
  upstream_price: string;
  margin: string;
  total_budget: string;
  steps: ReplaceStepTerms[];
  evidence: { type: string; ref: string; sha256: string }[];
}

const PAYEE: Record<Agent, (a: Addresses) => { address: Address; name: string }> = {
  sourcing: (a) => ({ address: a.supplier, name: "Stockline" }),
  support: (a) => ({ address: a.customer, name: "Summit Outfitters" }),
  treasury: (a) => ({ address: a.sweep, name: "Northwind sweep" }),
};
/** Every payee an agent's mandate names: D19, with the autonomous agents the Sourcing mandate may pay Ridgeline Data too. */
function payeesOf(agent: Agent, a: Addresses): { address: Address; name: string }[] {
  return agent === "sourcing" && autonomyOn() && a.ridgeline ? [PAYEE.sourcing(a), { address: a.ridgeline, name: "Ridgeline Data" }] : [PAYEE[agent](a)];
}

/** The limits after a price rise: sourcing's cap is exactly the new price, with no headroom. */
export function priceRiseTargets(newUpstreamCents: number): MandateTarget[] {
  return [
    { agent: "sourcing", capCents: newUpstreamCents, budgetCents: 1200 },
    { agent: "treasury", capCents: 400, budgetCents: 400 },
    { agent: "support", capCents: INITIAL_MANDATES.support.capCents, budgetCents: INITIAL_MANDATES.support.budgetCents },
  ];
}

/** Customers turned away under the buy policy (dry-125): the ledger rows, by id range, hashed as stored. */
export interface TurnedAway { firstId: number; lastId: number; rowsSha256: string }
/** Code's evidence that the Sourcing agent is blocked by its mandate (src/autonomy/teamProfiles.ts blockedByMandate). */
export interface Blocked { id: number; refusal_reason: string; turnedAway?: TurnedAway }

export interface PriceRiseEvidence {
  noticePath: string;
  liveOfferCents: number;
  refusal: { purchaseId: number; reason: string; turnedAway?: TurnedAway };
}

/**
 * The proposal's evidence item for the block: a refused purchase as before, or (dry-125) the buy-policy refusals
 * themselves, so an auditor finds exactly those rows in the ledger (never a "refusal" that did not happen).
 */
export function blockEvidence(r: PriceRiseEvidence["refusal"]): { type: string; ref: string; sha256: string } {
  return r.turnedAway
    ? { type: "turned_away", ref: `upstream_purchases:${r.turnedAway.firstId}-${r.turnedAway.lastId}:buy_policy`, sha256: r.turnedAway.rowsSha256 }
    : { type: "refusal", ref: `upstream_purchase:${r.purchaseId}:${r.reason}`, sha256: sha256Hex(r.reason) };
}

/**
 * Each agent's mandate: cap, budget and what it already spent. With `db`, lifetime figures (block 6): what the agent
 * spent before a pause is added back to both budget and spend, since a resume's fresh mandate does not carry it. Without
 * a pause, carried is 0 and the figures are the chain's own.
 */
export async function mandatesNow(db?: DB): Promise<Map<Agent, { m: LoadedMandate; now: MandateNow; chainSpentCents: number; carriedCents: number }>> {
  const current = new Map<Agent, { m: LoadedMandate; now: MandateNow; chainSpentCents: number; carriedCents: number }>();
  for (const agent of ["sourcing", "support", "treasury"] as const) {
    const m = await activeMandate(agent);
    const t = extractTerms(m.credential);
    const chainSpentCents = baseUnitsToCents(await mandateSpent(m));
    const carried = db ? carriedCents(db, agent) : 0;
    current.set(agent, {
      m, chainSpentCents, carriedCents: carried,
      now: lifetime({
        agent,
        capCents: baseUnitsToCents(t.constraints.perPaymentCap),
        budgetCents: baseUnitsToCents(t.constraints.budget),
        spentCents: chainSpentCents,
      }, carried),
    });
  }
  return current;
}

/**
 * The mandate-replace proposals for a price rise, one per sell-price option, sharing the same replace steps. `plan`
 * is the Treasury agent's design once code accepted it (src/agents/treasuryAgent.ts); without it, code's fixed plan.
 */
export async function proposePriceRise(db: DB, addr: Addresses, sellCents: number, ev: PriceRiseEvidence, now = new Date(), plan?: PricePlan) {
  const current = await mandatesNow(db);
  const design = plan ?? fallbackPricePlan({
    sellCents, oldUpstreamCents: 0, newUpstreamCents: ev.liveOfferCents, refusal: ev.refusal.reason, mandates: [...current.values()].map((c) => c.now),
  });
  const steps = planReplaceSteps([...current.values()].map((c) => c.now), design.targets);
  const firstId = nextProposalId(db);

  const stepTerms = replaceStepTerms(addr, current, steps, firstId);

  const notice = readFileSync(ev.noticePath, "utf8");
  const evidence = [
    { type: "supplier_notice", ref: [basename(dirname(ev.noticePath)), basename(ev.noticePath)].join("/"), sha256: sha256Hex(notice) },
    { type: "live_offer", ref: `upstream price ${fromCents(ev.liveOfferCents)}`, sha256: sha256Hex(fromCents(ev.liveOfferCents)) },
    blockEvidence(ev.refusal),
  ];
  const expires = new Date(now.getTime() + MANDATE_PROPOSAL_TTL_MS).toISOString().replace(/\.\d{3}Z$/, "Z");
  const totalAfter = steps.at(-1)?.totalAfterCents ?? TOTAL_BUDGET_CENTS;

  const proposals = design.options.map((o, i) => {
    const id = i === 0 ? firstId : nextProposalId(db);
    const terms: MandateReplaceTerms = {
      ...termsEnvelopeV3(db), kind: "mandate_replace", proposal_id: id, expires_at: expires,
      option: o.id, query_price: fromCents(o.sellCents), upstream_price: fromCents(ev.liveOfferCents), margin: fromCents(o.sellCents - ev.liveOfferCents),
      currency: "USDZ", total_budget: fromCents(totalAfter), steps: stepTerms, evidence,
    };
    return createProposal(db, { terms, createdBy: "treasury", evidence }, now);
  });
  audit(db, "treasury", "price_rise.options", firstId, {
    options: [...design.options.map((o) => ({
      id: o.id, label: o.label, sell: fromCents(o.sellCents), margin: fromCents(o.sellCents - ev.liveOfferCents),
      margin_percent: String(Math.round(((o.sellCents - ev.liveOfferCents) * 100) / o.sellCents)),
    })), { id: "C", label: "pause sales", sell: null, margin: null, margin_percent: null }],
  }, now);
  return proposals;
}

/**
 * A rebalance the CFO asks for, outside a price rise: move part of one agent's lifetime budget to another (block 6: it
 * must work after a pause and resume too). One option at the current sell price; mandate changes take four eyes when
 * that is on, like any. The steps and their credentials are built exactly as for a price rise.
 */
export async function proposeRebalance(db: DB, addr: Addresses, move: { from: Agent; to: Agent; cents: number }, reason: string, sellCents: number, upstreamCents: number, now = new Date()) {
  const current = await mandatesNow(db);
  const targets = moveTargets([...current.values()].map((c) => c.now), move);
  const steps = planReplaceSteps([...current.values()].map((c) => c.now), targets);
  if (steps.length === 0) throw new Error("nothing to change");
  const id = nextProposalId(db);
  const stepTerms = replaceStepTerms(addr, current, steps, id);
  const evidence = [{ type: "cfo_request", ref: reason.slice(0, 200), sha256: sha256Hex(reason) }];
  const terms: MandateReplaceTerms = {
    ...termsEnvelopeV3(db), kind: "mandate_replace", proposal_id: id,
    expires_at: new Date(now.getTime() + MANDATE_PROPOSAL_TTL_MS).toISOString().replace(/\.\d{3}Z$/, "Z"),
    option: "A", query_price: fromCents(sellCents), upstream_price: fromCents(upstreamCents), margin: fromCents(sellCents - upstreamCents),
    currency: "USDZ", total_budget: fromCents(steps.at(-1)!.totalAfterCents), steps: stepTerms, evidence,
  };
  return createProposal(db, { terms, createdBy: "treasury", evidence }, now);
}

type Current = Awaited<ReturnType<typeof mandatesNow>>;

/**
 * Each replace step's terms, with its credential issued now (off-chain, no gas) so its hash goes into the terms the CFO
 * signs. Block 6: a plan's budget is the agent's lifetime budget; on chain it is that minus what a resume carried off.
 */
function replaceStepTerms(addr: Addresses, current: Current, steps: ReturnType<typeof planReplaceSteps>, firstId: string): ReplaceStepTerms[] {
  return steps.map((s) => {
    const { m, chainSpentCents, carriedCents: carried } = current.get(s.agent)!;
    // Block 6: the plan's budget is the agent's lifetime budget; on chain it is that minus what a resume carried off.
    const onChain = chainBudgetCents(s.budgetCents, carried, chainSpentCents);
    const path = issueReplacementCredential(
      { agent: s.agent, principal: addr.business, capCents: s.capCents, budgetCents: onChain, payees: payeesOf(s.agent, addr), description: `kit11 ${firstId} ${s.agent}` },
      firstId, m.keyFile,
    );
    const next = extractTermsFrom(path);
    return {
      order: String(s.order), agent: s.agent, principal: addr.business.toLowerCase(),
      cap: fromCents(s.capCents), budget: fromCents(s.budgetCents),
      payees: payeesOf(s.agent, addr).map((p) => p.address.toLowerCase()).sort(),
      expires_at: new Date(Number(next.constraints.expiry) * 1000).toISOString().replace(".000Z", "Z"),
      credential_hash: next.hash, replaces_credential_hash: m.credentialHash,
      spent_at_proposal: fromCents(chainSpentCents),
      // Only after a pause: what the CFO signs shows the budget on chain and the spend before the pause next to it.
      ...(carried > 0 ? { budget_on_chain: fromCents(onChain), spent_before_pause: fromCents(carried) } : {}),
    };
  });
}

function extractTermsFrom(path: string) {
  const credential = parseCredential(JSON.parse(readFileSync(path, "utf8")));
  return { ...extractTerms(credential), hash: hashCredential(credential) };
}

/**
 * The facts code has already checked, for the advisory Opus review of a price-rise proposal. Without them
 * the reviewer sees only the terms and asks about things that are settled (the third mandate, spend carry-over).
 */
export async function priceRiseContext(addr: Addresses, sellCents: number, oldUpstream: string, liveOfferCents: number, refusalReason: string, replaced: Agent[] = ["sourcing", "treasury"]): Promise<string> {
  const lines: string[] = [];
  let total = 0;
  for (const agent of ["sourcing", "support", "treasury"] as const) {
    const m = await activeMandate(agent);
    const t = extractTerms(m.credential);
    const budget = baseUnitsToCents(t.constraints.budget);
    total += budget;
    lines.push(`- ${agent}: cap ${fromCents(baseUnitsToCents(t.constraints.perPaymentCap))} per payment, budget ${fromCents(budget)}, spent ${fromCents(baseUnitsToCents(await mandateSpent(m)))}, payee ${PAYEE[agent](addr).name} (${PAYEE[agent](addr).address.toLowerCase()})`);
  }
  return [
    `Supplier Stockline raised its price from ${oldUpstream} to ${fromCents(liveOfferCents)} per stock check (its notice and the live 402 offer agree). ${refusalReason.startsWith("mandate_cap_blocks_fresh_data") ? blockedWords(refusalReason) : `The next purchase was refused on chain: ${refusalReason}`}; the customer was not charged.`,
    `Current sell price: ${fromCents(sellCents)}. In the terms, query_price is the sell price this option would set, and margin = query_price - upstream_price. The approver chooses between options (another option keeps the current price; pausing sales means approving nothing).`,
    `Mandates bound now (read from the chain), ${fromCents(total)} of the ${fromCents(TOTAL_BUDGET_CENTS)} total:`,
    ...lines,
    // Code's fixed plan replaces sourcing and treasury: the sentence its reviews always had, word for word.
    [...replaced].sort().join() === "sourcing,treasury"
      ? `The proposal replaces sourcing and treasury only; support stays as it is, so total_budget counts all three mandates and never exceeds ${fromCents(TOTAL_BUDGET_CENTS)}.`
      : `The proposal replaces ${replaced.join(" and ")} only (its steps say so); the others stay as they are, so total_budget counts all three mandates and never exceeds ${fromCents(TOTAL_BUDGET_CENTS)}.`,
    "Checked by code: each replaces_credential_hash is the credential bound now; each new credential was issued by the business owner key with exactly these caps, budgets, payees and expiry; the payees are the known supplier and our own sweep wallet.",
    "Metal semantics: a replacement mandate carries what the agent has already spent, so spent_at_proposal counts against the new budget. Steps run in order, shrinking first, so the total never exceeds the limit at any moment.",
    "By design: sourcing's cap equals the supplier price with no headroom, so any further rise is refused on chain and comes back to a person; treasury's cap equals its budget because it makes one sweep at a time to our own wallet.",
  ].join("\n");
}

