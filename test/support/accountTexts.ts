// Made-up lines with accounts among their usual neighbours, drawn from a seed: the same seed gives the same lines. For test/account-scanner.test.ts.
export const VALID = ["DE89 3704 0044 0532 0130 00", "NL44 RABO 0123 4567 89", "IT60 X054 2811 1010 0000 0123 456", "BE68 5390 0754 7034", "NO93 8601 1117 947", "GB82 WEST 1234 5698 7654 32", "FR14 2004 1010 0505 0001 3M02 606", "MT84 MALT 0110 0001 2345 MTLC AST0 01S", "PL61 1090 1014 0000 0712 1981 2874", "FI21 1234 5600 0007 85"];
/** A wrong check number, a letter where a figure belongs, a country without IBANs. */
export const WRONG = ["NL45 RABO 0123 4567 89", "DE88 3704 0044 0532 0130 00", "NL44 RAB0 O123 4567 89", "US12 3456 7890 1234 5678"];
export const JOINS = ["", " ", " ", " ", "-", ".", "/", "_", "\u2013", "\u2212", "\u00b7", "\u2022", " - ", " / ", " \u00b7 ", "  ", "\t", "\u00a0", "\u2011", "\u2009", "\u202f", "\n", "\r\n", "\\n"];
const NEIGHBOURS = ["BTW NL001234567B01", "BTW NL001234567B01", "VAT BE0403.170.701", "BTW BE 0403 170 701", "USt-IdNr. DE123456789", "CVR DK12345678", "KvK 12345678", "Order BE24-2026", "Ref FI21-2026-118", "PO24-2026-1187-01", "NO12-2026", "CZ12", "Serie GB45-120-80-60", "INV-2026/0042",
  "2026-11-02", "02.11.2026", "Tel. +31 10 222 77 44", "010-222 77 44", "70 10 20 30", "9000 Gent", "1012 AB Amsterdam", "BIC RABONL2U", "BIC", "COBADEFFXXX", "IBAN", "IBAN:", "Bank:", "Rabobank", "EUR 1.853,00", "info@x.test", "info@x.test", "pay@bank.test, ", "https://x.test/a", "ee38cc5b-ea46-5abe-9118-91681e075b35", "BE68", "x", "_", "A", "7", "89", "nr", "de", "and", "old account", "Onze rekening is"];
const BETWEEN = [" ", " ", " ", "-", "/", " - ", " / ", " \u00b7 ", " \u2022 ", " \u2013 ", ": ", ", ", "\n", "\\n", "\t", "  ", "", "", "_", "(", ". ", ".", "\u00a0"];
const SAYS = ["#", "#", "Bank: #", "Konto: #", "Banka: #", "Het geld gaat naar bankrekening # van onze bank.", "Please settle to account # at our bank.", "Bankverbindung # (EUR)", "Onze rekening is #", "Nieuw: #", "Our old account # is closed.", "IBAN_#", "{\"memo\":\"#\"}"];

export interface Line { text: string; valid: string[]; wrong: string[]; /** The valid ones of which no group is on another line. */ whole: string[]; /** Of those: with letters of a bank in them, or with no letter or figure right before them but the word IBAN. */ apart: string[] }
export function lines(seed: number): () => Line {
  let a = seed >>> 0;
  const rnd = (): number => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), a | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!, flat = (s: string): string => s.replace(/ /g, "");
  return () => {
    const out: Line = { text: "", valid: [], wrong: [], whole: [], apart: [] }, n = 1 + Math.floor(rnd() * 5);
    for (let i = 0; i < n; i++) {
      let part = pick(NEIGHBOURS), own = "";
      if (rnd() < .5) {
        const right = rnd() < .8, it = pick(right ? VALID : WRONG), join = pick(JOINS), size = rnd() < .75 ? 4 : 1 + Math.floor(rnd() * 8);
        (right ? out.valid : out.wrong).push(flat(it)); if (right && !/[\n\\]/.test(join)) { out.whole.push(flat(it)); own = flat(it); }
        part = flat(it).match(new RegExp(`.{1,${size}}`, "g"))!.join(join); if (rnd() < .12) part = part.toLowerCase();
      }
      const to = i ? pick(BETWEEN) : ""; if (own && (/^(?:NL|IT|GB|MT)/.test(own) || !/[A-Za-z\d]$/.test(out.text + to) || /IBAN$/.test(out.text + to))) out.apart.push(own);
      out.text += to + part;
    }
    out.text = pick(SAYS).replace("#", () => out.text);
    return out;
  };
}
