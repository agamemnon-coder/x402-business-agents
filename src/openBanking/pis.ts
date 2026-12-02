// Open banking payment initiation (PSD2 PIS) through an aggregator: PLANNED, the rail adapter's shape only. It needs an
// aggregator contract (a licensed payment initiation service provider) and is not connected: no aggregator client exists
// in this repository, the runner's executor has no case for this kind (src/executors/index.ts refuses it), and the only
// provider is the in-memory stand-in (src/openBanking/standIn.ts) the tests use. docs/integrations/README.md, Open
// banking payment initiation.
//
// The shape, with the same exactly-once rules as the other rails:
//   1. The execution guard first: hashFirst before any outside call, then beginExecution (the terms hash, the stored
//      passkey signature, the window) moves the proposal to EXECUTING (src/policy/approvals.ts).
//   2. The payment row is written SUBMITTING before the aggregator is called (pis_payments).
//   3. The request id (the aggregator's idempotency key, e.g. X-Request-ID) is derived, not drawn: a v5-shaped UUID of
//      SHA-256 over the company's key and the bill (the supplier's skeleton and the invoice number however punctuated),
//      and for attempt k the replacement of attempt k-1, as src/payouts/requestId.ts does for Airwallex. Not the amount.
//   4. The aggregator answers with the payment and the SCA redirect: the account holder authorises at their own bank
//      (strong customer authentication). That is the bank's step, after the CFO's passkey in Purser, never instead of it.
//   5. After an ambiguous answer (a timeout, a 5xx, a duplicate request id), look the request id up: adopt only exactly
//      this payment (amount, currency, creditor IBAN); otherwise leave the row SUBMITTING for a person. Never resend.
//   6. Status by polling (followPisPayment): ACSC settles it (PAID, EXECUTED); RJCT or CANC fails it (the next attempt
//      takes the next derived id); anything else waits. A webhook, when an aggregator has one, only asks for this poll.

import { createHash } from "node:crypto";
import { z } from "zod";
import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { invoiceKeyLoose } from "../lib/invoiceKey.js";
import type { Terms } from "../lib/terms.js";
import { beginExecution, finishExecution } from "../policy/approvals.js";
import { skeleton } from "../policy/fraudCore.js";
import { hashFirst, signedHashRefusal } from "../policy/hashFirst.js";
import { companyKey, replacementRequestId } from "../payouts/requestId.js";

export const PIS_KIND = "open_banking_payment";

/** Berlin Group / ISO 20022 transaction statuses an aggregator reports (a subset). */
export type PisStatus = "RCVD" | "PDNG" | "ACTC" | "ACCP" | "ACSP" | "ACSC" | "RJCT" | "CANC";
const SETTLED: ReadonlySet<PisStatus> = new Set(["ACSC"]);
const FAILED_AT_BANK: ReadonlySet<PisStatus> = new Set(["RJCT", "CANC"]);

export interface PisPaymentRequest {
  requestId: string;
  amount: string;
  currency: string;
  creditor: { name: string; iban: string };
  reference: string;
  /** Where the bank sends the account holder after SCA. */
  redirectUri: string;
}

export interface PisPayment {
  paymentId: string;
  requestId: string;
  status: PisStatus;
  amount: string;
  currency: string;
  creditorIban: string;
  scaRedirect: string | null;
}

/** What an aggregator's PIS API offers, as the adapter needs it. */
export interface PisProvider {
  initiatePayment(req: PisPaymentRequest): Promise<PisPayment>;
  getPayment(paymentId: string): Promise<PisPayment>;
  /** Strict: null only when the aggregator says no payment has this request id; throws when it cannot say. */
  findByRequestId(requestId: string): Promise<PisPayment | null>;
}

/** A definite refusal: the aggregator made no payment (a validation error, an unsupported account). */
export class PisRefused extends Error { constructor(m: string) { super(m); this.name = "PisRefused"; } }
/** The request id is already in use at the aggregator: resolved by a look-up, never by a new id. */
export class PisDuplicate extends Error { constructor(m: string) { super(m); this.name = "PisDuplicate"; } }

export const PisTermsSchema = z.object({
  kind: z.literal(PIS_KIND),
  amount: z.string().regex(/^\d{1,15}\.\d{2}$/),
  currency: z.string().regex(/^[A-Z]{3}$/),
  vendor: z.string().min(1).max(200),
  invoice_no: z.string().min(1).max(100),
  creditor_name: z.string().min(1).max(140),
  creditor_iban: z.string().regex(/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/),
  reference: z.string().max(140),
}).passthrough();
export type PisTerms = Terms & z.infer<typeof PisTermsSchema>;

const TABLE = `CREATE TABLE IF NOT EXISTS pis_payments (
  request_id TEXT PRIMARY KEY,
  proposal_id TEXT NOT NULL REFERENCES proposals(proposal_id),
  bill_key TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('SUBMITTING', 'AWAITING_SCA', 'PAID', 'REJECTED', 'CANCELLED')),
  payment_id TEXT UNIQUE,
  status TEXT,
  sca_redirect TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
)`;
interface Row { request_id: string; proposal_id: string; bill_key: string; state: string; payment_id: string | null; status: string | null; sca_redirect: string | null }

export type PisOutcome =
  | { outcome: "awaiting_sca"; requestId: string; paymentId: string; scaRedirect: string | null; adopted?: true }
  | { outcome: "paid"; requestId: string; paymentId: string; adopted?: true }
  | { outcome: "rejected"; requestId: string; paymentId: string; status: PisStatus }
  | { outcome: "refused"; requestId: string; reason: string }
  | { outcome: "left_open"; requestId: string; reason: string };

function uuidOf(seed: string): string {
  const h = createHash("sha256").update(seed).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${((parseInt(h[16]!, 16) & 3) | 8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

const billKeyOf = (b: { vendor: string; invoice_no: string }) => `${skeleton(b.vendor)}\n${invoiceKeyLoose(b.invoice_no)}`;

/** The request id of this bill's next initiation in this company's ledger (see the header). */
export function pisRequestId(db: DB, bill: { vendor: string; invoice_no: string }): string {
  db.exec(TABLE);
  const key = billKeyOf(bill);
  let id = uuidOf(`purser:pis:1:${companyKey(db)}\n${key}`);
  const closed = (db.prepare("SELECT COUNT(*) AS n FROM pis_payments WHERE bill_key = ? AND state IN ('CANCELLED', 'REJECTED')").get(key) as { n: number }).n;
  for (let k = closed; k > 0; k--) id = replacementRequestId(id);
  return id;
}

/** Exactly this payment: what the CFO signed, to the cent and the account. */
const isThis = (p: PisPayment, t: PisTerms, requestId: string) =>
  p.requestId === requestId && p.amount === t.amount && p.currency === t.currency && p.creditorIban === t.creditor_iban;

function setRow(db: DB, requestId: string, state: Row["state"], p: Partial<PisPayment> | null, now: Date): void {
  db.prepare("UPDATE pis_payments SET state = ?, payment_id = COALESCE(?, payment_id), status = COALESCE(?, status), sca_redirect = COALESCE(?, sca_redirect), updated_at = ? WHERE request_id = ?")
    .run(state, p?.paymentId ?? null, p?.status ?? null, p?.scaRedirect ?? null, now.toISOString(), requestId);
}

/** A payment the aggregator holds for this request id, as an outcome: settled, failed at the bank, or waiting for SCA. */
function settle(db: DB, id: string, requestId: string, p: PisPayment, now: Date, adopted: boolean): PisOutcome {
  if (SETTLED.has(p.status)) {
    db.transaction(() => { setRow(db, requestId, "PAID", p, now); finishExecution(db, id, "EXECUTED", { request_id: requestId, payment_id: p.paymentId, status: p.status }, now); }).immediate();
    return { outcome: "paid", requestId, paymentId: p.paymentId, ...(adopted ? { adopted: true as const } : {}) };
  }
  if (FAILED_AT_BANK.has(p.status)) {
    db.transaction(() => { setRow(db, requestId, "REJECTED", p, now); finishExecution(db, id, "FAILED", { request_id: requestId, payment_id: p.paymentId, status: p.status }, now); }).immediate();
    return { outcome: "rejected", requestId, paymentId: p.paymentId, status: p.status };
  }
  setRow(db, requestId, "AWAITING_SCA", p, now);
  return { outcome: "awaiting_sca", requestId, paymentId: p.paymentId, scaRedirect: p.scaRedirect, ...(adopted ? { adopted: true as const } : {}) };
}

/** After an ambiguous answer: look the request id up and adopt only exactly this payment; otherwise leave it open. */
async function resolve(db: DB, id: string, requestId: string, t: PisTerms, provider: PisProvider, why: string, now: Date): Promise<PisOutcome> {
  let found: PisPayment | null;
  try {
    found = await provider.findByRequestId(requestId);
  } catch (e) {
    return leftOpen(db, id, requestId, `${why}; the look-up by request id failed too (${(e as Error).message.slice(0, 120)})`, now);
  }
  if (!found) return leftOpen(db, id, requestId, `${why}; the aggregator holds no payment under the request id, and it is never resent`, now);
  if (!isThis(found, t, requestId)) return leftOpen(db, id, requestId, `${why}; the payment under the request id is not this payment (${found.currency} ${found.amount} to ${found.creditorIban.slice(-4)}), so it is not adopted`, now);
  audit(db, "system", "pis.adopted", id, { request_id: requestId, payment_id: found.paymentId, status: found.status }, now);
  return settle(db, id, requestId, found, now, true);
}

function leftOpen(db: DB, id: string, requestId: string, reason: string, now: Date): PisOutcome {
  audit(db, "system", "pis.left_open", id, { request_id: requestId, reason: reason.slice(0, 300) }, now);
  return { outcome: "left_open", requestId, reason };
}

function termsOf(db: DB, id: string): PisTerms {
  const p = db.prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(id) as { terms_json: string } | undefined;
  if (!p) throw new Error(`no proposal ${id}`);
  return PisTermsSchema.parse(JSON.parse(p.terms_json)) as PisTerms;
}

/**
 * Starts an approved open_banking_payment on `provider` (only the stand-in exists): the guard, the row SUBMITTING, the
 * call; an ambiguous answer is resolved by a look-up, never a resend. Throws when the guard refuses (nothing called).
 */
export async function initiatePisPayment(db: DB, proposalId: string, provider: PisProvider, now = new Date(), redirectUri = "https://purser.invalid/pis/back"): Promise<PisOutcome> {
  db.exec(TABLE);
  hashFirst(db, proposalId, now);
  let requestId = "";
  const t = beginExecution<PisTerms>(db, proposalId, (terms) => {
    const parsed = PisTermsSchema.safeParse(terms);
    if (!parsed.success) throw new Error(`${proposalId} is not an open banking payment Purser can initiate: ${parsed.error.issues[0]?.message ?? "bad terms"}`);
    requestId = pisRequestId(db, terms);
    // The row is written in the guard's own transaction: SUBMITTING before any outside call, or not EXECUTING at all.
    const held = db.prepare("SELECT state FROM pis_payments WHERE request_id = ?").get(requestId) as { state: string } | undefined;
    if (held) throw new Error(`the ledger already holds a payment (${held.state}) under request id ${requestId}; nothing is initiated until a person checks it`);
    db.prepare("INSERT INTO pis_payments (request_id, proposal_id, bill_key, state, created_at, updated_at) VALUES (?, ?, ?, 'SUBMITTING', ?, ?)")
      .run(requestId, proposalId, billKeyOf(terms), now.toISOString(), now.toISOString());
    audit(db, "system", "pis.submitting", proposalId, { request_id: requestId, amount: terms.amount, currency: terms.currency }, now);
  }, now);
  const req: PisPaymentRequest = { requestId, amount: t.amount, currency: t.currency, creditor: { name: t.creditor_name, iban: t.creditor_iban }, reference: t.reference, redirectUri };
  let p: PisPayment;
  try {
    p = await provider.initiatePayment(req);
  } catch (e) {
    if (e instanceof PisRefused) {
      db.transaction(() => { setRow(db, requestId, "CANCELLED", null, now); finishExecution(db, proposalId, "FAILED", { request_id: requestId, refused: e.message.slice(0, 200) }, now); }).immediate();
      return { outcome: "refused", requestId, reason: e.message };
    }
    return resolve(db, proposalId, requestId, t, provider, `the initiation's answer was ambiguous (${(e as Error).message.slice(0, 120)})`, now);
  }
  if (!isThis(p, t, requestId)) return leftOpen(db, proposalId, requestId, "the aggregator answered with a payment that is not this payment; it is not adopted", now);
  return settle(db, proposalId, requestId, p, now, false);
}

/**
 * Polls an initiated payment: SUBMITTING is resolved by a look-up (adopt or leave open, never resend); AWAITING_SCA by
 * the payment's status. Reads the aggregator only, and adopts only terms that still hash to what the CFO signed.
 */
export async function followPisPayment(db: DB, proposalId: string, provider: PisProvider, now = new Date()): Promise<PisOutcome> {
  db.exec(TABLE);
  const row = db.prepare("SELECT * FROM pis_payments WHERE proposal_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1").get(proposalId) as Row | undefined;
  if (!row) throw new Error(`${proposalId} has no initiated open banking payment`);
  const tampered = signedHashRefusal(db, proposalId);
  if (tampered) throw new Error(tampered);
  const t = termsOf(db, proposalId);
  if (row.state === "SUBMITTING") return resolve(db, proposalId, row.request_id, t, provider, "the payment was left open", now);
  if (row.state !== "AWAITING_SCA") return row.state === "PAID" ? { outcome: "paid", requestId: row.request_id, paymentId: row.payment_id! } : { outcome: "rejected", requestId: row.request_id, paymentId: row.payment_id ?? "", status: (row.status ?? "RJCT") as PisStatus };
  const p = await provider.getPayment(row.payment_id!);
  if (!isThis(p, t, row.request_id)) return leftOpen(db, proposalId, row.request_id, "the aggregator's payment no longer matches the signed terms", now);
  return settle(db, proposalId, row.request_id, p, now, false);
}
