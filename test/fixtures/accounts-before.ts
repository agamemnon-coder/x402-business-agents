// How each place found or hid an account at commit d6aa6896 (31 Dec 2026), word for word: test/account-scanner.test.ts holds today's places to it. Nothing here is
// used by Purser, and nothing here changes: what was found then is found now, and what was hidden then is hidden now.
import { withoutSecretForms } from "../../src/lib/secretForms.js";
import { plainDigits } from "../../src/policy/numerals.js";
import { directDebitClaim } from "../../src/policy/directDebit.js";

// src/lib/iban.ts
export const IBAN_LENGTHS: Readonly<Record<string, number>> = {
  AD: 24, AE: 23, AL: 28, AT: 20, AZ: 28, BA: 20, BE: 16, BG: 22, BH: 22, BR: 29, BY: 28, CH: 21, CR: 22, CY: 28, CZ: 24,
  DE: 22, DK: 18, DO: 28, EE: 20, EG: 29, ES: 24, FI: 18, FO: 18, FR: 27, GB: 22, GE: 22, GI: 23, GL: 18, GR: 27, GT: 28,
  HR: 21, HU: 28, IE: 22, IL: 23, IQ: 23, IS: 26, IT: 27, JO: 30, KW: 30, KZ: 20, LB: 28, LC: 32, LI: 21, LT: 20, LU: 20,
  LV: 21, MC: 27, MD: 24, ME: 22, MK: 19, MR: 27, MT: 31, MU: 30, NL: 18, NO: 15, PK: 24, PL: 28, PS: 29, PT: 25, QA: 29,
  RO: 24, RS: 22, SA: 24, SC: 31, SE: 24, SI: 19, SK: 24, SM: 27, ST: 25, SV: 28, TL: 23, TN: 24, TR: 26, UA: 29, VA: 22,
  VG: 24, XK: 20,
};
function ibanValid(iban: string): boolean {
  const s = iban.replace(/\s+/g, "").toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(s)) return false;
  if (IBAN_LENGTHS[s.slice(0, 2)] !== s.length) return false;
  const moved = s.slice(4) + s.slice(0, 4);
  let rest = 0;
  for (const ch of moved) {
    const v = ch >= "A" && ch <= "Z" ? String(ch.charCodeAt(0) - 55) : ch;
    for (const d of v) rest = (rest * 10 + Number(d)) % 97;
  }
  return rest === 1;
}
// src/lib/personalData.ts
const IBAN_SEPARATOR = /[\s.\-_/]/;

const IBAN_START = /(?<![\p{L}\p{N}])[A-Za-z]{2}/gu;

const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;

const FINGERPRINT = /^[0-9A-Fa-f]{4}(?:-[0-9A-Fa-f]{4}){3}$/;

const UUID = /(?<![\p{L}\p{N}])[0-9A-Fa-f]{8}(?:-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}(?![\p{L}\p{N}])/gu;

function ibanSpans(s: string, strict: boolean): { start: number; end: number; flat: string }[] {
  const out: { start: number; end: number; flat: string }[] = [];
  const ids = [...s.matchAll(UUID)].map((u) => [u.index, u.index + u[0].length] as const);
  for (const m of s.matchAll(IBAN_START)) {
    const start = m.index;
    if (out.length && start < out[out.length - 1]!.end) continue;
    if (ids.some(([a, b]) => start >= a && start < b)) continue;
    const len = IBAN_LENGTHS[m[0].toUpperCase()];
    if (!len) continue;
    let flat = "", i = start, end = start;
    while (i < s.length && flat.length < len) {
      const ch = s[i]!;
      if (/[A-Za-z0-9]/.test(ch)) { flat += ch; end = ++i; }
      else if (flat.length >= 2 && IBAN_SEPARATOR.test(ch)) i++;
      else break;
    }
    if (flat.length !== len || (end < s.length && LETTER_OR_DIGIT.test(s[end]!))) continue;
    if (!/^[A-Za-z]{2}\d{2}/.test(flat) || !/(?:\D*\d){6}/.test(flat)) continue;
    if (strict && /[a-z]/.test(flat) && !ibanValid(flat)) continue;
    if (FINGERPRINT.test(s.slice(start, end)) && !ibanValid(flat)) continue;
    out.push({ start, end, flat });
  }
  return out;
}

const replaceIbans = (s: string, strict: boolean, to: (flat: string) => string): string => {
  let out = "", at = 0;
  for (const x of ibanSpans(s, strict)) { out += s.slice(at, x.start) + to(x.flat); at = x.end; }
  return out + s.slice(at);
};

const AT = String.raw`(?:\s*@\s*|\s*\(\s*at\s*\)\s*|\s*\[\s*at\s*\]\s*)`;

const ADDRESS_PART = String.raw`[^\s@()\[\]<>,;]`;

const EMAIL = new RegExp(String.raw`${ADDRESS_PART}+${AT}${ADDRESS_PART}+\.${ADDRESS_PART}+`, "giu");

export const withoutAccountsOrAddresses = (s: string): string => replaceIbans(s.replace(EMAIL, "[e-mail]"), false, () => "[account]");

export const holdsAccountOrAddress = (s: string): boolean => new RegExp(EMAIL.source, "iu").test(s) || ibanSpans(s, false).length > 0;

const lastFour = (account: string) => `…${account.replace(/[^A-Za-z0-9]/g, "").slice(-4)}`;

export const accountsMasked = (s: string): string => replaceIbans(s, true, lastFour);

// src/ap/checkerCore.ts
const OLD_ACCOUNT = /\b(OLD|FORMER|PREVIOUS|CLOSED|NO LONGER|DO NOT USE|ALTE[NRS]?|EHEMALIGE[NRS]?|BISHERIGE[NRS]?|GESCHLOSSEN|AUFGEL(Ö|OE)ST|NICHT MEHR|OUDE?|VORIGE|GESLOTEN|OPGEHEVEN|NIET MEER|ANCIEN(NE)?|FERM(É|E)|ANTIGU[OA]|CERRAD[OA]|VECCHIO|CHIUSO)\b/;

export function ibansIn(text: string, oldOnesToo = false): string[] {
  const out: string[] = [];
  // 19 Nov (after eval v5): as a bank reads it, whatever the script around it: full-width letters and digits as plain
  // ones (NFKC), the digits of other scripts (Arabic-Indic, Devanagari, Thai) as 0 to 9, invisible format characters
  // (zero-width, direction marks) taken out, so "ＴＲ３３ ０００６ …" or an IBAN split by a zero-width space is still an IBAN.
  const lines = plainDigits(text.normalize("NFKC").replace(/\p{Cf}/gu, "")).toUpperCase().split("\n");
  lines.forEach((line, i) => {
    const two = `${line} ${lines[i + 1] ?? ""}`;
    for (const m of line.matchAll(/\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{1,4}){2,8}/g)) {
      const groups = m[0].split(" ");
      for (let n = groups.length; n >= 1; n--) {
        const x = groups.slice(0, n).join("");
        if (x.length < 15 || !ibanValid(x)) continue;
        const from = two.slice(0, m.index).search(/[^.;]*$/);
        const to = m.index! + m[0].length + Math.max(0, two.slice(m.index! + m[0].length).search(/[.;]|$/));
        if (oldOnesToo || !OLD_ACCOUNT.test(two.slice(from, to))) out.push(x);
        break;
      }
    }
  });
  return [...new Set(out)];
}

// src/ap/accountPrinted.ts
const GAP = "[ \\t.\\u00b7-]?";

const LABELLED = new RegExp(`IBAN(?:[ \\t-]*(?:nummer|number|nr\\.?|no\\.?)(?![A-Za-z]))?(?:[ \\t]*\\([^()\\n]{1,20}\\))?[ \\t]*[:=]?[ \\t]*(?:\\r?\\n[ \\t]*)?([A-Z]{2}\\d{2}(?:${GAP}[A-Z0-9]){10,30})`, "i");

const START = /(?<![A-Za-z0-9])[A-Z]{2}[ \t]?\d{2}(?=[ \t.\u00b7-]*[A-Z0-9])/gi;

const THEIR_OWN = /(?:van|from|von) (?:uw|your|ihrem|je) (?:bank)?(?:rekening|account|konto)/i;

const bare = (s: string): string => s.replace(/[\s.\u00b7-]+/g, "").toUpperCase();

const cut = (run: string): string => { const len = IBAN_LENGTHS[run.slice(0, 2)]; return len && run.length >= len ? run.slice(0, len) : run; };

export function accountsPrinted(text: string): string[] {
  const found = new Set<string>();
  for (const m of text.matchAll(START)) {
    const len = IBAN_LENGTHS[bare(m[0]).slice(0, 2)];
    if (!len) continue;
    let run = "", i = m.index, gap = 0;
    for (; i < text.length && run.length < len; i++) {
      const ch = text[i]!;
      if (/[A-Za-z0-9]/.test(ch)) { run += ch.toUpperCase(); gap = 0; } else if (/[ \t.\u00b7-]/.test(ch) && ++gap <= 3) continue; else break;
    }
    // It ends where the account ends: a longer run of letters and digits is another number.
    if (run.length === len && !/[A-Za-z0-9]/.test(text[i] ?? "") && ibanValid(run)) found.add(run);
  }
  return [...found];
}

export function accountToPay(text: string): string {
  const m = LABELLED.exec(text);
  if (m) return cut(bare(m[1]!));
  const all = accountsPrinted(text);
  return all.length === 1 && !THEIR_OWN.test(text) && !directDebitClaim(text) ? all[0]! : "";
}

// src/negotiate/rails.ts
const IBAN_IN_TEXT = /\b[A-Z]{2}\d{2}(?:[A-Z0-9]{11,30}|(?: [A-Z0-9]{1,4}){3,8})\b/g;

const normIban = (s: string): string => s.replace(/[\s\u00a0\u2007\u202f-]+/g, "").toUpperCase();

export function foreignIbans(text: string, onFile: string): string[] {
  const found = (text.match(IBAN_IN_TEXT) ?? []).map(normIban).filter((x) => x.length >= 15 && x.length <= 34);
  return [...new Set(found.filter((x) => x !== onFile))];
}

// src/policy/paymentTalk.ts
export const IBAN_LIKE = /\b[A-Z]{2}\d{2}(?:\s?[A-Z0-9]{2,4}){3,8}\b/u;

// src/autonomy/bus.ts
function checksOut(raw: string): boolean {
  const s = raw.replace(/[\s.-]/g, "").toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(s)) return false;
  const digits = (s.slice(4) + s.slice(0, 4)).replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
  let r = 0;
  for (const d of digits) r = (r * 10 + Number(d)) % 97;
  return r === 1;
}

export function withholdPaymentDetails(text: string): { text: string; withheld: string[] } {
  const withheld: string[] = [];
  const t = text.replace(/\p{Cf}/gu, "").replace(/[\uFF10-\uFF19\uFF21-\uFF3A\uFF41-\uFF5A]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/0x[0-9a-f]{40,63}(?![0-9a-f])/gi, (a) => { withheld.push(a.toLowerCase()); return `${a.slice(0, 6)}…${a.slice(-4)} [address withheld by code]`; })
    .replace(/(?<![0-9a-z])[0-9a-f]{40}(?![0-9a-f])/gi, (a) => { withheld.push(`0x${a.toLowerCase()}`); return `${a.slice(0, 4)}…${a.slice(-4)} [address withheld by code]`; })
    .replace(/\b[A-Z]{2}\d{2}(?:[ .-]?[A-Z0-9]){11,34}/gi, (m) => {
      // The longest prefix that is a valid IBAN (a word may follow it); none: the text stays as written.
      for (let end = m.length; end >= 15; end--) {
        const head = m.slice(0, end);
        if (/[ .-]$/.test(head) || !checksOut(head)) continue;
        withheld.push(head.replace(/[\s.-]/g, "").toUpperCase());
        return `${head.slice(0, 4)}… [IBAN withheld by code]${m.slice(end)}`;
      }
      return m;
    });
  return { text: t, withheld };
}

// src/engine/events.ts
export function masked(v: unknown, max: number): string | undefined {
  if (typeof v !== "string") return undefined;
  const last4 = (m: string) => `****${m.replace(/[^A-Za-z0-9]/g, "").slice(-4)}`;
  // Separators as people and PDFs write them: spaces (also non-breaking or doubled), hyphens, dots.
  const digits = (m: string) => (m.match(/\d/g) ?? []).length, iban = (m: string) => (digits(m) >= 9 ? last4(m) : m);
  const out = v
    // An IBAN with letters among its digits (28 Dec 2026: Italy, San Marino, Malta, France), written whole, or in groups of four.
    .replace(/\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/gi, iban)
    .replace(/\b[A-Z]{2}\d{2}(?:[\s.-]{1,3}[A-Z0-9]{4}){2,7}(?:[\s.-]{1,3}[A-Z0-9]{1,3})?\b/gi, iban)
    // An IBAN: country, check digits, an optional four-letter bank code, then digits (never running on into a word).
    .replace(/\b[A-Z]{2}\d{2}[\s.-]*(?:[A-Z]{4}[\s.-]*)?\d(?:[\s.-]*\d){6,29}\b/gi, last4)
    // An account number: 8 or more digits; a date (2026-11-16, 16.11.2026, 16-11-2026) is not one.
    // An invoice number's digits (BTX-2026-21-87668997, right after letters and a dash or slash) are not one either
    // (jury run, 15 Nov: the Checker's line read "BTX-****8997").
    .replace(/\b\d(?:[\s.-]*\d){7,}\b/g, (m, at: number, all: string) => (/^(\d{4}-\d{2}-\d{2}|\d{2}[.-]\d{2}[.-]\d{4})$/.test(m) || /[A-Za-z][-/]$/.test(all.slice(Math.max(0, at - 2), at)) ? m : last4(m)))
    .replace(/\bsk-[A-Za-z0-9_-]{8,}/g, "[redacted]")
    .replace(/\b(Bearer)\s+\S+/gi, "$1 [redacted]");
  if (out.length <= max) return out;
  // Cut at the last word boundary that fits, never inside a word (try-fixes, 13 Nov: quotes ended mid-word).
  const cut = out.slice(0, max - 1);
  const space = cut.search(/\s\S*$/);
  return `${(space > max / 2 ? cut.slice(0, space) : cut).replace(/[\s.,;:]+$/, "")}…`;
}

// cloud/src/log.ts
const LOG_IBAN = /\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]){11,30}\b/g;

const TOKEN = /\b(?:pck|pcs|whsec)_[A-Za-z0-9_-]{6,}|\bpc[a-z]\.[A-Za-z0-9_-]{6,}(?:\.[A-Za-z0-9_-]+)?|Bearer\s+\S+/g;

const LOG_EMAIL = /\b[A-Za-z0-9._%+-]+(?:@|\s*[([]\s*at\s*[)\]]\s*)([A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/gi;

const PHONE = /(?<![\w+])\+\d(?:[\s().-]{0,2}\d){7,14}(?!\d)|(?<![\w.,/-])0\d(?:[\s-]?\d){8}(?![\w.,])/g;

const last4 = (s: string) => `…${s.replace(/\s+/g, "").slice(-4)}`;

export function redact(s: string): string {
  const cut = withoutSecretForms(s.replace(TOKEN, "[redacted]"));
  return accountsMasked(cut.replace(LOG_IBAN, (m) => last4(m))).replace(LOG_EMAIL, (_m, domain: string) => `…@${domain}`).replace(PHONE, "[phone]");
}

// src/lib/securityEvents.ts
const SECRET_TEXT = /\b(?:pck|pcs|pak|whsec)_[A-Za-z0-9_-]{6,}|\bpc[a-z]\.[A-Za-z0-9_-]{6,}(?:\.[A-Za-z0-9_-]+)?|Bearer\s+\S+|\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b|\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]){11,30}\b/g;

export const securityNote = (v: string): string => v.replace(SECRET_TEXT, "[redacted]").slice(0, 120);
// src/airwallex/apiTrail.ts
export function trail(s: string): string {
  return s
    .replace(/\beyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{10,}\b/g, "[token removed]")
    .replace(/\b(?:sk|pk|api|key)_[A-Za-z0-9]{12,}\b/g, "[key removed]")
    .replace(/\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/g, "[account removed]")
    .replace(/\b(?:\d[ -]?){13,19}\b/g, (m) => (m.replace(/\D/g, "").length >= 13 ? "[number removed]" : m));
}

// src/erp/connector.ts
export const erpBody = (body: string): string => body
  .replace(/([A-Z]{2}\d{2}[A-Z0-9]{10,30})/g, (iban) => `${iban.slice(0, 4)}…${iban.slice(-4)}`);
// src/finder/facts.ts
const LABELLED_ACCOUNT = /\b(?:iban|bic|swift|rek(?:ening)?\.?(?:\s?(?:nummer|nr|no))?|bank\p{L}*|account(?:\s?(?:number|no|nr))?|konto\p{L}*|acct|sort\s?code|routing(?:\s?number)?)\b[^\d\n]{0,24}(\d(?:[ .-]?\d){6,})/giu;

export function withoutAccounts(printed: string): string {
  // First as a reader sees it: a number broken by letters nobody sees, or in other digits, is that number.
  const line = printed.replace(/[\p{Cc}\p{Cf}]/gu, "").replace(/\p{Zs}/gu, " ").replace(/[\uff01-\uff5e]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
  return accountsMasked(line).replace(/…[0-9A-Z]{4}\b/gi, "…")
    .replace(/\b[A-Z]{2}\d{2}(?:[A-Z0-9]{11,30}|(?:[ .-][A-Z0-9]{4}){2,7}(?:[ .-][A-Z0-9]{1,4})?)\b/gi, (m) => ((m.match(/\d/g) ?? []).length >= 10 ? "…" : m))
    .replace(LABELLED_ACCOUNT, (m, no: string) => (/^(?:\d{1,2}[ .-]\d{1,2}[ .-]\d{4}|\d{4}-\d{2}-\d{2})/.test(no) ? m : m.slice(0, m.length - no.length) + "…"))
    .replace(/\b\d{2}\.\d{2}\.\d{2}\.\d{3}\b|(?<![\d.,])\d{9,}(?!\d|[.,]\d)/g, "…")
    .replace(/[^\s@]{1,80}@[^\s@]{1,80}/g, "…").replace(/\b(?:https?:\/\/|www\.)\S+/gi, "…")
    .replace(/(?<![\d.,])(?:\+\d|00\d)\d?(?:[ ()-]{0,3}\d){7,12}(?!\d|[.,]\d)/g, "…").replace(/\b(?:tel|telefoon|phone|mobiel|telefon)\b[^\d\n]{0,6}\d(?:[ ()-]{0,3}\d){7,12}/gi, "…");
}

// src/lib/pushPayload.ts
const PUSH_IBAN = /\b[A-Z]{2}\d{2}(?:\s?[A-Z0-9]){11,30}\b/;

export const pushHolds = (text: string): boolean => PUSH_IBAN.test(text) || PUSH_IBAN.test(text.replace(/\s+/g, ""));
// src/hub/runs.ts, src/breach/cases.ts, cloud/src/copiesElsewhere.ts
export const hubHolds = (text: string): boolean => /\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/.test(text);
export const noteHolds = (text: string): boolean => /\b[A-Za-z]{2}\d{2}(?:[ ]?[A-Za-z0-9]){11,30}\b/.test(text);
export const proofHolds = (s: string): boolean => holdsAccountOrAddress(s) || /\b[A-Z]{2}\d{2}[A-Z0-9 ]{10,}/.test(s);
// src/policy/printedContacts.ts
export function withoutIbans(text: string, printed = false): string {
  // One entry per UTF-16 unit, as the pattern and the positions below count: an emoji is two of them, so a list of
  // whole characters would blank what stands after the IBAN and leave the IBAN (the review of 22 Dec 2026).
  const out = text.split("");
  const start = /(?<![A-Za-z0-9])[A-Za-z]{2}\d{2}/g;
  for (let m = start.exec(text); m; m = start.exec(text)) {
    const len = IBAN_LENGTHS[m[0].slice(0, 2).toUpperCase()];
    if (!len) continue;
    let i = m.index;
    let got = "";
    while (i < text.length && got.length < len) {
      const ch = text[i]!;
      if (/[A-Za-z0-9]/.test(ch)) { got += ch; i++; continue; }
      // One space between groups, and only between two characters of the account.
      if (ch === " " && got.length > 0 && /[A-Za-z0-9]/.test(text[i + 1] ?? "")) { i++; continue; }
      break;
    }
    if (got.length !== len || !ibanValid(got)) continue;
    if (printed && !asPrinted(text.slice(m.index, i))) continue;
    for (let k = m.index; k < i; k++) out[k] = " ";
    start.lastIndex = i;
  }
  return out.join("");
}

const DIGITS_ONLY = new Set(["AT", "BE", "CZ", "DE", "DK", "EE", "ES", "FI", "HR", "HU", "IS", "LT", "NO", "PL", "PT", "RS", "SE", "SI", "SK"]);

const asPrinted = (iban: string): boolean => {
  const groups = iban.split(" ");
  return groups.every((g, i) => (i < groups.length - 1 ? g.length === 4 : groups.length === 1 || g.length <= 4)) && (!DIGITS_ONLY.has(iban.slice(0, 2).toUpperCase()) || !/[A-Za-z]/.test(iban.slice(2)));
};

