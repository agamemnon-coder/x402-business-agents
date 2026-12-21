// Sanctions screening on the money path (regulatory perimeter row 5, 21 Dec 2026): the payee names (and EVM addresses) a
// payment's terms carry, against the official list in force (./screen.ts), at each point a payment can be filed,
// approved or sent, whatever the rail. One screening, asked at every one of those points:
//
//   createProposal       (src/policy/approvals.ts) an exact hit is never filed (sanctions.refused, committed on its
//                        own); a potential hit is filed with the names in its explanation, so the person deciding
//                        reads why (sanctions.held)
//   approveWithinLimit   a potential hit, or a stale list (sanctions.stale_hold "all"), is never paid alone: a person
//                        decides with the passkey (code "sanctions")
//   beginExecution       screened again on the terms about to run, with the list in force then: an exact hit is refused
//                        and recorded; a potential hit runs only on a person's approval (never code's alone); a stale
//                        or missing list holds the payment above the limit to pay alone (or every payment, by policy)
//                        until the list is updated
//   reserveSpend         an agent's own card or Alta payment (src/policy/holds.ts) with a named payee or an EVM
//                        address: an exact hit refused, a potential one held for a person
//
// The payee's names are read from the terms (vendor, beneficiary_name, payee, creditor.name, merchant; a batch's lines)
// and from the beneficiary the terms name (beneficiaries.name: the account holder at the bank). Invoice text is data:
// only these fields are read, as strings, and nothing in them is followed.
//
// The list in force: the runner installs the committed dataset at its start (./committed.ts); Purser Cloud's engine puts
// the list the platform owner uploaded in force before every action (cloud/src/engine/sanctionsLoad.ts). Either one that
// wanted a list and has none counts it as missing, which holds as a stale list does (staleHold: fail closed). A process
// that never asked for one (a unit test, the local Node engine without sanctionsFromCloud) screens nothing ("no_list").
// Terms that name no payee (a policy change, a sweep between the company's own accounts) are not screened.
//
// Nothing here pays, approves or unblocks: each function only answers why not, or null.

import { audit, type Actor } from "../../audit/log.js";
import type { DB } from "../../db/open.js";
import { aloneLimitInForce } from "../../policy/aloneLimit.js";
import { policyValue } from "../../policy/rules.js";
import { SANCTIONS_MAX_AGE_DEFAULT, SANCTIONS_MAX_AGE_KEY, SANCTIONS_STALE_HOLD_DEFAULT, SANCTIONS_STALE_HOLD_KEY, SANCTIONS_THRESHOLD_DEFAULT, SANCTIONS_THRESHOLD_KEY } from "./rule.js";
import { hitWords, listedAddress, listState, screenName, type Hit, type ListState, type NameScreening } from "./screen.js";

export const SANCTIONS_REFUSED = "sanctions.refused";
export const SANCTIONS_HELD = "sanctions.held";
export const SANCTIONS_STALE_HELD = "sanctions.stale_held";
/** A FAILED re-run after an ambiguous answer let through the execution guard to look up and adopt only (src/policy/approvals.ts). */
export const SANCTIONS_LOOKUP_ONLY = "sanctions.lookup_only";
/** The refusal's prefix: a payee exactly on an official list. */
export const SANCTIONS_HIT = "sanctions_hit";
/** The hold's prefix: a payee close to a listed name, or a stale list. */
export const SANCTIONS_HOLD = "sanctions_hold";

export interface SanctionsSettings { threshold: number; maxAgeDays: number; staleHold: "all" | "above_limit" | "off" }

/** The CFO policy's values, each falling back to its secure default when unreadable. */
export function sanctionsSettings(db: DB): SanctionsSettings {
  const read = (key: string, fallback: string) => { try { return policyValue(db, key) || fallback; } catch { return fallback; } };
  const threshold = Number(read(SANCTIONS_THRESHOLD_KEY, SANCTIONS_THRESHOLD_DEFAULT));
  const maxAge = Number(read(SANCTIONS_MAX_AGE_KEY, SANCTIONS_MAX_AGE_DEFAULT));
  const stale = read(SANCTIONS_STALE_HOLD_KEY, SANCTIONS_STALE_HOLD_DEFAULT);
  return {
    threshold: Number.isFinite(threshold) && threshold >= 0.5 && threshold <= 1 ? threshold : Number(SANCTIONS_THRESHOLD_DEFAULT),
    maxAgeDays: Number.isFinite(maxAge) && maxAge > 0 ? maxAge : Number(SANCTIONS_MAX_AGE_DEFAULT),
    staleHold: stale === "all" || stale === "off" ? stale : "above_limit",
  };
}

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v.trim().slice(0, 300) : null);

/** The payee names a payment's terms carry (and a batch's lines), with the beneficiary's account holder name on file. */
export function payeeNamesOf(db: DB, terms: unknown, depth = 0): string[] {
  if (!terms || typeof terms !== "object" || Array.isArray(terms) || depth > 2) return [];
  const t = terms as Record<string, unknown>;
  if (t.kind === "policy_change") return [];
  const creditor = (t.creditor && typeof t.creditor === "object" ? t.creditor : {}) as Record<string, unknown>;
  const names = [t.vendor, t.beneficiary_name, t.payee, t.merchant, t.supplier_name, creditor.name].map(str).filter((n): n is string => n !== null && !/^0x[0-9a-fA-F]{40}$/.test(n));
  const beneficiary = str(t.beneficiary_id) ?? str(creditor.beneficiary_id);
  if (beneficiary) {
    try {
      const row = db.prepare("SELECT name FROM beneficiaries WHERE beneficiary_id = ?").get(beneficiary) as { name: string | null } | undefined;
      const n = str(row?.name);
      if (n) names.push(n);
    } catch { /* a ledger without beneficiaries: the terms' own names */ }
  }
  if (Array.isArray(t.lines)) for (const l of t.lines) names.push(...payeeNamesOf(db, (l as { terms?: unknown })?.terms, depth + 1));
  return [...new Set(names)];
}

/** The EVM addresses a payment names as its payee (an Alta payment's to/payee/pay_to). */
function payeeAddressesOf(terms: unknown): string[] {
  if (!terms || typeof terms !== "object") return [];
  const t = terms as Record<string, unknown>;
  return [t.to, t.payee, t.pay_to, t.address].filter((v): v is string => typeof v === "string" && /^0x[0-9a-fA-F]{40}$/.test(v));
}

export interface PayeeScreening {
  result: "clear" | "potential" | "exact" | "no_list";
  names: NameScreening[];
  hits: Hit[];
  list: ListState;
}

/** Screens every payee name (and address) a payment names; null when it names none (a policy change, a sweep). */
export function screenPayees(db: DB, input: { terms?: unknown; names?: string[]; addresses?: string[] }, now = new Date()): PayeeScreening | null {
  const s = sanctionsSettings(db);
  const names = [...new Set([...(input.terms ? payeeNamesOf(db, input.terms) : []), ...(input.names ?? []).map(str).filter((n): n is string => n !== null)])];
  const addresses = [...new Set([...(input.terms ? payeeAddressesOf(input.terms) : []), ...(input.addresses ?? [])])];
  if (!names.length && !addresses.length) return null;
  const list = listState(s.maxAgeDays, now);
  const screened = names.map((n) => screenName(n, s.threshold, now));
  const hits = [...screened.flatMap((x) => x.hits), ...addresses.map(listedAddress).filter((h): h is Hit => h !== null)];
  const result = list.status === "none" || list.status === "missing" ? "no_list" : hits.some((h) => h.kind === "exact") ? "exact" : hits.length ? "potential" : "clear";
  return { result, names: screened, hits, list };
}

/** The screening in words for the person deciding and the audit row: the payee and the listed names. */
export function screeningWords(s: PayeeScreening): string {
  const shown = s.hits.slice(0, 3).map(hitWords).join("; ");
  return `the payee ${s.names.map((n) => `"${n.name}"`).join(", ") || "(an address)"} is ${shown} on the official sanctions list (${s.list.version ?? "no list"})`;
}

/** What the audit row keeps: names as screened, the listed names and ids, the list version; never more of the terms. */
function detail(s: PayeeScreening): Record<string, string | number | string[]> {
  return {
    result: s.result, payees: s.names.map((n) => n.name), list_version: s.list.version ?? "none", list_sha256: s.list.sha256 ?? "none",
    hits: s.hits.slice(0, 5).map((h) => `${h.kind} ${h.score} ${h.list} ${h.id} ${h.listed_name}`.slice(0, 300)),
  };
}

const cents = (v: unknown): number | null => (typeof v === "string" && /^\d{1,12}\.\d{2}$/.test(v) ? Math.round(Number(v) * 100) : null);

/**
 * Why a stale or missing list holds this payment, or null: by policy every payment, or those above the limit to pay
 * alone (a payment in another currency than the limit's, or with no plain amount, counts as above: fail closed).
 */
export function staleHold(db: DB, terms: unknown, list: ListState): string | null {
  if (list.status !== "stale" && list.status !== "missing") return null;
  const s = sanctionsSettings(db);
  if (s.staleHold === "off") return null;
  const t = (terms && typeof terms === "object" ? terms : {}) as { amount?: unknown; currency?: unknown };
  if (s.staleHold === "above_limit") {
    const limit = aloneLimitInForce(db);
    const amount = cents(t.amount);
    const within = limit !== null && amount !== null && t.currency === limit.currency && amount <= cents(limit.amount)!;
    if (within) return null;
  }
  return `${SANCTIONS_HOLD}: ${list.words}; ${s.staleHold === "all" ? "every payment" : "a payment above the limit to pay alone"} waits until the list is updated (sanctions.stale_hold)`;
}

/** An exact hit's refusal, recorded and committed on its own (the caller's transaction may roll back). */
function refuse(db: DB, actor: Actor, subject: string, s: PayeeScreening, where: string, now: Date): string {
  const why = `${SANCTIONS_HIT}: ${screeningWords(s)}; refused ${where}, nothing is paid`;
  audit(db, actor, SANCTIONS_REFUSED, subject, { where, ...detail(s) }, now);
  return why;
}

/**
 * At filing (createProposal): an exact hit refuses the proposal (recorded); a potential hit returns the words to put in
 * front of its explanation, recorded once the proposal exists (recordHeldAtFiling). Null: nothing to say.
 */
export function sanctionsAtFiling(db: DB, terms: unknown, subject: string, now = new Date()): { refused: string } | { held: string; screening: PayeeScreening } | null {
  const s = screenPayees(db, { terms }, now);
  if (!s) return null;
  if (s.result === "exact") return { refused: refuse(db, "system", subject, s, "at filing", now) };
  if (s.result === "potential") return { held: `Sanctions screening, a person decides: ${screeningWords(s)}. Never paid alone.`, screening: s };
  return null;
}

export function recordHeldAtFiling(db: DB, proposalId: string, s: PayeeScreening, now = new Date()): void {
  audit(db, "system", SANCTIONS_HELD, proposalId, { where: "at filing", ...detail(s) }, now);
}

/** Within the limit to pay alone: a potential hit or a stale list (by policy) goes to a person. Null: no hold. */
export function sanctionsWithinLimitHold(db: DB, p: { proposal_id: string; terms_json: string }, now = new Date()): string | null {
  let terms: unknown;
  try { terms = JSON.parse(p.terms_json); } catch { return null; }
  const s = screenPayees(db, { terms }, now);
  if (!s) return null;
  if (s.result === "exact") return `${SANCTIONS_HIT}: ${screeningWords(s)}; never paid`;
  if (s.result === "potential") return `${SANCTIONS_HOLD}: ${screeningWords(s)}; never paid alone, a person decides`;
  return staleHold(db, terms, s.list);
}

/**
 * Before execution (beginExecution, inside its write lock): why these terms may not run now, or null. An exact hit is
 * refused and recorded; a potential hit runs only when a person approved it (`approvedBy` is not code's own method); a
 * stale or missing list holds as staleHold says.
 */
export function sanctionsExecutionRefusal(db: DB, proposalId: string, terms: unknown, approvalMethod: string, now = new Date()): string | null {
  const s = screenPayees(db, { terms }, now);
  if (!s) return null;
  if (s.result === "exact") return refuse(db, "system", proposalId, s, "before execution", now);
  if (s.result === "potential" && approvalMethod === "policy") {
    audit(db, "system", SANCTIONS_HELD, proposalId, { where: "before execution", ...detail(s) }, now);
    return `${SANCTIONS_HOLD}: ${screeningWords(s)}; approved by code alone, so it does not run: a person decides with the passkey`;
  }
  const stale = staleHold(db, terms, s.list);
  if (stale) audit(db, "system", SANCTIONS_STALE_HELD, proposalId, { status: s.list.status, updated_at: s.list.updated_at ?? "none" }, now);
  return stale;
}

/**
 * Immediately before a create at the bank (the executors' refuseIfHeld, src/executors/invoicePayment.ts and
 * supplierPayment.ts): why no money may leave now, or null. The same answer as the execution guard's, without its
 * audit rows (the executor audits transfer.held_before_create). It matters for the one run the guard lets through
 * screened or not: a FAILED proposal's re-run after an ambiguous answer, which may only look up its request id and adopt
 * exactly that payout (src/policy/approvals.ts beginExecution); if nothing is found there, the resend is a new send and
 * is refused here when the payee is a hit, a close match approved by code alone, or the list is stale or missing.
 */
export function sanctionsCreateHold(db: DB, proposalId: string, terms: unknown, now = new Date()): string | null {
  const s = screenPayees(db, { terms }, now);
  if (!s) return null;
  if (s.result === "exact") return `${SANCTIONS_HIT}: ${screeningWords(s)}; nothing is sent`;
  if (s.result === "potential") {
    let method = "";
    try { method = (db.prepare("SELECT method FROM approvals WHERE proposal_id = ?").get(proposalId) as { method: string } | undefined)?.method ?? ""; } catch { /* no approvals table: code's own */ }
    if (method === "policy" || method === "") return `${SANCTIONS_HOLD}: ${screeningWords(s)}; approved by code alone, so nothing is sent: a person decides with the passkey`;
  }
  return staleHold(db, terms, s.list);
}

/** An agent's own payment (reserveSpend): an exact hit refused and recorded, a potential one held for a person. */
export function sanctionsSpendRefusal(db: DB, r: { agent: string; ref: string; payeeName?: string; payeeAddress?: string; cents: number }, now = new Date()): string | null {
  if (!r.payeeName && !r.payeeAddress) return null;
  const s = screenPayees(db, { names: r.payeeName ? [r.payeeName] : [], addresses: r.payeeAddress ? [r.payeeAddress] : [] }, now);
  if (!s) return null;
  const actor = r.agent as Actor;
  if (s.result === "exact") return refuse(db, actor, r.ref, s, "before an agent's payment", now);
  if (s.result === "potential") {
    audit(db, actor, SANCTIONS_HELD, r.ref, { where: "before an agent's payment", ...detail(s) }, now);
    return `${SANCTIONS_HOLD}: ${screeningWords(s)}; an agent never pays it alone, a person decides`;
  }
  if ((s.list.status === "stale" || s.list.status === "missing") && sanctionsSettings(db).staleHold === "all") return `${SANCTIONS_HOLD}: ${s.list.words}; every payment waits until the list is updated (sanctions.stale_hold)`;
  return null;
}
