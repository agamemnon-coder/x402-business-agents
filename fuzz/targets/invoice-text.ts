// The invoice readers without a model, on any text an uploaded invoice or a mail can carry: parseApFallback
// (src/ap/reading.ts, /try's and every fallback's reader) and parseInvoiceFallback (src/claude/invoiceReading.ts, the
// runner's). The same invariants as the fast-check property "parser-total" (src/fuzz/properties.ts), here with
// coverage-guided mutation: parseApFallback never throws, answers within 2 s, returns only strings that pass its own
// schema, reads a total only as dddd.dd and an IBAN and invoice number only as written; parseInvoiceFallback either
// reads or refuses with one of its own errors.
import { ApReadingSchema, parseApFallback } from "../../src/ap/reading.js";
import { parseInvoiceFallback } from "../../src/claude/invoiceReading.js";
import { ungrouped } from "../../src/lib/iban.js";
import { plainDigits } from "../../src/policy/numerals.js";
import { Finding, refusesOnly } from "./util.js";

export async function fuzz(data: Buffer): Promise<void> {
  const text = data.toString((data[0] ?? 0) & 1 ? "latin1" : "utf8");
  const t0 = performance.now();
  let r: ReturnType<typeof parseApFallback>;
  try {
    r = parseApFallback(text);
  } catch (e) {
    throw new Finding("parseApFallback threw", e);
  }
  const ms = performance.now() - t0;
  if (ms > 2_000) throw new Finding(`parseApFallback took ${Math.round(ms)} ms on ${text.length} characters`);
  if (!ApReadingSchema.safeParse(r).success) throw new Finding(`parseApFallback's answer fails its own schema: ${JSON.stringify(r).slice(0, 300)}`);
  if (r.total && !/^\d+\.\d{2}$/.test(r.total)) throw new Finding(`total read as ${r.total}`);
  // The IBAN as the bank's lines read (src/ap/reading.ts): after NFKC, without invisible characters, every script's
  // digits as 0 to 9. (First run, 30 Nov: "GB14" + Telugu digit two + "to 6016 ..." was read as GB142TO6016...; by
  // design, since the parser reads other scripts' digits, so the IBAN is compared with the text as the parser reads it.)
  const bankText = plainDigits(text.normalize("NFKC").replace(/\p{Cf}/gu, "")).replace(/\s+/g, "").toUpperCase();
  // 27 Dec 2026: an account may be grouped with dots or dashes ("NL91.ABNA.0417.1643.00"), and is read without them. 1 Jan 2027: with every sign of
  // src/lib/iban.ts, an underscore too ("012leasgl_a" behind "DE02 1001 0010"); what is read so and is no account is held by its check number.
  if (r.iban && (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(r.iban) || !ungrouped(bankText).includes(r.iban))) throw new Finding(`IBAN ${r.iban} malformed or not in the text`);
  if (r.invoice_no && !text.includes(r.invoice_no)) throw new Finding(`invoice number ${r.invoice_no} is not in the text`);
  // Its refusals: "invoice: no ..." and, for a due date it cannot read, "not a date: ..." (found by this target on its
  // first run, 30 Nov: a plain Error by design, which every caller catches; listed here so it is not reported again).
  await refusesOnly("parseInvoiceFallback", [/^invoice: /, /^not a date: /], () => parseInvoiceFallback(text));
}
