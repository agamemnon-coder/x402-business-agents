// Shared fraud intelligence on a company's own ledger (docs/security/fraud-intel.md, "Effect on payments"): where a
// check is bound, run and recorded, and the one thing a result can do to a payment. A match never pays and never
// approves: it holds the payment for the CFO and says why, in the record. A "no match" approves nothing either: it only
// lets the rules that were there before decide, as they did.
//
//   ledgerBindings      what the evaluator asks (./evaluator.ts BindingLookup): a payment of THIS company waiting for
//                       approval, or one a person confirmed as fraud, by its terms_sha256 (each company's own ledger:
//                       one company's terms hash is never found in another's)
//   payeeIdentifiers    the identifiers a check or a report may blind: only the payment's own payee. The account must
//                       hash to the beneficiary the terms name (beneficiaries.iban_sha256, as Purser keeps every payee:
//                       SHA-256 of its account key); a VAT id must be one this supplier's own invoices carry. Anything
//                       else is refused before anything is blinded (not_payee)
//   checkProposal       runs a check for a payment waiting for approval and records it (fraud_intel_checks, and the
//                       audit log: fraudintel.checked or fraudintel.match), with kinds, categories and bands only
//   fraudIntelHold      what approveWithinLimit (src/policy/approvals.ts) asks: a match recorded for these terms holds
//                       them for the CFO; with fraud_intel.check on, so does the absence of a completed check
//   confirmFraud        a person (never an agent) confirms a rejected payment was fraud: what a contribution is bound to
//   contributeCase      reports that payment's payee to the shared list
//
// Nothing here stores, logs or sends an identifier in the clear: the client blinds it, and the records carry the
// proposal, the terms hash, the identifier's kind and the outcome (invariant 7; test/fraudintel.test.ts reads them all).

import { withdrawnOf } from "../policy/saidNo.js";
import { randomUUID } from "node:crypto";
import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { ibanSha } from "../agents/invoice.js";
import { normaliseAccount, normaliseSupplierVat, type Identifier } from "./identifiers.js";
import { FRAUD_INTEL_DEFAULT, FRAUD_INTEL_KEY } from "./rule.js";
import { FraudIntelError } from "./errors.js";
import type { BindingLookup } from "./evaluator.js";
import type { Category, CheckResult, FraudIntelClient, Match } from "./client.js";

export const FRAUD_INTEL_CHECKED = "fraudintel.checked";
export const FRAUD_INTEL_MATCH = "fraudintel.match";
export const FRAUD_INTEL_HELD = "payment.fraud_intel_held";
export const FRAUD_CONFIRMED = "fraudintel.fraud_confirmed";
export const FRAUD_CONTRIBUTED = "fraudintel.contributed";

/** The payments a check may be bound to: a company's money out to a payee. */
const CHECKABLE = new Set(["invoice_payment", "supplier_payment", "bank_file_payment"]);

export const FRAUD_INTEL_TABLES = `
CREATE TABLE IF NOT EXISTS fraud_intel_checks (
  check_id TEXT PRIMARY KEY,
  proposal_id TEXT NOT NULL,
  terms_sha256 TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('match', 'no_match', 'unavailable', 'refused')),
  detail_json TEXT NOT NULL,
  checked_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS fraud_intel_checks_terms ON fraud_intel_checks (terms_sha256);`;
export function ensureFraudIntelTables(db: DB): void { db.exec(FRAUD_INTEL_TABLES); }
const hasTable = (db: DB) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'fraud_intel_checks'").get();

/** Whether the company turned the check on (fraud_intel.check); anything but "on" is off, the default. */
export function fraudIntelOn(db: DB): boolean {
  const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(FRAUD_INTEL_KEY) as { value: string } | undefined;
  return (row?.value ?? FRAUD_INTEL_DEFAULT) === "on";
}

interface ProposalLite { proposal_id: string; kind: string; terms_json: string; terms_sha256: string; status: string }
const proposal = (db: DB, id: string) => db.prepare("SELECT proposal_id, kind, terms_json, terms_sha256, status FROM proposals WHERE proposal_id = ?").get(id) as ProposalLite | undefined;

/** The evaluator's lookup over each company's own ledger: a tenant with no ledger here has no binding. */
export function ledgerBindings(ledgerOf: (tenant: string) => DB | null): BindingLookup {
  const hex64 = /^[0-9a-f]{64}$/;
  return {
    pendingPayment(tenant, sha) {
      const db = ledgerOf(tenant);
      if (!db || !hex64.test(sha)) return false;
      const row = db.prepare("SELECT kind FROM proposals WHERE terms_sha256 = ? AND status = 'PENDING_APPROVAL'").get(sha) as { kind: string } | undefined;
      return !!row && CHECKABLE.has(row.kind);
    },
    confirmedFraudCase(tenant, sha) {
      const db = ledgerOf(tenant);
      if (!db || !hex64.test(sha)) return false;
      return !!db.prepare("SELECT 1 FROM audit_log WHERE event = ? AND actor = 'human' AND json_extract(payload_json, '$.terms_sha256') = ?").get(FRAUD_CONFIRMED, sha);
    },
  };
}

/** What a caller says the payee is: its account and, optionally, its VAT id. Untrusted until normalised and matched. */
export interface PayeeInput { account: unknown; supplierVat?: unknown }

/** The payee as an invoice's reading gives it (untrusted: read from a supplier's document), for payeeIdentifiers. */
export function payeeFromReading(r: { iban?: unknown; account_number?: unknown; routing_type?: unknown; routing_value?: unknown; bank_country?: unknown; vat_id?: unknown }): PayeeInput {
  const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const account = str(r.iban) ? { iban: str(r.iban) }
    : str(r.routing_type) === "aba" ? { country: "US", routing: str(r.routing_value), accountNumber: str(r.account_number) }
      : str(r.routing_type) === "sort_code" ? { country: "GB", sortCode: str(r.routing_value), accountNumber: str(r.account_number) }
        : {};
  return { account, ...(str(r.vat_id) ? { supplierVat: str(r.vat_id) } : {}) };
}

/**
 * The identifiers of this payment's own payee, or a refusal: the account (normalised) must hash to the beneficiary the
 * terms name, and a VAT id must be one this supplier's invoices in the inbox carry. Nothing is blinded otherwise.
 */
export function payeeIdentifiers(db: DB, p: ProposalLite, payee: PayeeInput): Identifier[] {
  let terms: { beneficiary_id?: unknown; vendor?: unknown; creditor?: { beneficiary_id?: unknown } };
  try { terms = JSON.parse(p.terms_json) as typeof terms; } catch { throw new FraudIntelError("not_payee", `${p.proposal_id}'s terms cannot be read`); }
  const benId = p.kind === "bank_file_payment" ? terms.creditor?.beneficiary_id : terms.beneficiary_id;
  const ben = typeof benId === "string" ? db.prepare("SELECT name, iban_sha256 FROM beneficiaries WHERE beneficiary_id = ?").get(benId) as { name: string; iban_sha256: string } | undefined : undefined;
  if (!ben) throw new FraudIntelError("not_payee", `${p.proposal_id} names no payee on file to check`);
  let account: Identifier;
  try { account = normaliseAccount(payee.account); } catch (e) { throw new FraudIntelError("identifier", (e as Error).message); }
  if (!account.accountKey || ibanSha(account.accountKey) !== ben.iban_sha256) throw new FraudIntelError("not_payee", `the account given is not the account on file for ${p.proposal_id}'s payee: only a payment's own payee is checked`);
  const ids = [account];
  if (payee.supplierVat !== undefined) {
    let vat: Identifier;
    try { vat = normaliseSupplierVat(payee.supplierVat); } catch (e) { throw new FraudIntelError("identifier", (e as Error).message); }
    const vendor = typeof terms.vendor === "string" ? terms.vendor : ben.name;
    const readings = db.prepare("SELECT json_extract(reading_json, '$.vat_id') AS vat FROM ap_invoices WHERE vendor = ?").all(vendor) as { vat: unknown }[];
    const known = readings.some((r) => { try { return normaliseSupplierVat(r.vat).canonical === vat.canonical; } catch { return false; } });
    if (!known) throw new FraudIntelError("not_payee", `the VAT id given is not one ${p.proposal_id}'s supplier's own invoices carry`);
    ids.push(vat);
  }
  return ids;
}

function record(db: DB, p: ProposalLite, outcome: "match" | "no_match" | "unavailable" | "refused", detail: { matches?: Match[]; kinds: string[]; code?: string }, now: Date): void {
  ensureFraudIntelTables(db);
  db.prepare("INSERT INTO fraud_intel_checks (check_id, proposal_id, terms_sha256, outcome, detail_json, checked_at) VALUES (?, ?, ?, ?, ?, ?)")
    .run(randomUUID(), p.proposal_id, p.terms_sha256, outcome, JSON.stringify(detail), now.toISOString());
  audit(db, "system", outcome === "match" ? FRAUD_INTEL_MATCH : FRAUD_INTEL_CHECKED, p.proposal_id, {
    proposal_id: p.proposal_id, terms_sha256: p.terms_sha256, outcome, kinds: detail.kinds,
    ...(detail.matches ? { matches: detail.matches.map((m) => ({ kind: m.kind, category: m.category, band: m.band })) } : {}),
    ...(detail.code ? { code: detail.code } : {}),
  }, now);
}

/**
 * Checks a payment waiting for approval against shared fraud intelligence, when the company turned the check on, and
 * records the outcome. Returns the outcome; a refusal (the suite off, the evaluator's budget, a binding spent) is
 * recorded as such and returned, never treated as a "no match". Approves nothing, pays nothing.
 */
export async function checkProposal(db: DB, client: FraudIntelClient, proposalId: string, payee: PayeeInput, now = new Date()): Promise<CheckResult | { status: "off" } | { status: "refused"; code: string; reason: string }> {
  if (!fraudIntelOn(db)) return { status: "off" };
  const p = proposal(db, proposalId);
  if (!p) throw new FraudIntelError("no_binding", `no proposal ${proposalId.slice(0, 40)}`);
  if (p.status !== "PENDING_APPROVAL" || !CHECKABLE.has(p.kind)) throw new FraudIntelError("no_binding", `${p.proposal_id} is not a payment waiting for approval`);
  const ids = payeeIdentifiers(db, p, payee);
  const kinds = ids.map((i) => i.kind);
  let r: CheckResult;
  try { r = await client.check(p.terms_sha256, ids); } catch (e) {
    const code = e instanceof FraudIntelError ? e.code : "error";
    const reason = (e instanceof Error ? e.message : String(e)).slice(0, 300);
    record(db, p, "refused", { kinds, code }, now);
    return { status: "refused", code, reason };
  }
  record(db, p, r.status, { kinds, ...(r.status === "match" ? { matches: r.matches } : {}), ...(r.status === "unavailable" ? { code: r.code } : {}) }, now);
  return r;
}

/**
 * Why these terms may not be approved by code alone, or null. A match recorded for them holds them, whatever the setting
 * now; with fraud_intel.check on, so does no completed check (none, or only refused ones): fail closed, the CFO decides.
 */
export function fraudIntelHold(db: DB, p: { proposal_id: string; terms_sha256: string }): string | null {
  const on = fraudIntelOn(db);
  if (!hasTable(db)) return on ? `shared fraud intelligence is on (${FRAUD_INTEL_KEY}) and no check is on record for ${p.proposal_id}'s terms: the CFO decides` : null;
  const rows = db.prepare("SELECT outcome, detail_json FROM fraud_intel_checks WHERE terms_sha256 = ? ORDER BY checked_at").all(p.terms_sha256) as { outcome: string; detail_json: string }[];
  const match = rows.find((r) => r.outcome === "match");
  if (match) {
    let said = "reported by another participant";
    try {
      const d = JSON.parse(match.detail_json) as { matches?: { kind?: unknown; category?: unknown; band?: unknown }[] };
      const m = (d.matches ?? []).map((x) => `${String(x.kind)} reported as ${String(x.category).replace(/_/g, " ")} (${String(x.band)})`);
      if (m.length) said = m.join("; ");
    } catch { /* the outcome alone holds it */ }
    return `shared fraud intelligence: the payee's ${said} by another participant; never paid alone, the CFO decides`;
  }
  if (on && !rows.some((r) => r.outcome === "no_match" || r.outcome === "unavailable")) {
    return `shared fraud intelligence is on (${FRAUD_INTEL_KEY}) and no completed check is on record for ${p.proposal_id}'s terms: the CFO decides`;
  }
  return null;
}

/** The checks recorded for a proposal, for the CFO's screen: outcome, kinds, categories and bands only. */
export function fraudIntelChecks(db: DB, proposalId: string): { outcome: string; detail: unknown; checked_at: string }[] {
  if (!hasTable(db)) return [];
  return (db.prepare("SELECT outcome, detail_json, checked_at FROM fraud_intel_checks WHERE proposal_id = ? ORDER BY checked_at").all(proposalId) as { outcome: string; detail_json: string; checked_at: string }[])
    .map((r) => ({ outcome: r.outcome, detail: JSON.parse(r.detail_json) as unknown, checked_at: r.checked_at }));
}

/** A person confirms a rejected payment was fraud: what a contribution may be bound to. Never an agent. */
export function confirmFraud(db: DB, proposalId: string, by: { actor: "human"; name: string }, now = new Date()): void {
  if (by.actor !== "human" || !/^[\p{L}][\p{L} .'-]{0,79}$/u.test(by.name)) throw new FraudIntelError("not_participant", "only a named person confirms a fraud");
  const p = proposal(db, proposalId);
  if (!p || !CHECKABLE.has(p.kind)) throw new FraudIntelError("no_binding", `no payment ${proposalId.slice(0, 40)}`);
  if (p.status !== "REJECTED") throw new FraudIntelError("no_binding", `${p.proposal_id} is ${p.status}: only a rejected payment is confirmed as fraud`);
  // 24 Dec 2026: a "do not pay this" before anybody signed is no signed rejection (src/policy/withdraw.ts).
  if (withdrawnOf(db, p.proposal_id)) throw new FraudIntelError("no_binding", `${p.proposal_id} was closed before it was signed: only a rejection somebody signed is confirmed as fraud`);
  audit(db, "human", FRAUD_CONFIRMED, p.proposal_id, { proposal_id: p.proposal_id, terms_sha256: p.terms_sha256, by: by.name }, now);
}

/** Reports a confirmed fraud's payee to the shared list (its account, and its VAT id when given). */
export async function contributeCase(db: DB, client: FraudIntelClient, proposalId: string, payee: PayeeInput, category: Category, now = new Date()): Promise<{ added: number; already: number }> {
  const p = proposal(db, proposalId);
  if (!p) throw new FraudIntelError("no_binding", `no proposal ${proposalId.slice(0, 40)}`);
  if (!db.prepare("SELECT 1 FROM audit_log WHERE event = ? AND actor = 'human' AND subject = ?").get(FRAUD_CONFIRMED, p.proposal_id)) throw new FraudIntelError("no_binding", `${p.proposal_id} is not confirmed as fraud by a person`);
  const ids = payeeIdentifiers(db, p, payee);
  const r = await client.contribute(p.terms_sha256, ids.map((id) => ({ id, category })));
  audit(db, "system", FRAUD_CONTRIBUTED, p.proposal_id, { proposal_id: p.proposal_id, terms_sha256: p.terms_sha256, kinds: ids.map((i) => i.kind), category, added: r.added }, now);
  return r;
}
