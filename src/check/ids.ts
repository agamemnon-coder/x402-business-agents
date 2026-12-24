// The free invoice check (/check, /nl/factuur-check): the forms of the numbers a company is known by. Pure code, no
// register is asked: a number of the right form can still be nobody's, or somebody else's. The page says so.

/** The form of a VAT number after its country: the EU VAT area and Northern Ireland (VIES), Great Britain, Switzerland and Norway. */
const VAT_FORMS: Readonly<Record<string, RegExp>> = {
  AT: /^U\d{8}$/, BE: /^[01]\d{9}$/, BG: /^\d{9,10}$/, CY: /^\d{8}[A-Z]$/, CZ: /^\d{8,10}$/, DE: /^\d{9}$/, DK: /^\d{8}$/, EE: /^\d{9}$/,
  EL: /^\d{9}$/, ES: /^[A-Z0-9]\d{7}[A-Z0-9]$/, FI: /^\d{8}$/, FR: /^[A-HJ-NP-Z0-9]{2}\d{9}$/, HR: /^\d{11}$/, HU: /^\d{8}$/,
  IE: /^(\d{7}[A-W][A-I]?|\d[A-Z+*]\d{5}[A-W])$/, IT: /^\d{11}$/, LT: /^(\d{9}|\d{12})$/, LU: /^\d{8}$/, LV: /^\d{11}$/, MT: /^\d{8}$/,
  NL: /^\d{9}B\d{2}$/, PL: /^\d{10}$/, PT: /^\d{9}$/, RO: /^\d{2,10}$/, SE: /^\d{12}$/, SI: /^\d{8}$/, SK: /^\d{10}$/,
  GB: /^(\d{9}|\d{12}|GD\d{3}|HA\d{3})$/, XI: /^(\d{9}|\d{12}|GD\d{3}|HA\d{3})$/, CH: /^E\d{9}(MWST|TVA|IVA)?$/, NO: /^\d{9}(MVA)?$/,
};
/** Not in VIES: the page sends the reader to the country's own register. */
const OWN_REGISTER = new Set(["GB", "CH", "NO"]);
export const inVies = (country: string): boolean => country in VAT_FORMS && !OWN_REGISTER.has(country);

const weighed = (s: string, w: readonly number[]) => w.reduce((t, x, i) => t + x * Number(s[i]), 0);
/** The Luhn sum over all digits, the check digit last. */
const luhn = (s: string) => [...s].reverse().reduce((t, c, i) => { const d = Number(c) * (i % 2 ? 2 : 1); return t + (d > 9 ? d - 9 : d); }, 0) % 10 === 0;
/** NL: a legal entity's number passes the eleven test; a sole trader's number since 2020 passes mod 97 over the whole id. */
function nlDigits(body: string): boolean {
  const eleven = weighed(body, [9, 8, 7, 6, 5, 4, 3, 2]) % 11 === Number(body[8]);
  const whole = [...`NL${body}`].map((c) => (/\d/.test(c) ? c : String(c.charCodeAt(0) - 55))).join("");
  let rest = 0;
  for (const c of whole) rest = (rest * 10 + Number(c)) % 97;
  return eleven || rest === 1;
}
/** DE: ISO 7064, MOD 11,10. */
function deDigits(body: string): boolean {
  let p = 10;
  for (const c of body.slice(0, 8)) { const s = (Number(c) + p) % 10; p = ((s === 0 ? 10 : s) * 2) % 11; }
  return (11 - p) % 10 === Number(body[8]);
}
function gbDigits(body: string): boolean {
  if (!/^\d/.test(body)) return true;
  const s = weighed(body, [8, 7, 6, 5, 4, 3, 2]) + Number(body.slice(7, 9));
  return s % 97 === 0 || (s + 55) % 97 === 0;
}
/** Each country's own rule, where it is public and has no exceptions this file would have to guess. */
const DIGITS: Readonly<Record<string, (body: string) => boolean>> = {
  NL: nlDigits, DE: deDigits, GB: gbDigits, XI: gbDigits, IT: luhn,
  BE: (b) => 97 - (Number(b.slice(0, 8)) % 97) === Number(b.slice(8)),
  // FR: the older numbers' key is two figures; a key with a letter has another rule and is not judged.
  FR: (b) => !/^\d{11}$/.test(b) || (Number(b.slice(2)) * 100 + 12) % 97 === Number(b.slice(0, 2)),
  AT: (b) => { const d = b.slice(1), s = [...d.slice(0, 7)].reduce((t, c, i) => { const x = Number(c) * (i % 2 ? 2 : 1); return t + (x > 9 ? x - 9 : x); }, 0); return (96 - s) % 10 === Number(d[7]); },
  DK: (b) => weighed(b, [2, 7, 6, 5, 4, 3, 2, 1]) % 11 === 0,
  LU: (b) => Number(b.slice(0, 6)) % 89 === Number(b.slice(6)),
  PL: (b) => weighed(b, [6, 5, 7, 2, 3, 4, 5, 6, 7]) % 11 === Number(b[9]),
  PT: (b) => { const r = 11 - (weighed(b, [9, 8, 7, 6, 5, 4, 3, 2]) % 11); return (r > 9 ? 0 : r) === Number(b[8]); },
  FI: (b) => { const r = weighed(b, [7, 9, 10, 5, 8, 4, 2]) % 11; return r !== 1 && (r ? 11 - r : 0) === Number(b[7]); },
  SE: (b) => luhn(b.slice(0, 10)),
  CH: (b) => { const r = 11 - (weighed(b.slice(1), [5, 4, 3, 2, 7, 6, 5, 4]) % 11); return r !== 10 && (r === 11 ? 0 : r) === Number(b[9]); },
  NO: (b) => { const r = 11 - (weighed(b, [3, 2, 7, 6, 5, 4, 3, 2]) % 11); return r !== 10 && (r === 11 ? 0 : r) === Number(b[8]); },
};
/** The countries whose digits are checked, as the page says them. */
export const DIGIT_COUNTRIES: readonly string[] = Object.keys(DIGITS).filter((c) => c !== "XI");

export interface VatId { id: string; country: string; ok: boolean; why: "" | "form" | "digits" }

/** A VAT number as written, judged by its form and its check digits where its country's rule is known. A country whose form is not known here gets no verdict. */
export function vatId(written: string): VatId {
  const raw = written.toUpperCase().replace(/[\s./-]/g, "");
  // A Dutch number is often printed without its country: 123456789B01.
  const id = /^\d+B\d{2}$/.test(raw) ? `NL${raw}` : raw.replace(/^GR/, "EL");
  const country = id.slice(0, 2), form = VAT_FORMS[country];
  if (!form) return { id, country: "", ok: true, why: "" };
  if (!form.test(id.slice(2))) return { id, country, ok: false, why: "form" };
  const digits = DIGITS[country];
  return digits && !digits(id.slice(2)) ? { id, country, ok: false, why: "digits" } : { id, country, ok: true, why: "" };
}
/** Whether this, whole, has the form of a VAT number of a country known here. */
export const vatShaped = (token: string): boolean => { const v = vatId(token); return !!v.country && v.why !== "form"; };

const VAT_LABEL = "(?:nif[\\s.\\-]*iva|umsatzsteuer|btw|b\\.t\\.w\\.|vat|ust|mwst|uid|t\\.?v\\.?a\\.?|(?:partita|p\\.?)\\s?i\\.?v\\.?a\\.?|iva|nif|cif|nip|cvr|di[čc]|moms(?:reg)?|omzetbelasting)[\\s.\\-]*(?:id(?:entificatie)?(?:[\\s.\\-]*(?:nummer|nr|no|number))?|identificatienummer|ue|eu|intracom(?:munautaire)?|intra(?:communautaire|comunitario)?|nummer|nr|no|n[°º]|number|reg(?:istration)?(?:[\\s.\\-]*(?:no|nr|number))?)?[\\s.\\-]*[:#]?\\s*";
const LABELLED_VAT = new RegExp(`(?<![\\p{L}\\p{N}])${VAT_LABEL}((?:[A-Z]{2,3}[ .\\-]?)?[A-Z0-9](?:[ .\\-]?[A-Z0-9]){6,17})(?![A-Z0-9])`, "giu");
const VAT_WORD = /(?<!\p{L})(?:btw|vat|ust|mwst|umsatzsteuer|t\.?v\.?a|iva|nif|nip|cvr|moms|mva)(?!\p{L})/iu;
const BARE_VAT = /\b(NL[ .]?\d{4}[ .]?\d{2}[ .]?\d{3}[ .]?B[ .]?\d{2}|(?:BE[ .]?[01]\d{3}[ .]?\d{3}[ .]?\d{3}|DE[ .]?\d{3}[ .]?\d{3}[ .]?\d{3}|CHE[ -]?\d{3}\.?\d{3}\.?\d{3}|(?:IT|FR|PL|LU|PT|FI|SE|DK|GB)[A-Z0-9]{8,12}|ATU\d{8}|NO ?\d{3} ?\d{3} ?\d{3} ?MVA))\b/gi;
/** The customer's own number, printed for a sale without VAT. */
const CUSTOMER = /(?<!\p{L})(?:uw|jouw|verlegd|bill to|reverse charged? to|klant|afnemer|your|customer|client|cliente|ihre?|kunde|kunden|votre|acheteur|destinataire|su|nabywc\p{L}*|acquirente|comprador|adquirente|k[øo]ber\p{L}*|k[öo]par\p{L}*|deres)(?!\p{L})/iu;

/** The number at the start of what follows a label: as many of its groups as make a VAT number, or the groups with a figure in them. */
function numberIn(run: string): string {
  const groups = run.split(/(?<=[^ ])(?= )/);
  const cuts = groups.map((_, i) => groups.slice(0, i + 1).join("")).reverse();
  return cuts.find((c) => { const v = vatId(c); return !!v.country && v.ok; }) ?? cuts.find(vatShaped) ?? groups.filter((g, i) => i === 0 || /\d/.test(g)).join("");
}

/** A number printed without its country's letters, after the word only that country uses for it. */
function national(label: string, run: string): string {
  const n = run.toUpperCase().replace(/[\s./-]/g, "");
  const country = /nip/i.test(label) && /^\d{10}$/.test(n) ? "PL" : /p(?:artita|\.)?\s?\.?i\.?v\.?a/i.test(label) && /^\d{11}$/.test(n) ? "IT" : /cif|nif/i.test(label) && /^[A-Z]\d{7}[A-Z0-9]$/.test(n) ? "ES" : /nif/i.test(label) && /^\d{9}$/.test(n) ? "PT" : /btw|t\.?v\.?a/i.test(label) && /^[01]\d{9}$/.test(n) ? "BE" : /cvr/i.test(label) && /^\d{8}$/.test(n) ? "DK" : "";
  return country + run;
}

export interface VatOn extends VatId { line: number; customer: boolean }
/** Every VAT number a document's lines print, each once, with the line it is on. */
export function vatIdsIn(lines: readonly string[]): VatOn[] {
  const out: VatOn[] = [];
  lines.forEach((l, line) => {
    const add = (written: string, at: number, bare = false) => {
      const digits = written.replace(/\D/g, "").length;
      const v = vatId(written);
      // "VAT 21% over 1000" and other words after the label are no number: at least seven digits, or its own form.
      if (digits < 7 && !(v.country && v.ok)) return;
      // Without a label only what passes as a whole is one; the Dutch, Belgian and German form is plain enough by itself.
      if (bare && !v.ok && !/^(NL|BE|DE)/.test(v.id)) return;
      const customer = CUSTOMER.test(l.slice(Math.max(0, at - 200), at)), known = out.find((x) => x.id === v.id);
      // Said once to be the customer's, it is the customer's everywhere.
      if (known && customer) known.customer = true;
      if (!out.some((x) => x.id === v.id || x.id.startsWith(v.id) || v.id.startsWith(x.id) || x.id.endsWith(v.id))) out.push({ ...v, line, customer });
    };
    for (const m of l.matchAll(BARE_VAT)) add(m[1]!, m.index, true);
    for (const m of l.matchAll(LABELLED_VAT)) { const n = numberIn(m[1]!); add(national(m[0].slice(0, m[0].length - m[1]!.length), n), m.index); }
  });
  // None read: a number under or beside its label, in a country's letters, is one also when its form is wrong.
  if (!out.some((v) => !v.customer && v.country)) lines.forEach((l, line) => {
    if (!VAT_WORD.test(`${lines[line - 1] ?? ""} ${l}`) || CUSTOMER.test(l)) return;
    for (const m of l.matchAll(/(?<![A-Z0-9])([A-Z]{2})[A-Z0-9]{0,2}\d{6,10}[A-Z0-9]{0,3}(?![A-Z0-9])/g)) { const v = vatId(m[0]); if (inVies(m[1]!) && !out.some((x) => x.id === v.id)) out.push({ ...v, line, customer: false }); }
  });
  return out;
}

export interface KvkOn { no: string; ok: boolean; line: number }
const KVK = /\b(?:kvk|k\.v\.k\.?|kamer van koophandel|chamber of commerce|coc)\b[^\d\n]{0,30}(\d[\d .]{4,16}\d)(?!\d)/gi;
/** Dutch trade register numbers: eight digits (twelve is an establishment's number, printed beside it by some). */
export function kvkIn(lines: readonly string[]): KvkOn[] {
  const out: KvkOn[] = [];
  lines.forEach((l, line) => { for (const m of l.matchAll(KVK)) {
    const no = m[1]!.split(/ {2,}/)[0]!.replace(/\D/g, "");
    if (no.length >= 5 && !out.some((x) => x.no === no)) out.push({ no, ok: no.length === 8 || no.length === 12, line });
  } });
  return out;
}
