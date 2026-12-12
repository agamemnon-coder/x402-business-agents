// Data loss prevention on what leaves Purser (P15-011). One rule per kind of channel, applied where the text leaves:
//
//   model    a model's prompt: ./modelMinimise.ts minimiseForModel (credentials, IBANs to their last four, card
//            numbers, e-mail addresses, phone numbers); every call site is held to it by test/model-minimise.test.ts.
//   alert    a message to a third party's service (Slack, Teams, ntfy, WhatsApp, e-mail; cloud/src/alerts.ts): the
//            same as a model's prompt. An alert says that a payment waits; it never needs an account or an address.
//   export   the company's own data, handed to its owner (cloud/src/exports.ts, cloud/src/privacy.ts exportTenant):
//            its accounts and addresses are its records and stay, but no credential of a known form and no card
//            number (PCI DSS: a full card number is never kept, so it never leaves either).
//
// Pure (no Node module): the Worker, the runner and Purser OS share it. Strings are rewritten, never dropped: a field
// keeps its place with [redacted], [card] or a masked account, so what was withheld is visible.
import { minimiseForModel } from "./modelMinimise.js";
import { withoutSecretForms } from "./secretForms.js";

export type DlpChannel = "model" | "alert" | "export";

/** 13 to 19 digits, spaces or dashes between them, not inside a longer number. */
const CARD = /(?<![\d.,])\d(?:[ -]?\d){12,18}(?![\d])/g;
function luhn(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = digits.charCodeAt(digits.length - 1 - i) - 48;
    if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  }
  return sum % 10 === 0;
}
/**
 * A card number as an export finds it: 15 or 16 digits with a card scheme's prefix (Visa 4, Mastercard 51-55 and
 * 2221-2720, American Express 34 and 37, Discover 6011 and 65) and a valid Luhn check. Narrower than a model's rule, so
 * a company's own long reference (an EAN, an invoice number) is not taken for one.
 */
const SCHEME = /^(?:4\d{15}|5[1-5]\d{14}|2(?:22[1-9]|2[3-9]\d|[3-6]\d\d|7[01]\d|720)\d{12}|3[47]\d{13}|6011\d{12}|65\d{14})$/;
const withoutCards = (s: string): string => s.replace(CARD, (m) => { const d = m.replace(/\D/g, ""); return SCHEME.test(d) && luhn(d) ? "[card]" : m; });

/** One text as it may leave on this kind of channel. */
export function dlpText(channel: DlpChannel, text: string): string {
  if (channel === "export") return withoutCards(withoutSecretForms(text));
  return minimiseForModel(text);
}

/** Every string in a JSON value, as dlpText has it (keys are kept; numbers, booleans and null are left alone). */
export function dlpJson<T>(channel: DlpChannel, value: T): T {
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") return dlpText(channel, v);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return walk(value) as T;
}
