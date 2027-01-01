// The patterns that read a text from outside read a long one in one pass (1 Jan 2027): a text of eight times the length takes about eight times as long, and what is found is
// what was found. Each is held to the pattern it was, over made-up texts, and to its time on long texts without what it looks for.
import { describe, expect, it } from "vitest";
import { accountsPrinted } from "../src/ap/accountPrinted.js";
import { ibansIn } from "../src/policy/accountsNamed.js";
import { noLinks } from "../cloud/src/alertWords.js";
import { redact } from "../cloud/src/log.js";
import { scrubText } from "../src/airi/client.js";
import { personalIn } from "../src/breach/cases.js";
import { ideaRefusal, questionsIn } from "../src/company/support.js";
import { inert } from "../src/lib/inert.js";
import { invoiceKey, namedInvoiceNos, referenceTokens, unknownInvoiceWord } from "../src/lib/invoiceKey.js";
import { ungrouped } from "../src/lib/iban.js";
import { ACCOUNTS, EMAIL, hideAccounts, holdsAccountOrAddress, withoutAccountsOrAddresses } from "../src/lib/personalData.js";
import { cleanDetail, secretsAt } from "../src/lib/securityEvents.js";
import { withoutSecretForms } from "../src/lib/secretForms.js";
import { withoutLink } from "../worker/src/requestLine.js";

// As they were, word for word.
const PART = String.raw`[^\s@()\[\]<>,;]`, WAS = {
  breach: /[^\s@]+@[^\s@]+\.[^\s@]{2,}/, payer: new RegExp(String.raw`${PART}+(?:\s*@\s*|\s*\(\s*at\s*\)\s*|\s*\[\s*at\s*\]\s*)${PART}+\.${PART}+`, "giu"),
  log: /\b[A-Za-z0-9._%+-]+(?:@|\s*[([]\s*at\s*[)\]]\s*)([A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/gi,
  secret: /\b(?:pck|pcs|pak|whsec)_[A-Za-z0-9_-]{6,}|\bpc[a-z]\.[A-Za-z0-9_-]{6,}(?:\.[A-Za-z0-9_-]+)?|Bearer\s+\S+|\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
};
const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const wasNoLinks = (s: string): string => s.replace(/\b(?:https?|ftp):\/\/\S+/gi, "(link removed)").replace(/\bwww\.\S+/gi, "(link removed)").replace(/\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, "(link removed)")
  .replace(/(?<![\p{L}\p{M}\p{N}])(?:[\p{L}\p{N}](?:[\p{L}\p{M}\p{N}-]{0,61}[\p{L}\p{M}\p{N}])?\.)+\p{L}[\p{L}\p{M}]{1,23}(?![\p{L}\p{M}\p{N}])(?:\/\S*)?/gu, "(link removed)");
const wasInert = (raw: string, max = 80): string => clip(raw.replace(/[\p{Cc}\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/gu, " ").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1 (link removed)").replace(/\b(?:https?|ftp|mailto|slack|tel):\/*[^\s<>|)\]]+/gi, "(link removed)")
  .replace(/\bwww\.[^\s<>|)\]]+/gi, "(link removed)").replace(/\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, "(link removed)").replace(/\b(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}\b(?:\/[^\s<>|)\]]*)?/gi, "(link removed)")
  .replace(/[<>*_~`|[\]!\\]/g, " ").replace(/@/g, "＠").replace(/\s+/g, " ").trim(), max);
/** As it was but for its pattern of an address. */
function wasRedact(s: string): string {
  const cut = withoutSecretForms(s.replace(/\b(?:pck|pcs|whsec)_[A-Za-z0-9_-]{6,}|\bpc[a-z]\.[A-Za-z0-9_-]{6,}(?:\.[A-Za-z0-9_-]+)?|Bearer\s+\S+/g, "[redacted]")), phone = /(?<![\w+])\+\d(?:[\s().-]{0,2}\d){7,14}(?!\d)|(?<![\w.,/-])0\d(?:[\s-]?\d){8}(?![\w.,])/g;
  const mails = /@|[([]\s*at\s*[)\]]/i.test(cut), shown = (w: string): string => { const mail = mails ? [...w.matchAll(WAS.log)].at(-1) : undefined; return mail && w.endsWith(mail[0]) ? `…@${mail[1]!}` : `…${ungrouped(w).slice(-4)}`; };
  const out = hideAccounts(cut, shown, [/\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]){11,30}\b/g, ACCOUNTS, ...(mails ? [WAS.log] : [])], "capitals", phone);
  return (mails ? out.replace(WAS.log, (_m, domain: string) => `…@${domain}`) : out).replace(phone, "[phone]");
}
const wasScrubMail = (s: string): string => s.replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, "[email]"), wasPath = (p: string): string => p.replace(/^\/pilot\/r\/.+$/s, "/pilot/r/{link}").replace(/[A-Za-z0-9_-]{16,}\.\d{6,}\.[A-Za-z0-9_-]{16,}/g, "{link}");
const wasKey = (s: string): string => s.normalize("NFKC").replace(/\p{Cf}/gu, "").toUpperCase().replace(/\s*[‐-―−﹘﹣－-]\s*/g, "-").replace(/\s+/g, "");
const wasAsk = (q: string): boolean => /\S+@\S+|https?:|www\.|\b[A-Z]{2}\d{2}[A-Z0-9 ]{10,}|\d{4,}/i.test(q), wasWithoutMail = (s: string): string => s.replace(/https?:\/\/\S+|\S+@\S+/g, " ");

let seed = 1;
const rnd = (): number => { seed = (seed + 0x6d2b79f5) >>> 0; let t = Math.imul(seed ^ (seed >>> 15), seed | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
/** Addresses, links and what is nearly one, at the start, the end, glued to each other, with plus, dots, dashes and letters of other scripts, or none at all. */
const PIECES = ["jan@x.test", "Jan.de+vries@mail-1.x.test", "a@b", "a@b.c", "a@b.co", "@", "@@", "a@", "@b.co", ".", "..", "-", "--", "+", "_", "%", "é@müller.test", "信@例.test", "x y", " ", "  ", "\n", "\t", "(at)", " [at] ", " ( at ) ", "(", ")", "[", "]", "](", "[x](y)", "[a](", "<", ">", ",", ";", "/", "/a/b?c=1", ":", "https://", "https://x.test/a", "http://a@b.co", "www.", "www.x.test", "mailto:", "x.test", "x.y.test/a", "a-.b.nl", "-a.nl", `${"l".repeat(63)}.nl`, `${"l".repeat(64)}.nl`, `${"k-".repeat(35)}x.nl`, "a..b.com",
  "Bearer ", "Bearer abc", "pck_abcdef12", "pcs.abcdefgh.ijk", "abcdefghijklmnop", "ABCDEFGH-IJKLMNO_P", ".1234567", ".12345.", "12345", "9", "NW-10", "NW \u2013 11", " - ", "\u2014", "\u00a0", "\u200b", "a", "b", "test", "com", "\u{1f600}", "\u0301", "/pilot/r/"];
const text = (): string => { let s = ""; for (let n = Math.floor(rnd() * 9); n >= 0; n--) s += pick(PIECES) + (rnd() < .25 ? pick([" ", ".", "@", "-"]) : ""); return s; };
/** What a pattern finds, and where. */
const all = (re: RegExp, s: string): [number, string][] => [...s.matchAll(re)].map((m) => [m.index, m[0]]);

const SAME: Record<string, [now: (s: string) => unknown, was: (s: string) => unknown]> = {
  "a breach's note": [(s) => personalIn(s) === "email", (s) => WAS.breach.test(s)],
  "a payer's text": [(s) => all(EMAIL, s), (s) => all(WAS.payer, s)],
  "a payer's text, whether it has one": [(s) => holdsAccountOrAddress(s), (s) => new RegExp(WAS.payer.source, "iu").test(s)],
  "the cloud's log": [(s) => redact(s), wasRedact],
  "a security event": [(s) => secretsAt(s).map((x) => [x.start, s.slice(x.start, x.end)]), (s) => all(WAS.secret, s)],
  "the trail of a checkout": [(s) => scrubText(s.replace(/\d/g, "d")).slice(0, 300), (s) => wasScrubMail(s.replace(/\d/g, "d").replace(/https?:\/\/\S+/gi, "[link]")).replace(/\p{Cc}+/gu, " ").slice(0, 300)],
  "a message's words": [(s) => noLinks(s), wasNoLinks], "a message's words, in one line": [(s) => inert(s, 500), (s) => wasInert(s, 500)], "a path": [withoutLink, wasPath], "an invoice number": [invoiceKey, wasKey],
  "an idea for the site": [(s) => ideaRefusal(s, []) !== null, wasAsk], "a question by mail": [(s) => questionsIn(s.replace(/>/g, "?")), (s) => questionsIn(wasWithoutMail(s.replace(/>/g, "?")))],
};

const ON_FILE = ["NW-10", "NW-11", "NW/7", "NW/7/2", "NW/2026/7", "A/1", "7/2", "INV-9", "nw-r 101", "X", ""];
/** As it was: every run of every word, one after the other. */
const wasWords = (reference: string): string[][] => reference.normalize("NFKC").replace(/\p{Cf}/gu, "").toUpperCase().replace(/\s*[‐-―−﹘﹣－-]\s*/g, "-").split(/[^\p{L}\p{N}/-]+/u).map((t) => t.replace(/^[-/]+|[-/]+$/g, "")).filter(Boolean).map((w) => {
  const out = new Set<string>([w]), parts = w.split("/").map((t) => t.replace(/^-+|-+$/g, "")).filter(Boolean); for (let i = 0; i < parts.length; i++) for (let j = i + 1; j <= parts.length; j++) out.add(parts.slice(i, j).join("/")); return [...out];
});
const wasNamed = (reference: string, nos: readonly string[]): string[] => {
  const perWord = wasWords(reference), found = nos.filter((no) => perWord.some((w) => w.includes(invoiceKey(no)))), within = (a: string, b: string): boolean => a !== b && `/${b}/`.includes(`/${a}/`);
  const partOnly = (k: string): boolean => perWord.filter((w) => w.includes(k)).every((w) => found.some((o) => within(k, invoiceKey(o)) && w.includes(invoiceKey(o)))); return found.filter((no) => !partOnly(invoiceKey(no)));
};
const wasUnknown = (reference: string, nos: readonly string[]): string | null => {
  const keys = new Set(nos.map(invoiceKey)), prefixes = new Set([...keys].map((k) => /^[\p{L}]+[-/]/u.exec(k)?.[0]).filter((x): x is string => !!x));
  return [...new Set(wasWords(reference).flat())].find((t) => !keys.has(t) && /\p{N}/u.test(t) && [...prefixes].some((p) => t.startsWith(p))) ?? null;
};

describe("the invoices a payment's reference names", () => {
  it("are the same over 40,000 made-up references", () => {
    seed = 3; const bits = ["NW", "NW-10", "NW-11", "NW-1077", "7", "2", "2026", "INV", "INV-9", "A", "1", "X", "nw-r-101", "ref", "-", "--", "/", "//", "\u2013", ".", "\u0662", "B-", "-C"], other: [string, unknown, unknown][] = [];
    for (let i = 0; i < 40_000; i++) {
      let s = ""; for (let n = 1 + Math.floor(rnd() * 8); n > 0; n--) s += pick(bits) + pick(["/", "/", "/", " ", "", "-", ", "]);
      const nos = ON_FILE.filter(() => rnd() < .6), a = [namedInvoiceNos(s, nos), unknownInvoiceWord(s, nos), referenceTokens(s)], b = [wasNamed(s, nos), wasUnknown(s, nos), [...new Set(wasWords(s).flat())]]; if (JSON.stringify(a) !== JSON.stringify(b)) other.push([s, a, b]);
    }
    expect(other.slice(0, 5)).toEqual([]);
  }, 60_000);
});

/**
 * Whether a text of eight times the length takes about eight times the time: at most `floor` ms, or less than 24 times the short one's. What
 * grows with the square takes 64 times as long. Eight and not two: between two near lengths stands the point where a machine starts to
 * collect garbage, and that alone makes a step of four. The least of up to three readings, because what runs beside it only ever adds.
 */
const keepsPace = (short: () => number, long: () => number, floor: number): { ok: boolean; long: number } => {
  let a = short(), b = long(); for (let i = 0; i < 2 && b > floor && b >= a * 24; i++) { a = Math.min(a, short()); b = Math.min(b, long()); } return { ok: b <= floor || b < a * 24, long: b };
};

describe("patterns that read a text from outside", () => {
  it("the measure itself: eight times and one noisy reading pass, the square does not", () => {
    const of = (...ms: number[]) => () => ms.shift()!, ok = (a: number[], b: number[]) => keepsPace(of(...a), of(...b), 240).ok;
    expect([ok([50], [400]), ok([15, 15], [900, 250]), ok([30, 30, 30], [1_920, 1_921, 1_925]), ok([1], [239])]).toEqual([true, true, false, true]);
    const square = (n: number): number => { const a = process.cpuUsage(); let x = 0; for (let k = 0; k < n; k++) for (let m = 0; m < n; m++) x = (x + m) | 0; const u = process.cpuUsage(a); expect(x).toBeTypeOf("number"); return (u.user + u.system) / 1000; };
    square(4_000); expect(keepsPace(() => square(4_000), () => square(32_000), 240).ok).toBe(false);
  });
  it.each(Object.keys(SAME))("%s: finds what it found, over 15,000 made-up texts", (name) => {
    seed = 20270101; const [now, was] = SAME[name]!, other: [string, unknown, unknown][] = [];
    for (let i = 0; i < 15_000; i++) { const s = text(), a = now(s), b = was(s); if (JSON.stringify(a) !== JSON.stringify(b)) other.push([s, a, b]); }
    expect(other.slice(0, 5)).toEqual([]);
  }, 120_000);

  const LONG: Record<string, (s: string) => unknown> = { "a breach's note": personalIn, "a payer's text": withoutAccountsOrAddresses, "a snapshot": holdsAccountOrAddress, "the cloud's log": (s) => redact(`${s} a@b`), "a security event": (s) => cleanDetail({ note: s }), "the trail of a checkout": scrubText,
    "a message's words": noLinks, "a message's words, in one line": inert, "a path": withoutLink, "an invoice number": invoiceKey, "a bill's accounts": ibansIn, "the account a bill prints": accountsPrinted, "a payment's words": (s) => [namedInvoiceNos(s, ON_FILE), unknownInvoiceWord(s, ON_FILE)], "the same, with nothing on file like it": (s) => unknownInvoiceWord(s, ["QQ-1"]), "an idea for the site": (s) => ideaRefusal(s, []), "a question by mail": questionsIn };
  const BAD = ["a", "1", "a.", "1.", "a-", "-", ".", " ", "\t", "a@", "@", "a@b", "€", "汉", "é", "[", "[](", "[a]", "(", "a b", "_", "%", "a ", "\"", "a.b-", "1.1.1", "a1234567.", "( at ", "a/", "NW/", "NW/7/", "1/", "a-/", "/", "//a", "-/", "NW-10/", "DE 44 5001 0517 5407 3249 31 ", "BE0776.091.951 - 9000 ", "VAT DE445001051 - 75407324931 "];
  it.each(Object.keys(LONG))("%s: a text of eight times the length takes about eight times as long", (name) => {
    const read = LONG[name]!, time = (s: string): number => { const a = process.cpuUsage(); read(s); const u = process.cpuUsage(a); return (u.user + u.system) / 1000; }; read("warm up a@b.co");
    for (const p of BAD) { const of = (n: number): string => p.repeat(Math.ceil(n / p.length)); const m = keepsPace(() => time(of(25_000)), () => time(of(200_000)), 240); expect([p, m.ok, m.long < 5_000]).toEqual([p, true, true]); }
  }, 120_000);
  it("accounts below a long line, which is read once for all of them", () => {
    const time = (n: number): number => { const s = `${"word ".repeat(n / 10)}\n${"DE 44 5001 0517 5407 3249 31 ".repeat(n / 58)}`, a = process.cpuUsage(); ibansIn(s); accountsPrinted(s); const u = process.cpuUsage(a); return (u.user + u.system) / 1000; };
    time(10_000); const m = keepsPace(() => time(25_000), () => time(200_000), 240); expect([m.ok, m.long < 2_000]).toEqual([true, true]);
  }, 60_000);
});
