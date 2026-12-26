// What a money call through the Airwallex gateway must show for itself (25 December 2026; checklist P10-007, P10-008,
// P13-030). Until now the gateway, which alone holds the bank key, asked only that a call carries a hash; the Cloud
// could have written any. Now the Cloud sends the signed terms and the passkey signature along, and the gateway checks
// both itself, with its own verifier (worker/src/awxProof.ts), before it uses the key: another amount, payee or bill
// than the signed one, or a payment above the gateway's own limit without a signature, is refused there as well.
//
// This file is the part both Workers read: the shape, and the comparison of a call with the terms. No keys, no network.
import { minorUnits } from "../lib/currencyExponent.js";

/** How the gateway's refusal of a proof begins: nothing was sent, so a first send's row may be closed (src/airwallex/routedRail.ts). */
export const UNPROVEN_PREFIX = "the bank gateway's own check of the signed terms refused it";

export interface ProofSignature {
  /** The hash the passkey signed: the payment's own terms, or the batch's that holds it. */
  terms_sha256: string;
  /** The batch's terms, when the signature is over a batch. */
  batch?: Record<string, unknown>;
  assertion: { authenticatorData: string; clientDataJSON: string; signature: string };
  key: { credential_id: string; public_key: string; rp_id: string; origin: string };
}
/**
 * The company's own signed record (src/audit/checkpoint.ts) as a money call shows it: its newest checkpoint, the ones
 * that handed the chain to another key since the gateway last looked, and the one it has at the number the gateway kept.
 */
export interface RecordShown { newest: string; hand_overs: string[]; at: { n: number; id: string } | null }
/** How a refusal for that record begins: the engine raises an alarm for it (cloud/src/engine/proofForGateway.ts). */
export const RECORD_REFUSED = "the company's record is not where the gateway last saw it";
/** How the refusal of a key begins that the gateway does not count yet. */
export const KEY_NEW = "this passkey is new to the gateway";

export interface PaymentProof {
  company: string;
  record?: RecordShown;
  terms: Record<string, unknown>;
  /** Absent for a payment made alone, within the company's limit. */
  signature?: ProofSignature;
}

/**
 * An approval key as the engine makes it known to the gateway, right after it is enrolled (cloud/src/engine/proofForGateway.ts).
 * `vouch`: the signature with which another key of the same company let it in (vouchText), when that is how it came.
 */
export interface CompanyKey {
  credential_id: string; public_key: string;
  vouch?: { by: string; rp_id: string; origin: string; assertion: ProofSignature["assertion"] };
}
/** What a key signs to let another one in: the new key's id and the SHA-256 of its public key (SPKI), and nothing else. */
export const vouchText = (credentialId: string, spkiSha256: string): string => `purser.approval-key.endorse/v1\n${credentialId}\n${spkiSha256}`;

/** The most the gateway moves in a UTC day, signed or not, in hundredths: one company, and all of them. The highest the engine's own caps can be set to (cloud/src/try/switches.ts; test/awx-gateway-rules.test.ts). */
export const GATEWAY_COMPANY_DAY = 20_000_00;
export const GATEWAY_ALL_DAY = 200_000_00;
/** How long a key nobody vouched for waits at the gateway: the engine's 72 hours, less an hour for the time between its enrolment and the gateway hearing of it. */
export const KEY_WAIT_MS = 71 * 3_600_000;

type J = Record<string, unknown>;
const obj = (v: unknown): J | null => (v !== null && typeof v === "object" && !Array.isArray(v) ? v as J : null);
const DECIMAL = /^\d{1,12}(?:\.\d{1,3})?$/;

/** A decimal amount in the currency's smallest units, or null when it is not one. */
export function unitsOf(amount: unknown, currency: unknown): number | null {
  const s = typeof amount === "number" ? String(amount) : amount;
  if (typeof s !== "string" || !DECIMAL.test(s) || typeof currency !== "string" || !/^[A-Z]{3}$/.test(currency)) return null;
  const exp = minorUnits(currency) ?? 2, [whole, part = ""] = s.split(".");
  if (/[1-9]/.test(part.slice(exp))) return null;
  return Number(whole) * 10 ** exp + Number((part.slice(0, exp) || "0").padEnd(exp, "0") || 0);
}
const sameMoney = (a: unknown, ac: unknown, b: unknown, bc: unknown): boolean => {
  const x = unitsOf(a, ac), y = unitsOf(b, bc);
  return ac === bc && x !== null && x === y;
};

/** The fields of a transfer Purser sends; anything else in a call is refused. */
const TRANSFER_FIELDS = new Set(["request_id", "beneficiary_id", "transfer_amount", "transfer_currency", "source_currency", "transfer_method", "reference", "reason", "metadata", "application_fee_options", "payer"]);
const PAYMENTS = new Set(["invoice_payment", "supplier_payment"]);

/** One payout, as a call or as an item Airwallex read back, against its signed terms; or why it is not that payment. */
export function transferRefusal(body: J, terms: J, replacementOf: (id: string) => string): string | null {
  if (!PAYMENTS.has(String(terms.kind))) return "the signed terms are not a payment";
  const id = terms.transfer_request_id;
  if (typeof id !== "string" || (body.request_id !== id && body.request_id !== replacementOf(id))) return "another payment than the signed one (request_id)";
  if (body.beneficiary_id !== terms.beneficiary_id || typeof terms.beneficiary_id !== "string") return "another payee than the signed one";
  if (!sameMoney(body.transfer_amount, body.transfer_currency, terms.amount, terms.currency)) return "another amount than the signed one";
  // Purser pays a bill from the balance in the bill's own currency: what is missing is converted first, by its own call.
  if (body.source_currency !== terms.currency) return "another balance than the signed payment is paid from";
  if (body.transfer_method !== undefined && terms.method !== undefined && body.transfer_method !== terms.method) return "another method than the signed one";
  if (body.reference !== undefined && body.reference !== terms.reference) return "another reference than the signed one";
  return null;
}

/** A call to /transfers/create or /fx/conversions/create against its terms. */
export function callRefusal(path: string, body: unknown, terms: J, replacementOf: (id: string) => string): string | null {
  const b = obj(body);
  if (!b) return "the call has no body";
  if (path === "/transfers/create") {
    const extra = Object.keys(b).find((k) => !TRANSFER_FIELDS.has(k));
    if (extra) return `a field Purser does not send (${extra.slice(0, 40)})`;
    const fees = b.application_fee_options, fee = obj(terms.platform_fee);
    if (fees !== undefined) {
      const f = Array.isArray(fees) && fees.length === 1 ? obj(fees[0]) : null;
      if (!f || !fee || !sameMoney(f.amount, f.currency, fee.amount, fee.currency)) return "a fee that is not in the signed terms";
    }
    return transferRefusal(b, terms, replacementOf);
  }
  if (path === "/fx/conversions/create") {
    if (terms.kind === "fx_conversion") {
      if (b.request_id !== terms.conversion_request_id) return "another conversion than the signed one (request_id)";
      if (b.sell_currency !== terms.sell_currency || !sameMoney(b.buy_amount, b.buy_currency, terms.buy_amount, terms.buy_currency)) return "another conversion than the signed one";
      return null;
    }
    const c = PAYMENTS.has(String(terms.kind)) ? obj(terms.conversion) : null;
    if (!c) return "the signed terms hold no conversion";
    if (b.request_id !== c.request_id || b.quote_id !== c.quote_id) return "another conversion than the signed one (request_id, quote)";
    if (b.sell_currency !== c.sell_currency || !sameMoney(b.buy_amount, b.buy_currency, c.buy_amount, c.buy_currency)) return "another conversion than the signed one";
    return null;
  }
  return "a money call the proof does not know";
}

/** The items Airwallex holds in a batch, against the batch's signed lines: the same payments, each once, none more. */
export function batchRefusal(items: unknown, batch: J, replacementOf: (id: string) => string): string | null {
  const lines = Array.isArray(batch.lines) ? batch.lines.map(obj) : null;
  if (batch.kind !== "payment_batch" || !lines || !lines.length || lines.some((l) => !l || !obj(l.terms))) return "the signed terms are not a batch";
  if (!Array.isArray(items) || items.length !== lines.length) return "the batch at the bank holds other payments than the signed one";
  const left = new Map(lines.map((l) => [String(obj(l!.terms)!.transfer_request_id), obj(l!.terms)!]));
  for (const raw of items) {
    const i = obj(raw), d = i && obj(i.transfer_draft), t = i && left.get(String(i.request_id));
    if (!i || !d || !t) return "the batch at the bank holds a payment that was not signed";
    left.delete(String(i.request_id));
    const no = transferRefusal({ ...d, request_id: i.request_id, ...(d.reason === null ? { reason: undefined } : {}) }, t, replacementOf);
    if (no) return no;
  }
  return left.size ? "the batch at the bank misses a signed payment" : null;
}
