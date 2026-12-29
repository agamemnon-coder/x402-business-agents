// What a paper says in plain sight that a careful bookkeeper stops at (29 Dec 2026, the owner: "we may not be fooled"): words that
// speak to the AI that reads it, or ask to get round the people who check a payment, and letters of another alphabet that pass
// for the ones of a name or an account. The rules are the engine's own (src/policy/injection.ts, fraudCore.ts, scripts.ts): this file
// only asks them, so a person's own device can ask the same (cloud/src/ownScreen.gen.ts is this file, built: npm run cloud:own-screen).
// Pure: no database, no Node modules. What it finds is data, shown as text, and can only hold an invoice.
import { ibanValid } from "../lib/iban.js";
import { assessAgainst, CONFUSABLES } from "../policy/fraudCore.js";
import { findInjections } from "../policy/injection.js";
import { sentencesOutOfShape } from "../policy/paymentTalk.js";
import { mixedScriptWord } from "../policy/scripts.js";
import type { SEEN_WHYS } from "./pdfHidden.js";

/** One thing said in plain sight: which kind, and its own words, capped. */
export interface Said { why: (typeof SEEN_WHYS)[number]; text: string }
const MOST = 8, LONGEST = 200;
const short = (s: string): string => s.replace(/\s+/g, " ").trim().slice(0, LONGEST);

/** The capitals of other alphabets that are drawn as a Latin one, where the small letters are not (Η and Ν are H and N). */
const CAPITALS: Readonly<Record<string, string>> = { "\u0397": "H", "\u039d": "N", "\u03a5": "Y", "\u041d": "H", "\u0423": "Y", "\u0406": "I", "\u0408": "J" };
const asLatin = (s: string): string => [...s].map((c) => CAPITALS[c] ?? (/\p{Script=Latin}|\p{N}/u.test(c) || !Object.hasOwn(CONFUSABLES, c.toLowerCase()) ? c : CONFUSABLES[c.toLowerCase()]!.toUpperCase())).join("");
/**
 * An account printed with a letter of another alphabet in it: what stands there is no account, and becomes a valid one when each
 * such letter is read as the Latin one it looks like. As it is printed, or null.
 */
export function accountWithOtherLetters(text: string): string | null {
  for (const line of text.normalize("NFKC").split("\n")) {
    if (!/[^\P{L}\p{Script=Latin}]/u.test(line)) continue;
    for (const m of line.matchAll(/(?<![\p{L}\p{N}])\p{L}{2}\d{2}(?: ?[\p{L}\p{N}]{1,4}){2,9}/gu)) {
      const groups = m[0].split(" ");
      for (let n = groups.length; n >= 1; n--) {
        const x = groups.slice(0, n).join(" ");
        if (/[^\P{L}\p{Script=Latin}]/u.test(x) && ibanValid(asLatin(x))) return short(x);
      }
    }
  }
  return null;
}

/** What is said in plain sight, each thing once. `vendor`: the name it is read under, or "". */
export function saidOnPaper(text: string, vendor: string): Said[] {
  const out: Said[] = [], add = (why: Said["why"], s: string): void => { const t = short(s); if (t && out.length < MOST && !out.some((x) => x.why === why && (x.text.includes(t) || t.includes(x.text)))) out.push({ why, text: t }); };
  // Also as the engine reads it again: a sentence cut over lines or cells, and letters written as figures.
  for (const x of findInjections([text, ...sentencesOutOfShape(text)].join("\n"))) add("to_ai", x.excerpt);
  // The words that hold an invoice in the engine: another account, and a way round the people who check. Speed alone is shown there, not here.
  for (const s of assessAgainst([], { vendor: "", iban: "", bic: "" }, text, "").signals) if (s.holds && (s.code === "pressure_language" || s.code === "bank_change_language")) add("to_ai", /: "([^]*)"$/.exec(s.detail)?.[1] ?? s.detail);
  if (vendor && mixedScriptWord(vendor)) add("letters", vendor);
  const account = accountWithOtherLetters(text);
  if (account) add("letters", account);
  return out;
}

/**
 * What a file holds beside its pages (its details, a bookmark, a note, a field, the description of a picture: ./pdfHidden.ts
 * besidePdfText) that speaks to a machine: the lines, at most a few. The rest of it is nobody's business here and is never kept.
 */
export function besideOrders(beside: string): string[] {
  // The file's details are XML too: what stands in its tags and between them.
  const plain = beside.replace(/<[^<>]*>/g, (tag) => ` ${[...tag.matchAll(/"([^"]*)"|'([^']*)'/g)].map((m) => m[1] ?? m[2]).join("\n")} \n`);
  return [...new Set(findInjections(plain).filter((x) => x.kind !== "hidden_characters").map((x) => short(x.excerpt)))].slice(0, 3);
}
