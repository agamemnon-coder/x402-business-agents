// Secure Payment Confirmation (SPC, W3C Candidate Recommendation Draft, 30 Nov 2026:
// https://www.w3.org/TR/secure-payment-confirmation/), the answer to the open risk "what you see is what you sign"
// (docs/zero-trust.md): a modified page or relay could show the CFO one proposal and have the passkey sign another.
// With SPC the browser itself, outside the page's script, shows the payee, the amount and its currency in its own
// dialog, and writes what it showed into the clientDataJSON the passkey signs (type "payment.get", and a `payment`
// member: rpId, topOrigin, payeeName, payeeOrigin, total {value, currency}, instrument {icon, displayName}; spec §5.1-5.2,
// Chromium's content/browser/webauth/client_data_json.cc). The page still chooses what the browser shows; the
// signature proves what was shown, so this module checks that it was exactly the payee and amount of the signed terms
// (spec §9.1, "Verifying an authentication assertion", the steps after step 13).
//
// Pure: no database, no Node module beyond money (src/lib/money.ts), so the synchronous execution guard
// (src/policy/signedApproval.ts through src/passkey/storedSignature.ts) and the asynchronous verifier
// (src/passkey/webauthn.ts) make the same check. What the browser must show for a proposal is computed here, once,
// from the signed terms (spcTermsOf), and handed to the page by the runner (signed with the relay state) or by Purser
// Cloud's engine (ProposalView.spc): the page does not choose it, and if it lies the check below refuses.
//
// What SPC does not do: Safari and Firefox do not implement it (MDN browser-compat-data: Chrome and Edge from 95,
// desktop and Android; no Safari, no Firefox, no iOS browser), so it is used when the browser has it and the CFO's
// company may require it above an amount (src/policy/browserConfirmed.ts). It shows the payee's name and the amount, not
// the account: a name and an amount the CFO recognises is what it proves.

import { fromCents, toCents } from "../lib/money.js";

/** The clientDataJSON type of an SPC assertion (spec §5.1: "payment.get" in place of "webauthn.get"). */
export const SPC_TYPE = "payment.get";
/**
 * The instrument's icon, on our own origin: the app's 192 px icon, which the relay (src/relay/assets.ts APP_IMAGES)
 * and Purser Cloud (cloud/src/pwa.ts) both serve at this path. The spec requires an icon (§7.1: icon is required and
 * iconMustBeShown defaults to true); it is signed with the rest, so it must be exactly this URL.
 */
export const SPC_ICON_PATH = "/assets/app-icon-192.png";

/** The kinds that pay one payee one amount, which the browser can show as one payee and one total. */
const SINGLE = new Set(["invoice_payment", "supplier_payment", "bank_file_payment", "mcp_firewall_call"]);
const BATCH = "payment_batch";
const CURRENCY = /^[A-Z]{3}$/;
const MONEY = /^(0|[1-9]\d*)\.\d{2}$/;

/** What the browser must show for a proposal's terms, and so what its clientDataJSON must carry. */
export interface SpcTerms {
  /** payment.payeeName: the account holder the money goes to, exactly as in the signed terms. */
  payeeName: string;
  /** payment.total.currency: the ISO 4217 code of the signed terms. */
  currency: string;
  /** payment.total.value: the signed amount as integer cents, written as SPC's decimal string ("1850.00"). */
  value: string;
  /** payment.instrument.displayName: Purser and the proposal's id, so the dialog names which proposal it is. */
  displayName: string;
}

/** The SPC request a page makes for these terms on `origin` (the icon is our own origin's). */
export interface SpcRequest extends SpcTerms { icon: string }

/**
 * Integer cents as the decimal string SPC carries (PaymentCurrencyAmount.value). No float anywhere: 185000 is
 * "1850.00", 1 is "0.01". Refuses anything that is not a non-negative safe integer.
 */
export function spcValue(cents: number): string {
  return fromCents(cents);
}

const s = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);
const obj = (v: unknown): Record<string, unknown> | null => (v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/** One payment's payee, currency and cents, read from its signed terms; null when the terms do not state all three. */
function onePayment(kind: string, t: Record<string, unknown>): { payee: string; currency: string; cents: number } | null {
  let payee: string | null;
  if (kind === "invoice_payment" || kind === "supplier_payment") payee = s(t.beneficiary_name);
  else if (kind === "bank_file_payment") payee = s(obj(t.creditor)?.name);
  else if (kind === "mcp_firewall_call") payee = t.action === "money_out" ? s(t.payee) : null;
  else payee = null;
  const currency = s(t.currency);
  const amount = s(t.amount);
  if (!payee || !currency || !CURRENCY.test(currency) || !amount || !MONEY.test(amount)) return null;
  try {
    return { payee, currency, cents: toCents(amount) };
  } catch {
    return null;
  }
}

/**
 * What the browser must show for a proposal of `kind` with these signed terms: its payee, its total and the
 * instrument's name; null when the terms are not one payment the browser can show as one payee and one total (a policy
 * change, an FX conversion between the company's own balances, a batch in more than one currency, unreadable terms).
 * A batch in one currency shows its signed total and its payees ("A + 2 more (batch of 3)").
 */
export function spcTermsOf(kind: string, terms: unknown): SpcTerms | null {
  const t = obj(terms);
  if (!t) return null;
  // The kind inside the signed terms decides, not a column beside them.
  if (t.kind !== kind) return null;
  const id = s(t.proposal_id);
  if (!id) return null;
  const displayName = `Purser ${id}`;
  if (SINGLE.has(kind)) {
    const p = onePayment(kind, t);
    return p ? { payeeName: p.payee, currency: p.currency, value: spcValue(p.cents), displayName } : null;
  }
  if (kind === BATCH) {
    const lines = Array.isArray(t.lines) ? t.lines : [];
    const totals = obj(t.totals);
    const currencies = totals ? Object.keys(totals) : [];
    if (lines.length === 0 || currencies.length !== 1) return null;
    const currency = currencies[0]!;
    const total = s(totals![currency]);
    if (!CURRENCY.test(currency) || !total || !MONEY.test(total)) return null;
    const payees: string[] = [];
    for (const l of lines) {
      const line = obj(l);
      const p = line && typeof line.kind === "string" ? onePayment(line.kind, obj(line.terms) ?? {}) : null;
      if (!p || p.currency !== currency) return null;
      payees.push(p.payee);
    }
    let cents: number;
    try { cents = toCents(total); } catch { return null; }
    const payeeName = payees.length === 1 ? payees[0]! : `${payees[0]!} + ${payees.length - 1} more (batch of ${payees.length})`;
    return { payeeName, currency, value: spcValue(cents), displayName };
  }
  return null;
}

/** The request a page on `origin` makes for these SPC terms: the same, with the icon on that origin. */
export function spcRequestOf(t: SpcTerms, origin: string): SpcRequest {
  return { ...t, icon: `${origin}${SPC_ICON_PATH}` };
}

/** The clientDataJSON's type, or null when it cannot be read. */
function clientDataType(clientDataJSON: string): string | null {
  try {
    const c = (JSON.parse(Buffer.from(clientDataJSON, "base64url").toString("utf8")) as { type?: unknown }).type;
    return typeof c === "string" ? c : null;
  } catch {
    return null;
  }
}

/** Whether an assertion was made through SPC (its clientDataJSON's type is "payment.get"). */
export function isSpcAssertion(response: { response?: { clientDataJSON?: unknown } } | null | undefined): boolean {
  const c = response?.response?.clientDataJSON;
  return typeof c === "string" && clientDataType(c) === SPC_TYPE;
}

/** What an SPC signature is checked against: the terms' SPC fields and the pinned key's RP id and origin. */
export interface SpcExpected { terms: SpcTerms | null | undefined; rpId: string; origin: string }

const same = (a: unknown, b: string) => typeof a === "string" && a === b;

/**
 * Whether `clientDataJSON` (base64url) is an SPC assertion whose `payment` member is exactly what the browser had to
 * show for the signed terms (spec §9.1): type "payment.get"; payment.rpId the pinned RP id; payment.topOrigin Purser's
 * own origin (the page was not framed by another site); payment.payeeName, payment.total.currency and
 * payment.total.value equal to the terms' (code point for code point: a homoglyph or one character more is another
 * payee); payment.instrument the expected name and our icon; no payeeOrigin and no logos, which Purser never asks the
 * browser to show. Every field is compared as the browser wrote it: nothing is normalised, trimmed or parsed as a number.
 * The rest of the assertion (challenge, origin, RP id hash, flags, signature) is checked by the WebAuthn verifier.
 */
export function checkSpcClientData(clientDataJSON: string, e: SpcExpected): { ok: true } | { ok: false; reason: string } {
  const no = (reason: string) => ({ ok: false as const, reason });
  let c: Record<string, unknown> | null;
  try {
    c = obj(JSON.parse(Buffer.from(clientDataJSON, "base64url").toString("utf8")));
  } catch {
    c = null;
  }
  if (!c) return no("the browser's confirmation cannot be read");
  if (c.type !== SPC_TYPE) return no(`the signature is not a browser-confirmed payment (${String(c.type)}, not ${SPC_TYPE})`);
  if (!e.terms) return no("the browser confirmed a payment, but these terms are not one payee and one amount the browser can show");
  const p = obj(c.payment);
  if (!p) return no("the browser's confirmation names no payment");
  if (!same(p.rpId, e.rpId)) return no(`the browser confirmed the payment for ${String(p.rpId)}, not ${e.rpId}`);
  if (!same(p.topOrigin, e.origin)) return no(`the browser confirmed the payment on a page of ${String(p.topOrigin)}, not ${e.origin}`);
  if (!same(p.payeeName, e.terms.payeeName)) return no(`the browser showed the payee as ${JSON.stringify(p.payeeName)}, not ${JSON.stringify(e.terms.payeeName)} as the signed terms name it`);
  if (p.payeeOrigin !== undefined) return no("the browser showed a payee website, which Purser never asks it to show");
  if (p.paymentEntitiesLogos !== undefined && !(Array.isArray(p.paymentEntitiesLogos) && p.paymentEntitiesLogos.length === 0)) return no("the browser showed logos Purser never asks it to show");
  const total = obj(p.total);
  if (!total) return no("the browser's confirmation names no total");
  if (!same(total.currency, e.terms.currency)) return no(`the browser showed the currency ${String(total.currency)}, not ${e.terms.currency} as the signed terms`);
  if (!same(total.value, e.terms.value)) return no(`the browser showed the amount ${String(total.value)}, not ${e.terms.value} as the signed terms`);
  const instrument = obj(p.instrument);
  if (!instrument) return no("the browser's confirmation names no instrument");
  if (!same(instrument.displayName, e.terms.displayName)) return no(`the browser showed ${JSON.stringify(instrument.displayName)}, not ${JSON.stringify(e.terms.displayName)}`);
  if (!same(instrument.icon, `${e.origin}${SPC_ICON_PATH}`)) return no(`the browser showed an icon from ${String(instrument.icon)}, not Purser's own`);
  // details is optional in the spec and Purser never sets it: one the page added was not asked for.
  if (instrument.details !== undefined) return no("the browser showed instrument details Purser never asks it to show");
  return { ok: true };
}
