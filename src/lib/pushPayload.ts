// What a Web Push message may carry (docs/security/post-quantum.md, "Web Push"). Web Push encrypts each message for the
// browser's subscription with ECDH P-256 (RFC 8291, aes128gcm): a browser standard, fixed by the platforms, that Purser
// cannot change, and classical. Whoever records a push today (the push service, or anyone on its path) and breaks P-256
// later reads it. So a push says only that something waits for the person and an opaque reference; the content (the
// terms, the amount, the payee, the account) is fetched by the device itself over Purser's own TLS, whose key exchange
// is hybrid (X25519MLKEM768 at our hosts), and checked there as it is today.
//
// pushPayloadRefusal is asked before every send, by the relay (worker/src/core.ts pushNew) and by the second channel
// (src/policy/secondChannel.ts notifySecondDevices): a payload with any other field, or with anything that reads as an
// amount, a currency amount, an IBAN or an account number, or with any of the caller's own sensitive strings (the
// payee's name, the amount, the account's last digits), is refused and nothing is sent. No Node API: the Worker runs it.

import { holdsAccounts } from "./personalData.js";

/** The only fields a push may have. */
export const PUSH_FIELDS = ["type", "title", "body", "url", "ref"] as const;
/** A push is a short notice; anything longer is refused. */
export const MAX_PUSH_BYTES = 1024;

/** A money amount with decimals (1234.56, 1.234,56, 6000.00). */
const AMOUNT = /\d[\d\s.,']*[.,]\d{2}(?!\d)/;
/** A currency code or sign beside a number (EUR 6000, 6000 EUR, €6000, $ 12). */
const CURRENCY_AMOUNT = /(?:\b[A-Z]{3}\s?\d)|(?:\d\s?[A-Z]{3}\b)|(?:[€$£¥]\s?\d)|(?:\d\s?[€$£¥])/;
/** An IBAN (ISO 13616: two letters, two check digits, 11 to 30 letters and digits), with or without spaces. */
const IBAN = /\b[A-Z]{2}\d{2}(?:\s?[A-Z0-9]){11,30}\b/;
/** A run of eight or more digits (an account or card number). */
const LONG_DIGITS = /\d{8,}/;
/** Words that only an account's details would bring. */
const ACCOUNT_WORDS = /\b(?:iban|bic|swift|account|acct|sort code|routing|last ?4|beneficiary|payee|amount)\b/i;

/**
 * Why this push payload may not be sent, or null. `sensitive` are the caller's own strings that must not appear (the
 * payee's name, the amount, the account's last digits): each of at least three characters is looked for, case-blind.
 * Never throws.
 */
export function pushPayloadRefusal(payload: string, sensitive: readonly (string | null | undefined)[] = []): string | null {
  if (typeof payload !== "string") return "a push payload is JSON text";
  if (new TextEncoder().encode(payload).length > MAX_PUSH_BYTES) return `a push payload is at most ${MAX_PUSH_BYTES} bytes`;
  let v: unknown;
  try { v = JSON.parse(payload); } catch { return "a push payload is JSON"; }
  if (typeof v !== "object" || v === null || Array.isArray(v)) return "a push payload is a JSON object";
  const fields = Object.entries(v as Record<string, unknown>);
  for (const [k, x] of fields) {
    if (!(PUSH_FIELDS as readonly string[]).includes(k)) return `a push carries no ${JSON.stringify(k.slice(0, 40))}: only ${PUSH_FIELDS.join(", ")} (the content is fetched over Purser's own TLS)`;
    if (typeof x !== "string") return `the push's ${k} is text`;
    // The reference is a digest (32 to 64 lowercase hex): opaque by construction, so it is not scanned as text (a
    // digest can hold four digits that happen to be an account's last four).
    if (k === "ref" && !/^[0-9a-f]{32,64}$/.test(x)) return "the push's ref is an opaque digest (32 to 64 lowercase hex)";
  }
  const text = fields.filter(([k]) => k !== "ref").map(([, x]) => x as string).join("\n");
  if (holdsAccounts(text) || IBAN.test(text) || IBAN.test(text.replace(/\s+/g, ""))) return "the push carries what reads as an IBAN: a push says only that something waits";
  if (AMOUNT.test(text) || CURRENCY_AMOUNT.test(text)) return "the push carries what reads as an amount: a push says only that something waits";
  if (LONG_DIGITS.test(text)) return "the push carries a long number (an account or card number?): a push says only that something waits";
  if (ACCOUNT_WORDS.test(text)) return "the push names an account's or a payment's details: a push says only that something waits";
  const lower = text.toLowerCase();
  for (const s of sensitive) {
    const t = typeof s === "string" ? s.trim().toLowerCase() : "";
    if (t.length >= 3 && lower.includes(t)) return "the push carries one of the payment's own details (payee, amount or account): a push says only that something waits";
  }
  return null;
}
