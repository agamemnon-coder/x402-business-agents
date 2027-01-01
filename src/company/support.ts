// The Support agent (22 Dec 2026, no model): a question somebody asked, answered from Purser's public pages only, with the
// page it rests on. The answer is the page's own sentences, never new ones; no page, no answer. The question is data: it is
// matched by its words and nothing in it is followed. A security report or a request about somebody's data is never
// answered here: it becomes a case with the law's clock and goes on top of Today (./today.ts).
import type { Item, Words } from "./api.js";
import { signature, wordRefusals, type Lang, type Refusal, type Sender } from "../growth/rules.js";
import { sentences } from "../growth/pageText.js";
import { DAY_MS, hourWords } from "./when.js";
import { REPO_URL, REQUESTS_PAGE } from "./deadlines.js";
import type { AskChunk } from "../ask/chunk.js";

export const SUPPORT_PACK = "docs/evidence/company-answers.json";
export interface SupportPage extends AskChunk { lang: Lang; /** The passage is an answer as it stands: used whole. */ whole?: true }

export type CaseKind = "security" | "privacy";
const HOUR_MS = 3_600_000;
/** What must never be answered by an agent, in both languages. Wide on purpose: a wrong hit costs the owner one tap. */
const SECURITY = /\bvulnerabilit(?:y|ies)\b|\bkwetsbaarhe(?:id|den)\b|\bsecurity (?:hole|flaw|bug|issue|problem|report|incident|breach)\b|\b(?:beveiligings|veiligheids)(?:lek|fout|probleem|incident|melding)\b|\bdata ?(?:breach|leak|lek)\b|\bdatalek\w*\b|\b(?:was|were|been|got|is|zijn|werd|werden|ben) (?:\w+ )?(?:hacked|gehackt|compromised|leaked|gelekt)\b|\bexploit\b|\bproof of concept\b|\bCVE-\d|\b(?:XSS|SQL injection|CSRF|SSRF|IDOR)\b|\bbug bounty\b|\bresponsible disclosure\b|\bcan see (?:someone|somebody|another|other)\b|\b(?:gegevens|facturen) (?:\w+ )?van (?:een )?ander(?:e|en)?\b/i;
const PRIVACY = /\b(?:delete|erase|remove|export|send me|give me|correct|access to|copy of) (?:all )?(?:of )?(?:my|our) (?:personal )?(?:data|details|information|account)\b|\b(?:what|which) (?:personal )?(?:data|information|details) (?:do|have|does) (?:you|purser) (?:have|hold|keep|store|collect)?\w*\s*(?:about|on|of) (?:me|us)\b|\b(?:data )?subject (?:access )?request\b|\bright (?:to be forgotten|of access|to erasure)\b|\b(?:GDPR|AVG)[- ]?(?:request|verzoek)\b|\binzageverzoek\b|\b(?:verwijder|wis|corrigeer|exporteer)\w* (?:al )?(?:mijn|onze) (?:persoons)?gegevens\b|\b(?:mijn|onze) (?:persoons)?gegevens (?:te )?(?:laten )?(?:verwijder|wis|inzien|corriger|opvragen)\w*|\bwelke (?:persoons)?gegevens (?:heb|hebt|hebben|bewaart|bewaren)\b[^.?!]*\b(?:mij|me|ons)\b|\brecht op (?:inzage|vergetelheid|verwijdering)\b|\bbezwaar tegen (?:de |het )?(?:verwerking|gebruik)\b/i;
export function caseOf(text: string): CaseKind | null { return SECURITY.test(text) ? "security" : PRIVACY.test(text) ? "privacy" : null; }

/** One month, as the law counts it (Art. 12(3)): the same day of the next month, or its last day. */
export function oneMonth(at: number): number {
  const d = new Date(at), last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 2, 0)).getUTCDate();
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, Math.min(d.getUTCDate(), last), d.getUTCHours(), d.getUTCMinutes());
}
/** A security report: 72 hours, the authority's term if a person's data leaked. A request about data: one month. */
export const caseDue = (kind: CaseKind, at: number): number => (kind === "security" ? at + 72 * HOUR_MS : oneMonth(at));
export interface Case { id: string; kind: CaseKind; at: number; due: number }
export function caseItem(c: Case): Item {
  const by = hourWords(c.due), url = (p: string) => `${REPO_URL}/blob/main/${p}`;
  return {
    id: `support:${c.id}`, from: "support", group: "legal", due: new Date(c.due).toISOString(),
    title: c.kind === "security" ? { en: "Someone reported a security problem", nl: "Iemand meldde een beveiligingsprobleem" } : { en: "Someone asked about their data", nl: "Iemand vroeg naar zijn gegevens" },
    why: c.kind === "security"
      ? { en: `Read it yourself today. If somebody's data leaked, the privacy authority must know before ${by.en}. No agent answers this.`, nl: `Lees het vandaag zelf. Zijn er gegevens van iemand gelekt, dan moet de privacytoezichthouder het weten vóór ${by.nl}. Geen agent beantwoordt dit.` }
      : { en: `The law gives you until ${by.en}. The page says how to answer. No agent does.`, nl: `De wet geeft je tot ${by.nl}. Op de pagina staat hoe je antwoordt. Geen agent doet dat.` },
    act: { do: "open", url: url(c.kind === "security" ? "docs/compliance/incident-response.md" : REQUESTS_PAGE), label: { en: "How to handle it", nl: "Zo pak je het aan" } },
    also: { do: "done", id: c.id, label: { en: "I handled it", nl: "Dit is afgehandeld" } },
  };
}

// ── The question ──

/** The questions in what somebody wrote: each sentence with a question mark, else the whole when it is short. Quoted lines are Purser's own. */
export function questionsIn(text: string): string[] {
  const own = text.split("\n").filter((l) => !/^\s*>/.test(l)).join("\n").replace(/https?:\/\/\S+|(?<!\S)\S+@\S+/g, " ").trim(), asked = sentences(own).map((s) => s.replace(/\s+/g, " ").trim()).filter((s) => /\?\W*$/.test(s) && s.length >= 8 && s.length <= 300);
  return asked.length ? [...new Set(asked)].slice(0, 3) : own.length >= 8 && own.length <= 200 ? [own.replace(/\s+/g, " ")] : [];
}
const DUTCH = /\b(?:de|het|een|hoe|wat|wie|waar|kan|kunnen|jullie|uw|jouw|wij|ik|niet|voor|met|zijn|wordt|werkt|waarom|welke|hoeveel)\b/gi;
export const langOf = (text: string): Lang => ((text.match(DUTCH) ?? []).length >= 2 ? "nl" : "en");
/** Dutch words for what the English pages call it, by their beginning; a word that is not here is looked for as it stands. */
const IN_ENGLISH: readonly (readonly [RegExp, string])[] = [
  [/^factu/, "invoice"], [/^(?:betaal|betal)/, "pay payment"], [/^(?:goedkeur|tekent?|teken)/, "approve approval"], [/^leverancier/, "supplier"], [/^veilig|^beveilig/, "security"], [/^(?:kost|prijs|prijz|tarie)/, "pricing"],
  [/^(?:koppel|verbind|aansluit|integrat)/, "integrations connect"], [/^boekhoud|^boeken?$/, "books accounting"], [/^gezicht/, "passkey"], [/^gegevens|^data$/, "data"], [/^limiet|^grens/, "limit"], [/^fraude/, "fraud"], [/^bank/, "bank"], [/^dubbel/, "duplicate"],
  [/^(?:proef|pilot)/, "pilot"], [/^afloop|^einde/, "ends"], [/^versleutel/, "encrypted"], [/^bewaar|^bewaren/, "kept"], [/^echt/, "real"], [/^geld/, "money"], [/^btw$/, "vat"], [/^noodstop/, "emergency stop"], [/^rekeningnummer|^iban/, "iban account"], [/^(?:duurt|lang)$/, "days"],
];
const NL_SMALL = new Set("aan als ben bij dan dat de deze die dit doe doen een eens en er gaat geen graag had heb hebben heeft het hier hoe hoeveel hij hun ik in is ja je jij jou jouw jullie kan kun kunnen kunt laat later maar me meer met mij mijn moet moeten na naar nee niet nog nu of om ons onze ook op over te tot uit uw van veel via voor waar waarom wanneer want wat we wel welke werkt werken wie wij wil willen word worden wordt zal ze zelf zich zij zijn zo zonder zou".split(" "));
/** A Dutch question without its small words: "de" and "van" are in every Dutch page and say nothing about which one answers. */
export const dutchWords = (question: string): string[] => question.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w && !NL_SMALL.has(w));
export function lookFor(question: string, lang: Lang): string {
  if (lang === "en") return question;
  return dutchWords(question).map((w) => IN_ENGLISH.find(([re]) => re.test(w))?.[1] ?? w).join(" ");
}

// ── The answer ──

export interface SupportAnswer { question: string; page: { title: string; url: string } | null; quote: string; /** The page is in the other language than the question. */ other_language: boolean; draft: string; refusals: Refusal[] }
export type Find = (words: string, lang: Lang) => readonly SupportPage[];

const beginnings = (s: string): Set<string> => new Set(s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 3).map((w) => w.slice(0, 5)));
/** The page's own sentences that fit the question best, two at most, in the page's order. */
function quoteOf(page: SupportPage, words: string): string {
  if (page.whole) return page.text;
  const asked = beginnings(words), lines = page.text.split("\n").flatMap(sentences).map((s) => s.replace(/^[\s*•-]+/, "").replace(/\s+/g, " ").trim())
    .filter((s) => s.length >= 40 && s.length <= 320 && /[.!]$/.test(s) && !/[|`{}<>]|\b(?:GET|POST) \/|\.(?:ts|md|json)\b/.test(s))
    // A passage of a committed page is its own record; the words no message may use stay refused.
    .filter((s) => !wordRefusals(s, { known: page.text, quoted: true }).length);
  return lines.map((s, i) => ({ s, i, n: [...beginnings(s)].filter((w) => asked.has(w)).length })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n || a.i - b.i).slice(0, 2).sort((a, b) => a.i - b.i).map((x) => x.s).join(" ");
}
export function answer(question: string, find: Find, sender: Sender, name = ""): SupportAnswer {
  const lang = langOf(question), words = lookFor(question, lang), none = { question, page: null, quote: "", other_language: false, draft: "", refusals: [] };
  for (const page of find(words, lang).slice(0, 3)) {
    const quote = quoteOf(page, words);
    if (!quote) continue;
    const en = lang === "en", first = name.trim().split(/\s+/)[0] ?? "";
    const draft = [en ? (first ? `Hi ${first},` : "Hello,") : first ? `Beste ${first},` : "Goedendag,", en ? `You asked: "${question}"` : `U vroeg: "${question}"`, quote,
      en ? `Read more: ${page.url}` : `Meer lezen: ${page.url}`, en ? "Is that what you wanted to know?" : "Is dat wat u wilde weten?", signature(sender)].join("\n\n");
    return { question, page: { title: page.title, url: page.url }, quote, other_language: page.lang !== lang, draft, refusals: wordRefusals(draft, { known: `${question} ${page.text}`, fixed: [quote, signature(sender)] }) };
  }
  return none;
}

// ── Questions as ideas for the site, without names ──

/** A question as it may be kept for an answer page: refused with an address, a number, an account or a name of a record in it. */
export function ideaRefusal(question: string, names: readonly string[]): Words | null {
  const q = question.toLowerCase();
  if (/\S@\S|https?:|www\.|\b[A-Z]{2}\d{2}[A-Z0-9 ]{10,}|\d{4,}/i.test(question)) return { en: "Take out the address or number first.", nl: "Haal eerst het adres of nummer eruit." };
  const has = names.flatMap((n) => [n, ...n.split(/\s+/)]).map((n) => n.toLowerCase()).filter((n) => n.length > 3).find((n) => new RegExp(`(?<![\\p{L}\\p{N}])${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "u").test(q));
  return has ? { en: `Take out the name first: "${has}".`, nl: `Haal eerst de naam eruit: "${has}".` } : null;
}
export const IDEA_DAYS = 180;
export const ideaCutoff = (now: number): number => now - IDEA_DAYS * DAY_MS;
