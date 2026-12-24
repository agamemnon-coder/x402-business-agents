// The free invoice check (/check, /nl/factuur-check): the forms of the numbers a company is known by. Pure code, no
// register is asked: a number of the right form can still be nobody's, or somebody else's. The page says so.

/** The form of a VAT number after its country, per country of the EU VAT area (VIES), Northern Ireland and Switzerland aside. */
const VAT_FORMS: Readonly<Record<string, RegExp>> = {
  AT: /^U\d{8}$/, BE: /^[01]\d{9}$/, BG: /^\d{9,10}$/, CY: /^\d{8}[A-Z]$/, CZ: /^\d{8,10}$/, DE: /^\d{9}$/, DK: /^\d{8}$/, EE: /^\d{9}$/,
  EL: /^\d{9}$/, ES: /^[A-Z0-9]\d{7}[A-Z0-9]$/, FI: /^\d{8}$/, FR: /^[A-HJ-NP-Z0-9]{2}\d{9}$/, HR: /^\d{11}$/, HU: /^\d{8}$/,
  IE: /^(\d{7}[A-W][A-I]?|\d[A-Z+*]\d{5}[A-W])$/, IT: /^\d{11}$/, LT: /^(\d{9}|\d{12})$/, LU: /^\d{8}$/, LV: /^\d{11}$/, MT: /^\d{8}$/,
  NL: /^\d{9}B\d{2}$/, PL: /^\d{10}$/, PT: /^\d{9}$/, RO: /^\d{2,10}$/, SE: /^\d{12}$/, SI: /^\d{8}$/, SK: /^\d{10}$/,
};

/** NL: a legal entity's number passes the eleven test; a sole trader's number since 2020 passes mod 97 over the whole id. */
function nlDigits(body: string): boolean {
  const d = [...body.slice(0, 9)].map(Number);
  const eleven = d.slice(0, 8).reduce((s, x, i) => s + x * (9 - i), 0) % 11 === d[8];
  const whole = [...`NL${body}`].map((c) => (/\d/.test(c) ? c : String(c.charCodeAt(0) - 55))).join("");
  let rest = 0;
  for (const c of whole) rest = (rest * 10 + Number(c)) % 97;
  return eleven || rest === 1;
}
const beDigits = (body: string) => 97 - (Number(body.slice(0, 8)) % 97) === Number(body.slice(8));
/** DE: ISO 7064, MOD 11,10. */
function deDigits(body: string): boolean {
  let p = 10;
  for (const c of body.slice(0, 8)) { const s = (Number(c) + p) % 10; p = ((s === 0 ? 10 : s) * 2) % 11; }
  return (11 - p) % 10 === Number(body[8]);
}
const DIGITS: Readonly<Record<string, (body: string) => boolean>> = { NL: nlDigits, BE: beDigits, DE: deDigits };

export interface VatId { id: string; country: string; ok: boolean; why: "" | "form" | "digits" }

/** A VAT number as written, judged by its form and, for NL, BE and DE, its check digits. */
export function vatId(written: string): VatId {
  const raw = written.toUpperCase().replace(/[\s.-]/g, "");
  // A Dutch number is often printed without its country: 123456789B01.
  const id = /^\d{9}B\d{2}$/.test(raw) ? `NL${raw}` : raw.replace(/^GR/, "EL");
  const country = id.slice(0, 2), form = VAT_FORMS[country];
  if (!form || !form.test(id.slice(2))) return { id, country: form ? country : "", ok: false, why: "form" };
  const digits = DIGITS[country];
  return digits && !digits(id.slice(2)) ? { id, country, ok: false, why: "digits" } : { id, country, ok: true, why: "" };
}

const VAT_LABEL = "(?:btw|b\\.t\\.w\\.|vat|ust|tva|omzetbelasting)[\\s.\\-]*(?:id(?:entificatie)?(?:[\\s.\\-]*(?:nummer|nr|no|number))?|identificatienummer|nummer|nr|no|number|reg(?:istration)?(?:[\\s.\\-]*(?:no|number))?)?[\\s.\\-]*[:#]?\\s*";
const LABELLED_VAT = new RegExp(`\\b${VAT_LABEL}((?:[A-Z]{2}[ .]?)?[A-Z0-9](?:[ .\\-]?[A-Z0-9]){6,13})(?![A-Z0-9])`, "gi");
const BARE_VAT = /\b(NL[ .]?\d{4}[ .]?\d{2}[ .]?\d{3}[ .]?B[ .]?\d{2}|(?:BE[ .]?[01]\d{3}[ .]?\d{3}[ .]?\d{3}|DE[ .]?\d{9}))\b/gi;
/** The customer's own number, printed for a sale without VAT. */
const CUSTOMER = /\b(uw|verlegd|bill to|reverse charged? to|klant|afnemer|your|customer|client|ihre?)\b/i;

export interface VatOn extends VatId { line: number; customer: boolean }
/** Every VAT number a document's lines print, each once, with the line it is on. */
export function vatIdsIn(lines: readonly string[]): VatOn[] {
  const out: VatOn[] = [];
  lines.forEach((l, line) => {
    const add = (written: string, at: number) => {
      const digits = written.replace(/\D/g, "").length;
      const v = vatId(written);
      // "VAT 21% over 1000" and other words after the label are no number: at least seven digits, or its own form.
      if (digits < 7 && !v.ok) return;
      if (!out.some((x) => x.id === v.id || x.id.startsWith(v.id) || v.id.startsWith(x.id))) out.push({ ...v, line, customer: CUSTOMER.test(l.slice(0, at)) });
    };
    for (const m of l.matchAll(BARE_VAT)) add(m[1]!, m.index);
    for (const m of l.matchAll(LABELLED_VAT)) add(m[1]!, m.index);
  });
  return out;
}

export interface KvkOn { no: string; ok: boolean; line: number }
const KVK = /\b(?:kvk|k\.v\.k\.?|kamer van koophandel|handelsregister|chamber of commerce|coc)\b[^\d\n]{0,30}(\d[\d .]{4,16}\d)(?!\d)/gi;
/** Dutch trade register numbers: eight digits (twelve is an establishment's number, printed beside it by some). */
export function kvkIn(lines: readonly string[]): KvkOn[] {
  const out: KvkOn[] = [];
  lines.forEach((l, line) => { for (const m of l.matchAll(KVK)) {
    const no = m[1]!.split(/ {2,}/)[0]!.replace(/\D/g, "");
    if (no.length >= 5 && !out.some((x) => x.no === no)) out.push({ no, ok: no.length === 8 || no.length === 12, line });
  } });
  return out;
}
