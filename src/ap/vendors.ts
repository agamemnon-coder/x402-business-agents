// Payables, part 3: a new supplier. Paying a supplier's own invoice to the account on that invoice is how invoice fraud
// works, so a new supplier goes through the same three steps as a change of bank details (src/policy/payeeChange.ts):
//   1. a request (an agent may make it from an invoice waiting for its supplier, or a person): it changes nothing;
//   2. a person records that the supplier confirmed the account and its address on a contact we already had, not one
//      from the invoice or the e-mail (an agent cannot record this);
//   3. a payee_add proposal carrying the full IBAN and that verification, approved by the CFO (Face ID; two people
//      with four eyes on).
// Only then does the executor add the account at Airwallex and to the ledger's suppliers, and the invoices waiting for
// that supplier are checked again.

import { DocUnopenable } from "../db/ledgerSeal.js";
import { accountMark, storeAccount } from "../db/accountMark.js";
import { openColumn, sealColumn } from "../db/sealedColumns.js";
import { audit, type Actor } from "../audit/log.js";
import type { PayoutRail } from "../airwallex/port.js";
import type { DB } from "../db/open.js";
import { type Terms } from "../lib/terms.js";
import { termsEnvelopeV3 } from "../policy/termsV3.js";
import { ibanSha } from "../agents/invoice.js";
import { beginExecution, createProposal, expireDue, finishExecution, nextProposalId, signedExpiry, type ProposalRow } from "../policy/approvals.js";
import { assessAgainst, type Beneficiary } from "../policy/fraudCore.js";
import { EARLIER_UNREAD, type Finding } from "./checkerCore.js";
import { recheck, type InboxDeps } from "./inbox.js";
import { secureTimes } from "../time/secureClock.js";
import { checkpoint } from "../policy/saga.js";
import { canaryIn, canaryTrippedFor, documentOf, tripCanary } from "../policy/canary.js";
import { haltWords } from "../policy/emergencyStop.js";
import { sanctionsAtFiling } from "../compliance/sanctions/gate.js";
import { abaOf, accountKey, chooseRoute, maskAccount, validateDetails, type BankDetails, type Method } from "../payouts/routes.js";
import { apInvoice, closeUnproposedAdds } from "./store.js";
import { startCooling } from "../policy/payeeCooling.js";
import { PRACTICE_ON_FILE } from "../policy/testSupplier.js";
import { deniedChangeRefusal, verificationRefusal } from "../policy/changeVerification.js";
import { suppliersOnFile } from "./bank.js";
import { freshCheck, nameCheckGate, payeeCheckOn, runNameCheck, type NameCheckRow, type PayeeNameVerifier } from "../airwallex/payeeName.js";

/** A new supplier waits an hour for the CFO, like a change of bank details. */
const PAYEE_ADD_TTL_MS = 60 * 60 * 1000;

export type Address = { street: string; city: string; postcode: string };

export interface PayeeAddRow {
  add_id: string;
  vendor: string;
  iban: string;
  bic: string;
  source: string | null;
  requested_by: string;
  verification_json: string | null;
  proposal_id: string | null;
  status: "REQUESTED" | "VERIFIED" | "PROPOSED" | "APPLIED";
  created_at: string;
  /** The full bank details and the route they are paid on (JSON of PayeeBank). */
  details_json: string | null;
}

/** The account a new supplier is added with, and the route Purser pays it on (src/payouts/routes.ts). */
export type PayeeBank = BankDetails & {
  method: Method;
  clearing: string | null;
};

export interface PayeeAddTerms extends Terms {
  kind: "payee_add";
  add_id: string;
  vendor: string;
  iban: string;
  bic: string;
  /** The full bank details the CFO approves: country, currency, method, IBAN or account number and routing code. */
  bank: PayeeBank;
  /** The account as it reads on the phone (masked); the full details are in bank. */
  account: string;
  address: Address;
  verification: { by: string; how: string; at: string };
}

/** A request as stored, its account opened. */
export const openedAdd = <T extends { add_id: string; iban: string; details_json: string | null }>(db: DB, r: T): T =>
  ({ ...r, iban: openColumn(db, "payee_adds.iban", r.add_id, r.iban), details_json: r.details_json === null ? null : openColumn(db, "payee_adds.details_json", r.add_id, r.details_json) });
const row = (db: DB, id: string) => {
  const r = db.prepare("SELECT * FROM payee_adds WHERE add_id = ?").get(id) as PayeeAddRow | undefined;
  if (!r) throw new Error(`no supplier request ${id}`);
  return openedAdd(db, r);
};
/**
 * The supplier on file already paid to this account (its hash), or null (red team round 3: the same supplier added again
 * under a new name, and its invoices paid once under each name).
 */
export function accountOnFile(db: DB, accountSha256: string): string | null {
  const r = db.prepare("SELECT name FROM beneficiaries WHERE status = 'ACTIVE' AND iban_sha256 = ?").get(accountMark(db, accountSha256)) as { name: string } | undefined;
  return r?.name ?? null;
}

const onFile = (db: DB) => db.prepare("SELECT beneficiary_id, name, iban_last4, iban_sha256, bic FROM beneficiaries WHERE status = 'ACTIVE'").all() as Beneficiary[];

/** A supplier's SWIFT beneficiary that a local (SEPA) one for the same account replaces, as signed in payee_add terms. */
export type RailChange = { beneficiary_id: string; method: "SWIFT" };

/**
 * 30 Nov (SEPA by default, src/payouts/sepa.ts): the supplier on file under this name is paid by SWIFT to this very
 * account, and its route is now LOCAL. Such a request adds the local beneficiary for it, through this flow (a person's
 * verification, then the CFO's passkey), and the SWIFT one is REPLACED when it is applied; until then nothing is
 * re-routed. Null for anything else: another account, another name, or a supplier already paid locally.
 */
export function railChangeOf(db: DB, vendor: string, accountSha256: string, method: Method): RailChange | null {
  if (method !== "LOCAL") return null;
  const b = db.prepare("SELECT beneficiary_id, method FROM beneficiaries WHERE status = 'ACTIVE' AND name = ? AND iban_sha256 = ?").all(vendor.trim(), accountMark(db, accountSha256)) as { beneficiary_id: string; method: string }[];
  return b.length === 1 && b[0]!.method === "SWIFT" ? { beneficiary_id: b[0]!.beneficiary_id, method: "SWIFT" } : null;
}

/** The bank details as given: a full set, or (as before) an IBAN and BIC, with the country taken from the IBAN. */
function bankOf(a: { vendor: string; iban?: string; bic?: string; currency?: string; bank?: Partial<BankDetails> }): BankDetails {
  const iban = (a.bank?.iban ?? a.iban ?? "").replace(/\s+/g, "").toUpperCase();
  const swift = (a.bank?.swiftCode ?? a.bic ?? "").replace(/\s+/g, "").toUpperCase();
  const country = (a.bank?.country || (iban ? iban.slice(0, 2) : swift.length >= 6 ? swift.slice(4, 6) : "")).toUpperCase();
  return {
    country, currency: (a.bank?.currency || a.currency || "EUR").toUpperCase(), accountName: (a.bank?.accountName ?? a.vendor).trim(),
    iban, accountNumber: (a.bank?.accountNumber ?? "").replace(/[\s-]/g, "").toUpperCase(),
    routingType: a.bank?.routingType ?? "", routingValue: (a.bank?.routingValue ?? "").replace(/[\s-]/g, ""), swiftCode: swift,
  };
}

/**
 * The route for a request or approved terms from before the payout routes (an IBAN and BIC only): the IBAN's own
 * route, as a new request would get it (a DE IBAN is paid LOCAL in EUR), never a SWIFT default the route table no
 * longer gives. Throws when the details have no route or fail its checks, like a new request would.
 */
function legacyPayeeBank(vendor: string, iban: string, bic: string): PayeeBank {
  const bank = bankOf({ vendor, iban, bic });
  const route = chooseRoute(bank);
  if (!route.ok) throw new Error(route.reason);
  const wrong = validateDetails(bank, route.route);
  if (wrong.length) throw new Error(wrong.join("; "));
  return { ...bank, method: route.route.method, clearing: route.route.clearing ?? null };
}

export function requestPayeeAdd(db: DB, a: { vendor: string; iban?: string; bic?: string; currency?: string; bank?: Partial<BankDetails>; source: string | null }, by: Actor, now = new Date()): PayeeAddRow {
  const vendor = a.vendor.trim();
  if (!vendor) throw new Error("a supplier needs a name");
  // The canary tripwire (src/policy/canary.ts): an account no real supplier has is never requested; the trip is recorded.
  const canary = canaryIn({ iban: a.iban ?? null, bic: a.bic ?? null, bank: a.bank ?? null });
  if (canary) throw new Error(`${tripCanary(db, { agent: String(by), where: "payee_add", documentSha256: a.source ? documentOf(db, a.source) : null, hit: canary, subject: a.source }, now)}; nothing was requested`);
  const bank = bankOf(a);
  // The route and the details are checked now, before a person and the CFO are asked to approve them.
  const route = chooseRoute(bank);
  if (!route.ok) throw new Error(`${route.reason}; nothing was requested`);
  const wrong = validateDetails(bank, route.route);
  if (wrong.length) throw new Error(`${wrong.join("; ")}; nothing was requested`);
  const payee: PayeeBank = { ...bank, method: route.route.method, clearing: route.route.clearing ?? null };
  const iban = bank.iban ?? "";
  const bic = bank.swiftCode ?? "";
  const key = accountKey(bank);
  const all = suppliersOnFile(db);
  // A SWIFT supplier's own account on the local route (SEPA): its rail change, signed like a new supplier.
  const railChange = railChangeOf(db, vendor, ibanSha(key), payee.method);
  if (!railChange) {
    if (all.some((b) => b.name.trim() === vendor)) throw new Error(`${vendor} is already a supplier on file; new bank details for it are a bank-detail change (npm run payee)`);
    const finding = assessAgainst(all, { vendor, iban: key, bic: "" }, "", accountMark(db, ibanSha(key)));
    const odd = finding.signals.filter((s) => s.blocks && s.code !== "unknown_vendor");
    if (odd.length) throw new Error(`${odd.map((s) => s.detail).join("; ")}: a name that looks like a supplier on file is not added as a new one`);
    const sameAccount = accountOnFile(db, ibanSha(key));
    if (sameAccount) throw new Error(`this account is already on file for ${sameAccount}; one account is never added under a second name (its invoices would be paid twice), so a person checks who ${vendor} is`);
  }
  closeDeadAdds(db, now);
  // One asked for from another invoice that is closed or stopped since (also before this rule) gives way to this request.
  for (const old of db.prepare("SELECT source FROM payee_adds WHERE vendor = ? AND source IS NOT ? AND proposal_id IS NULL AND status IN ('REQUESTED', 'VERIFIED')").all(vendor, a.source) as { source: string | null }[]) {
    const from = old.source ? apInvoice(db, old.source) : null;
    if (from && ["rejected", "paid", "blocked"].includes(from.status)) closeUnproposedAdds(db, from.id, "system", `the invoice it was asked for from is ${from.status}`, now);
  }
  const open = db.prepare("SELECT a.add_id, p.proposal_id, p.status FROM payee_adds a LEFT JOIN proposals p ON p.proposal_id = a.proposal_id WHERE a.vendor = ? AND a.status NOT IN ('APPLIED', 'CLOSED')").get(vendor) as { add_id: string; proposal_id: string | null; status: string | null } | undefined;
  if (open) throw new Error(`${vendor} is already requested as ${open.add_id}${open.status === "FAILED" ? `; ${open.proposal_id} was approved and the bank did not add it: try that again, or ask anew once its time is over` : ""}`);
  const n = (db.prepare("SELECT COUNT(*) AS n FROM payee_adds").get() as { n: number }).n;
  const id = `N-${String(n + 1).padStart(4, "0")}`;
  db.transaction(() => {
    db.prepare("INSERT INTO payee_adds (add_id, vendor, iban, bic, source, requested_by, status, created_at, details_json) VALUES (?, ?, ?, ?, ?, ?, 'REQUESTED', ?, ?)")
      .run(id, vendor, sealColumn(db, "payee_adds.iban", id, iban), bic, a.source, by, now.toISOString(), sealColumn(db, "payee_adds.details_json", id, JSON.stringify(payee)));
    audit(db, by, "payee.add_requested", id, { vendor, account: maskAccount(bank), country: bank.country, currency: bank.currency, method: payee.method, source: a.source }, now);
  }).immediate();
  return row(db, id);
}

/** The account a request asks for, as it is stored. */
export function addedAccount(db: DB, id: string): { iban: string; accountNumber: string; routingType: string; routingValue: string; bic: string } {
  const r = row(db, id), d = r.details_json ? (JSON.parse(r.details_json) as Partial<BankDetails>) : {};
  return { iban: r.iban, accountNumber: d.accountNumber ?? "", routingType: d.routingType ?? "", routingValue: d.routingValue ?? "", bic: r.bic };
}

/** The request for the supplier of an invoice waiting for it, from what the invoice says (verified next by a person). */
export function requestPayeeAddForInvoice(db: DB, apId: string, by: Actor, now = new Date()): PayeeAddRow {
  const inv = apInvoice(db, apId);
  if (!inv) throw new Error(`no payables invoice ${apId}`);
  if (inv.status !== "needs_vendor") throw new Error(`${apId} is ${inv.status.replace(/_/g, " ")}, not waiting for a new supplier`);
  const r = inv.reading;
  return requestPayeeAdd(db, {
    vendor: r.vendor, source: apId,
    bank: {
      country: r.bank_country, currency: r.currency, accountName: r.vendor, iban: r.iban, swiftCode: r.bic, accountNumber: r.account_number,
      routingType: (r.routing_type as BankDetails["routingType"]) || "", routingValue: r.routing_value,
    },
  }, by, now);
}

/** What a new supplier's request says of an earlier invoice that does not open (src/ap/checkerCore.ts EARLIER_UNREAD), for the page the CFO signs it on; null: nothing. */
export function unreadAccountTold(db: DB, proposalId: string): Finding | null {
  const r = db.prepare("SELECT i.findings_json FROM payee_adds a JOIN ap_invoices i ON i.id = a.source WHERE a.proposal_id = ?").get(proposalId) as { findings_json: string } | undefined;
  return r ? (JSON.parse(r.findings_json) as Finding[]).find((f) => f.code === EARLIER_UNREAD) ?? null : null;
}

/** Only a person records that the supplier confirmed the account and its address, and how (a contact we already had). */
/**
 * What the person reads back to prove they checked the account with the supplier: the IBAN's last four, or, for an
 * account without an IBAN (US, CN, a UK sort code), the account number's last four (red team round 4: the read-back was
 * the empty IBAN's last four, so an empty answer passed). Empty only when the request holds no account at all.
 */
export function readBackOf(add: { iban: string; details_json: string | null }): string {
  const iban = add.iban.replace(/\s+/g, "").toUpperCase();
  if (iban) return iban.slice(-4);
  const d = add.details_json ? (JSON.parse(add.details_json) as Partial<BankDetails>) : {};
  return (d.accountNumber ?? "").replace(/[\s-]/g, "").toUpperCase().slice(-4);
}

export function recordPayeeAddVerification(db: DB, id: string, v: { by: string; how: string; actor: Actor; address: Address }, now = new Date()): PayeeAddRow {
  if (v.actor !== "human") throw new Error("only a person can record that a new supplier confirmed its bank details");
  if (v.how.trim().length < 20) throw new Error("say how it was verified: who you called, on which number from your own records");
  const address = { street: v.address.street.trim(), city: v.address.city.trim(), postcode: v.address.postcode.trim() };
  if (!address.street || !address.city || !address.postcode) throw new Error("the supplier's address (street, city, postcode) is needed to add it at Airwallex");
  const r = row(db, id);
  // Checked again before anything was filed for the CFO: the latest word counts; who said what before stays in the
  // audit log, without the address (a person's, for a sole trader: that log is never erased).
  const before = r.status === "VERIFIED" && !r.proposal_id && r.verification_json ? JSON.parse(r.verification_json) as { by: string; how: string; at: string; address: Address } : null;
  if (r.status !== "REQUESTED" && !before) throw new Error(`${id} is ${r.status.toLowerCase()}, not waiting for verification`);
  // Round 7: the number the person called is not one the invoice that brought the supplier printed (src/policy/changeVerification.ts).
  // Nor one that an invoice behind an earlier request for this supplier printed, or that was added after that request.
  // The account as one identity, also where it has no IBAN; an old request holds only an IBAN, whose route is not asked here.
  // An earlier request whose account does not open now may be for this one, so its invoice is asked too.
  const keyOf = (q: PayeeAddRow) => (q.details_json ? accountKey(JSON.parse(q.details_json) as PayeeBank) : q.iban.trim() ? accountKey({ iban: q.iban } as PayeeBank) : "").replace(/\s+/g, "").toUpperCase(), mine = keyOf(r);
  const asked = (db.prepare("SELECT * FROM payee_adds WHERE add_id <> ? AND created_at <= ? AND status = 'CLOSED'").all(r.add_id, r.created_at) as PayeeAddRow[])
    .filter((q) => {
      if (q.vendor === r.vendor) return true;
      try { return mine !== "" && keyOf(openedAdd(db, q)) === mine; } catch (e) { if (e instanceof DocUnopenable) return true; throw e; }
    });
  const own = [{ source: r.source, created_at: r.created_at }, ...asked].map((q) => verificationRefusal(db, v.how, { source: q.source, vendor: r.vendor, requestedAt: q.created_at })).find((w) => w) ?? null;
  if (own) {
    audit(db, "system", "payee.add_verification_refused", id, { vendor: r.vendor, why: own.slice(0, 300) }, now);
    throw new Error(`${own}; nothing was recorded`);
  }
  db.transaction(() => {
    const stored = db.prepare("UPDATE payee_adds SET status = 'VERIFIED', verification_json = ? WHERE add_id = ? AND status IN ('REQUESTED', 'VERIFIED') AND proposal_id IS NULL")
      .run(JSON.stringify({ by: v.by, how: v.how.trim(), at: now.toISOString(), address }), id);
    if (!stored.changes) throw new Error(`${id} went to the CFO, or was closed, while this was being recorded; nothing was recorded`);
    audit(db, "human", "payee.add_verified", id, { vendor: r.vendor, by: v.by, how: v.how.trim(), ...(before ? { replaces: { by: before.by, how: before.how, at: before.at } } : {}) }, now);
  }).immediate();
  return row(db, id);
}

/**
 * A request whose proposal expired, was rejected, was superseded or can no longer run is CLOSED (review, 8 November):
 * the supplier is not locked out, a new request may follow. A FAILED one stays while its approved terms may still run (try
 * again, src/engine/host.ts retry); past its signed time it is closed too. The next one looks the beneficiary up first.
 */
export function closeDeadAdds(db: DB, now = new Date()): void {
  expireDue(db, now);
  const dead = db.prepare(`SELECT a.add_id, a.vendor, p.status FROM payee_adds a JOIN proposals p ON p.proposal_id = a.proposal_id
    WHERE a.status = 'PROPOSED' AND p.status IN ('EXPIRED', 'REJECTED', 'SUPERSEDED', 'NEEDS_REAPPROVAL')`).all() as { add_id: string; vendor: string; status: string }[];
  const at = secureTimes(db, now).expiry.getTime();
  const failed = db.prepare(`SELECT a.add_id, a.vendor, p.status, p.terms_json, p.expires_at FROM payee_adds a JOIN proposals p ON p.proposal_id = a.proposal_id
    WHERE a.status = 'PROPOSED' AND p.status = 'FAILED'`).all() as { add_id: string; vendor: string; status: string; terms_json: string; expires_at: string }[];
  for (const d of [...dead, ...failed.filter((x) => Date.parse(signedExpiry(x)) <= at)]) {
    db.prepare("UPDATE payee_adds SET status = 'CLOSED' WHERE add_id = ? AND status = 'PROPOSED'").run(d.add_id);
    audit(db, "system", "payee.add_closed", d.add_id, { vendor: d.vendor, proposal: d.status.toLowerCase() }, now);
  }
}

/**
 * The name the payee's bank is asked to match: always the supplier's own name (review, 12 November: an account holder's
 * name on the request could name someone else, and its match would then read as the supplier's).
 */
const payeeNameOf = (vendor: string, _bank: PayeeBank) => vendor.trim();

/**
 * Asks the payee's bank, through Airwallex, whether this verified request's account exists and carries the supplier's
 * name (step 2½, before the proposal; on by default). Records the answer; moves nothing.
 */
/** The name and account a new supplier's bank check is filed under. */
export function payeeAddCheckTarget(db: DB, id: string): { name: string; accountKey: string } {
  const r = row(db, id);
  const bank: PayeeBank = r.details_json ? JSON.parse(r.details_json) as PayeeBank : legacyPayeeBank(r.vendor, r.iban, r.bic);
  return { name: payeeNameOf(r.vendor, bank), accountKey: accountKey(bank) };
}

export async function checkPayeeAddName(db: DB, verifier: PayeeNameVerifier, id: string, by: Actor, now = new Date()): Promise<NameCheckRow> {
  const r = row(db, id);
  if (r.status !== "VERIFIED") throw new Error(`${id} is ${r.status}; only a request a person verified is checked with the bank`);
  const bank: PayeeBank = r.details_json ? JSON.parse(r.details_json) as PayeeBank : legacyPayeeBank(r.vendor, r.iban, r.bic);
  return runNameCheck(db, verifier, {
    name: payeeNameOf(r.vendor, bank), entity: "COMPANY", country: bank.country, currency: bank.currency, accountKey: accountKey(bank),
    ...(bank.iban ? { iban: bank.iban } : {}), ...(bank.accountNumber ? { accountNumber: bank.accountNumber } : {}),
    ...(bank.routingType && bank.routingValue ? { routingType: bank.routingType, routingValue: bank.routingValue } : {}),
  }, by, now);
}

/**
 * The flow's way to file a new supplier for the CFO (13 November: the bank check switched on): the payee's bank is
 * asked first, through Airwallex, unless a check of exactly this name and account from the last day is on record; then
 * the proposal. A mismatch throws PayeeNameRefused and nothing reaches the CFO's phone; the reason is shown instead.
 * Without a verifier (no Airwallex keys) nothing is proposed: the bank cannot be asked.
 */
export async function checkThenProposePayeeAdd(db: DB, verifier: PayeeNameVerifier | null, id: string, by: Actor, now = new Date()): Promise<ProposalRow> {
  if (payeeCheckOn()) {
    const r = row(db, id);
    const bank: PayeeBank = r.details_json ? JSON.parse(r.details_json) as PayeeBank : legacyPayeeBank(r.vendor, r.iban, r.bic);
    if (r.status === "VERIFIED" && !freshCheck(db, payeeNameOf(r.vendor, bank), accountKey(bank), now)) {
      if (!verifier) throw new Error(`no Airwallex keys: the payee's bank cannot be asked whether the account carries ${r.vendor}'s name, so nothing is proposed`);
      await checkPayeeAddName(db, verifier, id, by, now);
    }
  }
  return proposePayeeAdd(db, id, by, now);
}

export function proposePayeeAdd(db: DB, id: string, by: Actor, now = new Date()): ProposalRow {
  closeDeadAdds(db, now);
  const r = row(db, id);
  if (r.status !== "VERIFIED" || !r.verification_json) throw new Error(`${id} is not verified by a person yet; nothing to propose`);
  const proposedBank: PayeeBank = r.details_json ? JSON.parse(r.details_json) as PayeeBank : legacyPayeeBank(r.vendor, r.iban, r.bic);
  // Round 7: a supplier's denial on its known contact for this account stops the new payee too.
  const deniedKey = accountKey(proposedBank);
  const denied = deniedChangeRefusal(db, r.vendor, ibanSha(deniedKey), deniedKey.replace(/[^A-Z0-9]/gi, "").slice(-4));
  if (denied) throw new Error(denied);
  const railChange = railChangeOf(db, r.vendor, ibanSha(accountKey(proposedBank)), proposedBank.method);
  if (!railChange) {
    if (onFile(db).some((b) => b.name.trim() === r.vendor)) throw new Error(`${r.vendor} is on file already`);
    const taken = accountOnFile(db, ibanSha(accountKey(proposedBank)));
    if (taken) throw new Error(`this account is already on file for ${taken}; one account is never added under a second name`);
  }
  const v = JSON.parse(r.verification_json) as { by: string; how: string; at: string; address: Address };
  const bank: PayeeBank = r.details_json ? JSON.parse(r.details_json) as PayeeBank : legacyPayeeBank(r.vendor, r.iban, r.bic);
  // The payee's bank must have confirmed this exact account and name first (src/airwallex/payeeName.ts; on by default);
  // its answer goes into the signed terms.
  const nameCheck = nameCheckGate(db, payeeNameOf(r.vendor, bank), accountKey(bank), now);
  const terms: PayeeAddTerms = {
    ...termsEnvelopeV3(db), kind: "payee_add", proposal_id: nextProposalId(db),
    expires_at: new Date(now.getTime() + PAYEE_ADD_TTL_MS).toISOString().replace(/\.\d{3}Z$/, "Z"),
    add_id: id, vendor: r.vendor, iban: r.iban, bic: r.bic, bank, account: maskAccount(bank), address: v.address, verification: { by: v.by, how: v.how, at: v.at },
    ...(nameCheck ? { name_check: nameCheck } : {}),
    // A rail change: the SWIFT beneficiary the local one replaces, on the CFO's screen and in what is signed.
    ...(railChange ? { replaces: railChange } : {}),
  };
  // Marked inside createProposal's own write lock, so a request that was checked again, filed or closed meanwhile is not
  // proposed, and the mark goes with the proposal or not at all. No transaction around it: what createProposal records
  // of a refusal (a listed payee, a canary account) stays.
  return createProposal(db, { terms, createdBy: by, guard: () => {
    const filed = db.prepare("UPDATE payee_adds SET status = 'PROPOSED', proposal_id = ? WHERE add_id = ? AND status = 'VERIFIED' AND proposal_id IS NULL AND verification_json = ?").run(terms.proposal_id, id, r.verification_json);
    return filed.changes ? null : `${id} was checked again, filed or closed meanwhile; nothing was proposed`;
  } }, now);
}

/**
 * A practice supplier put on file by a person's press, with no signature of its own (29 Dec 2026, the owner: "one Face ID and
 * done"). Only src/engine/host.ts practiceSupplier calls it, and only where src/policy/testSupplier.ts allows it: a published
 * test account of a sandbox company, at Purser's made-up bank. It pays nothing and approves nothing: no proposal is made, so
 * there is none that counts as approved, and the payment that follows still needs the passkey over its exact terms, which name
 * this supplier and this account. Everything a new supplier is held to stays: a person's record of the check, the bank's
 * answer on the name, no name or account that is on file already, no account its supplier denied.
 */
export async function filePracticePayee(db: DB, rail: PayoutRail, id: string, inbox: Pick<InboxDeps, "now" | "sink" | "claude"> & { reader?: InboxDeps["reader"] } = {}, now = new Date()): Promise<{ beneficiary_id: string }> {
  const r = row(db, id);
  if (r.status !== "VERIFIED" || !r.verification_json || r.proposal_id) throw new Error(`${id} is not verified by a person yet, or waits for a signature; nothing was added`);
  const bank: PayeeBank = r.details_json ? JSON.parse(r.details_json) as PayeeBank : legacyPayeeBank(r.vendor, r.iban, r.bic), key = accountKey(bank), sha = ibanSha(key), last4 = key.replace(/[^A-Z0-9]/gi, "").slice(-4);
  const v = JSON.parse(r.verification_json) as { by: string; how: string; at: string; address: Address };
  const refusal = (): string | null => {
    const denied = deniedChangeRefusal(db, r.vendor, sha, last4), taken = accountOnFile(db, sha);
    return denied ?? (onFile(db).some((b) => b.name.trim() === r.vendor) ? `${r.vendor} is on file already` : taken ? `this account is already on file for ${taken}; one account is never added under a second name` : null);
  };
  const no = refusal();
  if (no) throw new Error(`${no}; nothing was added`);
  // What a proposal for it would be asked as it is filed (src/policy/approvals.ts createProposal): the stop, a canary account
  // in its document, and the sanctions list, a close match included, for nobody signs this one with the listed names in view.
  const halted = haltWords(db, now), from = r.source ? apInvoice(db, r.source) : null;
  if (halted) throw new Error(`${halted}; nothing was added`);
  if (from && canaryTrippedFor(db, from.doc_sha256)) throw new Error("a canary account was found in this invoice's document; nothing was added, a person looks first");
  const listed = sanctionsAtFiling(db, { kind: "payee_add", proposal_id: id, vendor: r.vendor, iban: r.iban, bank } as unknown as Terms, id, now);
  if (listed) throw new Error(`${"refused" in listed ? listed.refused : listed.held}; nothing was added`);
  nameCheckGate(db, payeeNameOf(r.vendor, bank), key, now);
  const route = chooseRoute(bank), wrong = route.ok ? validateDetails(bank, route.route) : [route.reason];
  if (wrong.length || !route.ok || route.route.method !== bank.method) throw new Error(`${wrong.join("; ") || "the route for these details changed"}; nothing was added`);
  if (!bank.iban) throw new Error("a practice supplier has a published test IBAN; nothing was added");
  const wanted = { name: r.vendor, method: bank.method, ...(bank.clearing ? { clearing: bank.clearing } : {}), address: { ...v.address, countryCode: bank.country },
    bank: { country: bank.country, currency: bank.currency, accountName: bank.accountName, iban: bank.iban, ...(bank.swiftCode ? { swiftCode: bank.swiftCode } : {}) } };
  const ben = await rail.findPayoutBeneficiary(wanted) ?? await rail.createPayoutBeneficiary(wanted);
  const details = { country: bank.country, method: bank.method, clearing: bank.clearing, account: maskAccount(bank), account_key_sha256: accountMark(db, sha) };
  db.transaction(() => {
    // Asked again in the write itself: another press, or another way in, may have come first.
    const late = refusal();
    if (late) throw new Error(`${late}; nothing was added`);
    if (db.prepare("UPDATE payee_adds SET status = 'APPLIED' WHERE add_id = ? AND status = 'VERIFIED' AND proposal_id IS NULL AND verification_json = ?").run(id, r.verification_json).changes !== 1) throw new Error(`${id} was checked again, filed or closed meanwhile; nothing was added`);
    db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method, status, details_json) VALUES (?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?)")
      .run(ben.id, r.vendor, last4, storeAccount(db, sha), bank.swiftCode ?? "", bank.currency, bank.method, JSON.stringify(details));
    audit(db, "human", PRACTICE_ON_FILE, id, { vendor: r.vendor, by: v.by, account: details.account, beneficiary_id: ben.id }, now);
    audit(db, "awx-executor", "payee.added", id, { vendor: r.vendor, account: details.account, currency: bank.currency, method: bank.method, beneficiary_id: ben.id, practice: true }, now);
    startCooling(db, { vendor: r.vendor, beneficiaryId: ben.id, accountSha256: sha, accountLast4: last4, bic: bank.swiftCode ?? null, oldBeneficiaryId: null, reason: "new_payee", sourceProposalId: id }, now);
  }).immediate();
  await recheck(db, inbox, undefined, { supplierAdded: r.vendor });
  return { beneficiary_id: ben.id };
}

/** The rail change payee_add terms were signed with, or null. */
function railChangeIn(t: PayeeAddTerms): RailChange | null {
  const r = (t as unknown as { replaces?: RailChange }).replaces;
  return r && typeof r.beneficiary_id === "string" && r.method === "SWIFT" ? r : null;
}

/**
 * After approval: the account is added at Airwallex for its route (beneficiary create with the approved bank details)
 * and to the suppliers on file with that route; the invoices waiting for it are checked again.
 */
export async function executePayeeAdd(db: DB, rail: PayoutRail, proposalId: string, inbox: Pick<InboxDeps, "now" | "sink" | "claude"> & { reader?: InboxDeps["reader"] } = {}, now = new Date()): Promise<void> {
  const t = beginExecution<PayeeAddTerms>(db, proposalId, (terms) => {
    if (terms.kind !== "payee_add") throw new Error(`${proposalId} is not a new supplier`);
    const bank = terms.bank ?? legacyPayeeBank(terms.vendor, terms.iban, terms.bic);
    // Round 7: a supplier's denial on its known contact recorded after the CFO signed refuses it too, before Airwallex
    // is asked, for a new supplier and a rail change alike (so before the rail change's own return below).
    const key = accountKey(bank);
    const denied = deniedChangeRefusal(db, terms.vendor, ibanSha(key), key.replace(/[^A-Z0-9]/gi, "").slice(-4));
    if (denied) throw new Error(denied);
    // A rail change runs only while the SWIFT beneficiary it signed for is still the one on file.
    const signed = railChangeIn(terms);
    const onFileNow = railChangeOf(db, terms.vendor, ibanSha(accountKey(bank)), bank.method);
    if (signed || onFileNow) {
      if (!signed || !onFileNow || signed.beneficiary_id !== onFileNow.beneficiary_id) throw new Error(`${terms.vendor}'s account on file is no longer the one this rail change was signed for; nothing was added`);
      return;
    }
    if (onFile(db).some((b) => b.name.trim() === terms.vendor)) throw new Error(`${terms.vendor} is on file already; nothing was added`);
    const taken = accountOnFile(db, ibanSha(accountKey(bank)));
    if (taken) throw new Error(`this account is already on file for ${taken}; nothing was added under a second name`);
  }, now);
  // Terms approved before the payout routes carry only the IBAN and BIC the CFO saw: their route is the IBAN's own.
  let bank: PayeeBank;
  try {
    bank = t.bank ?? legacyPayeeBank(t.vendor, t.iban, t.bic);
  } catch (e) {
    finishExecution(db, proposalId, "FAILED", { error: (e as Error).message }, now);
    throw new Error(`${(e as Error).message}; nothing was added`, { cause: e });
  }
  // The approved details are checked again against the route before anything is sent (the table may have changed).
  const route = chooseRoute(bank);
  const wrong = route.ok ? validateDetails(bank, route.route) : [route.reason];
  if (wrong.length || !route.ok || route.route.method !== bank.method) {
    const error = wrong.length ? wrong.join("; ") : `the route for these details is now ${route.ok ? route.route.method : "none"}, not the approved ${bank.method}`;
    finishExecution(db, proposalId, "FAILED", { error }, now);
    throw new Error(`${error}; nothing was added`);
  }
  const wanted = {
    name: t.vendor, method: bank.method, ...(bank.clearing ? { clearing: bank.clearing } : {}),
    address: { ...t.address, countryCode: bank.country },
    bank: {
      country: bank.country, currency: bank.currency, accountName: bank.accountName,
      ...(bank.iban ? { iban: bank.iban } : {}), ...(bank.accountNumber ? { accountNumber: bank.accountNumber } : {}),
      ...(bank.routingType && bank.routingValue ? { routingType: bank.routingType, routingValue: bank.routingValue } : {}),
      ...(bank.swiftCode ? { swiftCode: bank.swiftCode } : {}),
    },
  };
  let ben: { id: string };
  try {
    // An earlier create whose answer was lost may have made it: that beneficiary is adopted, never a second one made.
    const found = await rail.findPayoutBeneficiary(wanted);
    if (found) audit(db, "awx-executor", "payee.adopted", t.add_id, { vendor: t.vendor, beneficiary_id: found.id, proposal_id: proposalId }, now);
    ben = found ?? await rail.createPayoutBeneficiary(wanted);
  } catch (e) {
    finishExecution(db, proposalId, "FAILED", { error: (e as Error).message }, now);
    throw e;
  }
  const key = accountKey(bank);
  // 19 Nov (adversarial eval v3): a US account's ABA routing number beside its hash, so an invoice to the same number at
  // another routing number is not taken for this account (src/ap/checks.ts, checkerCore comparedWith).
  const aba = abaOf(bank);
  const details = { country: bank.country, method: bank.method, clearing: bank.clearing, account: maskAccount(bank), account_key_sha256: accountMark(db, ibanSha(key)), ...(aba ? { aba } : {}) };
  const replaces = railChangeIn(t);
  db.transaction(() => {
    // A rail change: the SWIFT beneficiary is kept for the history, REPLACED; payments signed for it are refused from now.
    if (replaces) {
      db.prepare("UPDATE beneficiaries SET status = 'REPLACED' WHERE beneficiary_id = ? AND status = 'ACTIVE'").run(replaces.beneficiary_id);
      audit(db, "awx-executor", "payee.rail_changed", t.add_id, { vendor: t.vendor, from: replaces.method, from_beneficiary_id: replaces.beneficiary_id, to: bank.method, beneficiary_id: ben.id, proposal_id: proposalId }, now);
    }
    db.prepare("INSERT OR REPLACE INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method, status, details_json) VALUES (?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?)")
      .run(ben.id, t.vendor, key.replace(/[^A-Z0-9]/gi, "").slice(-4), storeAccount(db, ibanSha(key)), bank.swiftCode ?? "", bank.currency, bank.method, JSON.stringify(details));
    db.prepare("UPDATE payee_adds SET status = 'APPLIED' WHERE add_id = ?").run(t.add_id);
    audit(db, "awx-executor", "payee.added", t.add_id, { vendor: t.vendor, account: details.account, currency: bank.currency, method: bank.method, beneficiary_id: ben.id, proposal_id: proposalId }, now);
    // 4 Dec: a new payee account cools off before a payment above the small amount (src/policy/payeeCooling.ts).
    startCooling(db, { vendor: t.vendor, beneficiaryId: ben.id, accountSha256: ibanSha(key), accountLast4: key.replace(/[^A-Z0-9]/gi, "").slice(-4), bic: bank.swiftCode ?? null, oldBeneficiaryId: replaces?.beneficiary_id ?? null, reason: replaces ? "account_change" : "new_payee", sourceProposalId: proposalId }, now);
    finishExecution(db, proposalId, "EXECUTED", { beneficiary_id: ben.id }, now);
  }).immediate();
  // A process may stop here: the supplier is on file, its invoices not yet checked again (the autopilot checks them).
  await checkpoint("ap.vendor:added");
  await recheck(db, inbox, undefined, { supplierAdded: t.vendor });
}
