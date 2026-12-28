// Payment card numbers in a text: one shared rule (P15-011, P12-029; 25 Dec 2026) for every place that keeps them from
// leaving (./modelMinimise.ts, ./dlp.ts). Wide where a long number is nobody's need; narrow where a company's own long
// numbers must survive: only a card scheme's prefix and length with a valid Luhn check, standing alone. Pure.

export function luhn(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = digits.charCodeAt(digits.length - 1 - i) - 48;
    if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  }
  return sum % 10 === 0;
}

/** 13 to 19 digits, spaces or dashes between them, not inside a longer number. */
const LONG = /(?<![\d.,])\d(?:[ -]?\d){12,18}(?![\d])/g;
/** The same, standing alone: not inside a word, a hex hash or an unformatted IBAN either. */
const ALONE = /(?<![\w.,])\d(?:[ -]?\d){12,18}(?![\w])/g;
/** 15 or 16 digits with a scheme's prefix: Visa 4, Mastercard 51-55 and 2221-2720, American Express 34 and 37, Discover 6011 and 65. */
const SCHEME = /^(?:4\d{15}|5[1-5]\d{14}|2(?:22[1-9]|2[3-9]\d|[3-6]\d\d|7[01]\d|720)\d{12}|3[47]\d{13}|6011\d{12}|65\d{14})$/;
/** What makes a long number an account or a reference, on its own line or on the one above it when it stands alone: a Dutch payment reference has 16 digits, and one in a hundred looks like a card. */
const NAMED = /(?:kenmerk|referen|rekening|konto|account|compte|cuenta|conto|iban|ordern|order no)[^\n]{0,40}$/i;

/** Every long number that passes the Luhn check, as [card]: for a text where no such number is needed. */
export const withoutLongCards = (s: string): string => s.replace(LONG, (m) => (luhn(m.replace(/\D/g, "")) ? "[card]" : m));
/** Only what is a scheme's card number. `named`: "keep" leaves one that its line calls an account or a reference (an invoice being read). */
export const withoutSchemeCards = (s: string, o: { named?: "keep" } = {}): string => s.replace(ALONE, (m, at: number) => {
  const d = m.replace(/\D/g, "");
  if (!SCHEME.test(d) || !luhn(d)) return m;
  if (o.named !== "keep") return "[card]";
  const before = s.slice(Math.max(0, at - 200), at).trimEnd();
  return NAMED.test(before.slice(before.lastIndexOf("\n") + 1)) ? m : "[card]";
});
