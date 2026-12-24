// The checker of every outreach draft (21 Dec 2026): docs/compliance/marketing-outreach.md, as code. No model decides
// here. A draft that breaks a rule is refused with the rule's number in that page's list and a sentence for the owner;
// the desk then offers neither Copy nor "I sent this" (worker/src/growthDesk.ts). Three parts:
//
//   contactRefusals   may Purser write to or call this contact at all: a first e-mail only with consent, also to a B.V. (the
//                     page and the quoted words with which it asks for offers, or that they invited contact), an
//                     eenmanszaak or a personal address only where they invited contact, no call to an eenmanszaak
//                     without consent, never a guessed address (Do 1 and 2, Don't 1 and 6);
//   timeRefusals      never after a stop, at most two follow-ups, a week apart (Do 4, Don't 4);
//   textRefusals      who writes (Purser, the name, the KvK number), where the address was found, the way to stop, the
//                     privacy page, test money, no claim or figure without a committed record (Do 3 to 7, Don't 3 and 7).
//
// What code cannot do is said on the desk: it holds every sentence about Purser to the list (./claims.ts), every figure
// to a record or to the company's own page, and a list of words no message may use; it does not understand a sentence, so
// the owner reads each message before sending it.
import { CLAIMS, SANDBOX_LINE, NO_CUSTOMERS_LINE, type Lang } from "./claims.js";
import { sentences } from "./pageText.js";

export type { Lang } from "./claims.js";
export type Channel = "email" | "linkedin" | "phone";
/** Where the owner found the contact: on the company's website, in its KvK listing, on LinkedIn, or they asked for it. */
export type Found = "website" | "kvk" | "linkedin" | "invited";
/** "company": a legal person (bv, nv, GmbH, Ltd…); "person": an eenmanszaak, vof or maatschap; "unknown": not looked up. */
export type LegalForm = "company" | "person" | "unknown";
export type DraftKind = "first" | "followup1" | "followup2";
export interface Contact {
  channel: Channel;
  /** The e-mail address or phone number, or on LinkedIn whom (a role or a profile). */
  address: string;
  found: Found;
  /** The page it stands on ("website"), or when and how they invited contact ("invited"). */
  found_where: string;
  legal_form: LegalForm;
  /** The words on that page with which the company asks for offers, copied by the owner; a first e-mail needs them. */
  quote?: string | undefined;
}
/** Who sends: always Purser, a person's name and the KvK number (Do 3). */
export interface Sender { name: string; kvk: string }
export interface Refusal { rule: string; why: string }

export const PRIVACY_URL = "https://purseragent.com/privacy";
/** That page's own address in a text, not one that only starts with it (…/privacy-x, …/privacy.example). */
const PRIVACY_LINK = /(?:^|[\s(<"'])https:\/\/purseragent\.com\/privacy(?![\w/%-]|\.\w)/;
export const MAX_FOLLOW_UPS = 2;
/** The days between a message and the next follow-up. */
export const FOLLOW_UP_DAYS = 7;
const DAY_MS = 86_400_000;
const MAX_MESSAGE_CHARS = 1_600;

/** Mailboxes a company publishes for contact; any other local part is read as a person's. */
const GENERAL_MAILBOXES = new Set(["info", "contact", "sales", "hello", "hallo", "hi", "office", "mail", "email", "partnerships", "partners", "partner", "business", "finance", "administratie", "administration", "accounts", "inkoop", "purchasing", "procurement", "verkoop", "kantoor", "team", "enquiries", "inquiries", "general", "algemeen", "service", "klantenservice", "support", "secretariaat", "kontakt", "buero"]);
/** Free mailboxes: a person's, whatever stands before the "@", and never a company's domain. */
export const FREE_MAIL = /^(?:gmail\.com|googlemail\.com|outlook\.[a-z.]+|hotmail\.[a-z.]+|live\.[a-z.]+|msn\.com|yahoo\.[a-z.]+|icloud\.com|me\.com|mac\.com|proton(?:mail)?\.(?:com|me)|pm\.me|gmx\.[a-z]+|web\.de|t-online\.de|ziggo\.nl|kpnmail\.nl|planet\.nl|hetnet\.nl|home\.nl|xs4all\.nl|telenet\.be|skynet\.be|orange\.fr|free\.fr)$/;
const EMAIL = /^[^\s@<>()[\]\\,;:"]{1,64}@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/** An e-mail address however a page writes it: info@firm.example, info(a)firm.example, "info at firm dot example", "info apenstaartje firm punt example". */
const WRITTEN_ADDRESS = /\S\s*(?:@|[([{<]\s*(?:a|at|apenstaart(?:je)?)\s*[)\]}>]|\s(?:at|apenstaart(?:je)?)\s)\s*[^\s@]+?\s*(?:\.|[([{<]\s*(?:\.|dot|punt)\s*[)\]}>]|\s(?:dot|punt)\s)\s*[a-z]{2,}/i;
export const mailDomain = (address: string): string => address.slice(address.lastIndexOf("@") + 1).toLowerCase();
/** Whether an e-mail address is one a company publishes for contact, by its form alone. */
export function isGeneralMailbox(address: string): boolean {
  const local = address.slice(0, address.lastIndexOf("@")).toLowerCase();
  return GENERAL_MAILBOXES.has(local) && !FREE_MAIL.test(mailDomain(address));
}
const sameSite = (host: string, site: string): boolean => host === site || host.endsWith(`.${site}`);

// Whether quoted words ask others to send an offer. Code reads words, not meaning: it lets through only the few ways a
// company says so below, and none of them beside words that turn offers away or that sell. The owner reads it as well.
const THING = "(?:offers?|proposals?|quotations?|quotes?|pitch(?:es)?|tenders?|aanbieding(?:en)?|offertes?|voorstel(?:len)?)";
// The offer itself, not a word made with it ("your offer code"), nor one for something else ("a proposal for a guest lecture").
const OFFER = String.raw`${THING}(?=\s*(?:$|[.,;!]|(?:to|at|by|via|from|in|of|naar|aan|per|op|van|are|is|can|may|zijn|kunt|kun|mag|kunnen|mogen|directly|here|hier|rechtstreeks)\b|(?:for|voor) (?:your|uw|je|jouw) (?:products?|services?|diensten|producten)\b))`;
const YOUR = String.raw`(?:your|their|uw|je|jouw|hun) (?:[\w-]+ ){0,2}`, CAN = "(?:kunt|kun|kunnen|mag|mogen|can|may)";
const ASKS: readonly RegExp[] = [
  // "Send us your proposal", "Stuur uw voorstel naar", "Suppliers can send their proposal to".
  String.raw`\b(?:send|submit|e-?mail|address|stuur|sturen|zend|zenden|mail|mailen|richt|dien)(?: (?:us|ons|in|please|graag|dan|gerust|here|hier))* ${YOUR}${OFFER}`,
  // "Please send proposals to info@…": to them, not to a shop's own customers.
  String.raw`\b(?:send|submit|e-?mail|stuur|mail|zend) (?:any |all |alle )?${OFFER} (?:to|naar) (?:us\b|ons\b|our\b|onze\b|\S+@)`,
  // "U kunt uw aanbieding mailen naar", "Leveranciers kunnen hun offerte sturen naar".
  String.raw`\b${CAN}(?: \w+)? ${YOUR}${THING} (?:mailen|sturen|zenden|indienen|richten)\b`,
  // "Offers from suppliers are welcome", "Aanbiedingen zijn welkom".
  String.raw`\b${OFFER}[^.!?]{0,40} (?:are|is|zijn) (?:\w+ )?(?:welcome|welkom)\b`,
  // "We welcome proposals", "Wij ontvangen graag aanbiedingen".
  String.raw`\b(?:we|wij) (?:\w+ )?(?:welcome|accept|receive|ontvangen|verwelkomen)(?: (?:graag|your|uw|all|alle))* ${OFFER}`,
  // "Offertes voor uw diensten kunt u mailen naar", "Proposals can be sent to".
  String.raw`\b${OFFER}[^.!?:]{0,40} (?:(?:kunt|mag) u|(?:kun|mag) je|kunnen|mogen|can be|may be)[^.!?:]{0,30} (?:mailen|sturen|zenden|indienen|richten|gemaild|gestuurd|ingediend|sent|submitted|e-?mailed|addressed)\b`,
].map((re) => new RegExp(re, "i"));
const SAYS_NO = /\b(?:no|not|never|rarely|seldom|hardly|without|don['\u2019]?t|geen|niet|nooit|nimmer|zelden|nauwelijks|zonder|liever|ongewenst\w*|ongevraagd\w*|unsolicited|unwanted|uninvited|unwelcome|onwelkom|spam|delet\w+|verwijder\w*|remov\w+|discard\w*|ignor\w+|genegeerd|negeren|refus\w+|reject\w*|geweigerd|weigeren|stop|stoppen|beperkt|limited|(?:by|per) (?:post|brief|letter|phone|telephone|telefoon)|(?:via|through) (?!e-?mail\b|info\b|\S+@)\S+)\b/i;
/** A price asked for or answered, not an offer invited: the company's own, or a customer's. */
const OWN_OFFER = new RegExp(String.raw`\b(?:request|get|to receive|ask (?:us )?for|vraag|vragen|aanvragen|ontvang|signed|accepted|approved|geaccepteerde?|goedgekeurde?|getekende?|ondertekende?|back|terug)\b|\b(?:our|onze) (?:[\w-]+ ){0,2}${THING}\b|\b(?:we|wij)\b[^.!?]{0,30}\b(?:send|e-?mail|stuur|sturen|mailen)\b`, "i");
const asksForOffers = (quote: string): boolean => sentences(quote).some((s) => ASKS.some((re) => re.test(s))) && !SAYS_NO.test(quote) && !OWN_OFFER.test(quote);
const PHONE = /^\+?[\d\s().-]{6,30}$/;

/** Why Purser may not e-mail a company first, by the consent it needs (the company's own words); null when it may. */
function consentRefusal(c: Contact): Refusal | null {
  if (c.found === "kvk") return { rule: "Do 1", why: "The trade register does not say that they ask for offers. Give the page on their own site that does, with its words." };
  const quote = (c.quote ?? "").replace(/[\u200b-\u200f\u2060\ufeff]/g, "").trim();
  if (!quote) return { rule: "Do 1", why: "A first sales e-mail needs consent, also to a B.V.: copy the words with which their page asks for offers. An address alone, info@ too, is not consent." };
  return asksForOffers(quote) ? null : { rule: "Do 1", why: "Those words do not ask for offers to be sent to them. Copy the sentence that does, or do not e-mail them." };
}

/** Why Purser may not write to this contact, each with its rule; empty when it may. `site`: the company's own host. */
export function contactRefusals(c: Contact | null, site: string): Refusal[] {
  if (!c) return [{ rule: "Do 1", why: "Add where to write first: the address, and where you found it." }];
  const out: Refusal[] = [];
  const invited = c.found === "invited";
  if (invited && c.found_where.replace(/[^\p{L}\p{N}]/gu, "").length < 5) out.push({ rule: "Do 2", why: "Say when and how they invited contact: that is the proof you may be asked for." });
  if (c.channel === "email" && !EMAIL.test(c.address.trim().toLowerCase())) return [...out, { rule: "Do 1", why: "That is not an e-mail address." }];
  if (c.channel === "linkedin" && WRITTEN_ADDRESS.test(c.address.normalize("NFKC"))) return [...out, { rule: "Do 1", why: "That is an e-mail address: choose e-mail, which asks for the consent an e-mail needs." }];
  if (c.channel === "phone" && !PHONE.test(c.address.trim())) return [...out, { rule: "Do 1", why: "That is not a phone number." }];
  if (invited) return out;
  if (c.legal_form === "unknown") out.push({ rule: "Do 2", why: "Look up the legal form in the KvK register first: an eenmanszaak, vof or maatschap counts as a person." });
  if (c.channel === "phone") return c.legal_form === "person" ? [...out, { rule: "Don't 6", why: "An eenmanszaak, vof or maatschap counts as a person: call them only with their consent. Write down when and how they gave it." }] : out;
  if (c.legal_form === "person") {
    out.push({ rule: "Do 2", why: c.channel === "email"
      ? "An eenmanszaak, vof or maatschap counts as a person: write only where they invited contact, or send a LinkedIn connection request by hand instead."
      : "An eenmanszaak, vof or maatschap counts as a person: send a connection request by hand, without a message. Once they accept or ask, choose \"They invited contact\"." });
  }
  if (c.channel === "email") {
    if (!isGeneralMailbox(c.address.trim())) out.push({ rule: "Do 2", why: "That looks like a person's own address. Use the address the company published for offers, or write only where they invited contact." });
    if (c.found === "linkedin") out.push({ rule: "Do 1", why: "An address from LinkedIn is not one the company published for contact." });
    if (c.found === "website") {
      let host = "";
      try { host = new URL(c.found_where).hostname.toLowerCase().replace(/^www\./, ""); } catch { /* not an address: refused below */ }
      if (!host || !sameSite(host, site)) out.push({ rule: "Do 5", why: `Give the page on ${site} where the address stands. Never guess an address.` });
    }
    const consent = c.found === "linkedin" ? null : consentRefusal(c);
    if (consent) out.push(consent);
  }
  return out;
}

/** Why no message may go out now, by what went before; `sent`: the times of the messages already sent, oldest first. */
export function timeRefusals(kind: DraftKind, sent: readonly number[], state: { stopped: boolean; replied: boolean }, nowMs: number): Refusal[] {
  if (state.stopped) return [{ rule: "Do 4", why: "They asked Purser to stop. Nothing more is written to them." }];
  if (state.replied) return [{ rule: "Don't 4", why: "They answered: write back yourself, no follow-up." }];
  const nth = kind === "first" ? 0 : kind === "followup1" ? 1 : 2;
  if (sent.length > MAX_FOLLOW_UPS) return [{ rule: "Don't 4", why: "Two follow-ups are the most. Leave it here." }];
  if (sent.length !== nth) return [{ rule: "Don't 4", why: sent.length ? "This message was already sent." : "Send the first message first." }];
  const next = nth ? sent.at(-1)! + FOLLOW_UP_DAYS * DAY_MS : 0;
  return next > nowMs ? [{ rule: "Don't 4", why: `Give them a week: the follow-up can go from ${new Date(next).toISOString().slice(0, 10)}.` }] : [];
}

// ── The words ──

/** What no message, post or outline may say, whoever wrote it (Do 7, Don't 7, "What the message may claim"). */
const FORBIDDEN: readonly { re: RegExp; why: string }[] = [
  { re: /\blive\b|\bin productie\b|\bin production\b/i, why: "Purser is not live: say sandbox and test money." },
  { re: /\blicen[cs]ed?\b|\bvergunning\b|\bregulated\b|\bgereguleerd\b/i, why: "Purser holds no licence, so a message never speaks of one." },
  { re: /\bbank[- ]grade\b|\bmilitary[- ]grade\b|\bunhackable\b|\bfraud[- ]?proof\b|\brisk[- ]?free\b|\brisicoloos\b|\b(?:fully|completely|100 ?%) ?(?:secure|safe|veilig)\b|\bvolledig veilig\b/i, why: "No record shows that kind of security." },
  { re: /\bcertified\b|\bgecertificeerd\b|\biso ?\d{4,5}\b|\bsoc ?[12]\b|\baudited\b|\bgeaudit\b|\bcomplian(?:t|ce)\b|\bvoldoet aan\b|\bpenetration test/i, why: "Purser has had no outside audit or certificate." },
  { re: /\bguarante\w+|\bgegarandeerd\b|\bgarandeer\w*|\bgarantie\b/i, why: "Purser guarantees nothing." },
  { re: /\b(?:our|onze) (?:\w+ )?(?:customers?|clients?|users?|klanten|klant|gebruikers)\b|\b(?:used|trusted|chosen|loved) by\b|\b(?:gebruikt|vertrouwd|gekozen) door\b|\b(?:customers?|clients?|klanten|companies|bedrijven) (?:like|such as|zoals|use|gebruiken|love|trust)\b/i, why: "Purser has no customers yet, and names no company that has not agreed." },
  { re: /\bendorsed\b|\bin partnership with\b|\bpartner(?:ed|s)? (?:with|of|van)\b|\bofficial\w*|\bofficieel\b|\baanbevolen door\b|\brecommended by\b/i, why: "No partner endorses Purser." },
  { re: /\b(?:real|echt|echte|actual) (?:money|geld|payments?|betaling(?:en)?)\b/i, why: "Purser moves no real money." },
  { re: /\b(?:the|de|het|'s werelds|world's) (?:\w+ )?(?:best|first|leading|only|fastest|safest|most \w+|beste|eerste|enige|snelste|veiligste|meest \w+)\b/i, why: "No record shows that Purser is the first, the best or the only one." },
  { re: /\bsav(?:e|es|ed|ing|ings)\b|\bbespa(?:ar|art|ren|arde|ring|ringen)\b|\bcuts? (?:your )?(?:costs?|time|errors?)\b|\breduces?\b|\bverlaagt\b/i, why: "No record shows a saving." },
];
/** Sentences about Purser, by the words they are written with; each must be on the list. */
const ABOUT_PURSER = /\bpurser\b|\b(?:We|we|Our|our|ours|us|Wij|wij|Ons|ons|Onze|onze)\b|^(?:It|This|That|The (?:product|tool|software|platform|system|app|agents?)|Het|Dit|Dat|De (?:tool|software|app|agents?)|Onze)\b/;
/** A question may say "we", but one that names Purser is a claim with a question mark ("Did you know Purser…?"). */
const NAMES_PURSER = /\bpurser\b|\b(?:our|ours|ons|onze)\b/i;
const NUMBER_WORDS = /\b(?:half|twice|double|triple|tenfold|dozens?|hundreds?|thousands?|millions?|billions?|per ?cent|percent|procent|helft|dubbel|tientallen|honderden|duizenden|miljoenen|miljarden)\b/gi;
const DAY = String.raw`(?:january|february|march|april|may|june|july|august|september|october|november|december|januari|februari|maart|mei|juni|juli|augustus|oktober)`;
/** Figures that are no claim: a day, a clock time, the length of a call. */
const HARMLESS_FIGURE = new RegExp(String.raw`\b\d{1,2}[:.]\d{2}\b(?!\s*%)|\b\d{1,2}(?:st|nd|rd|th)? (?:of )?${DAY}\b(?: \d{4}\b)?|\b(?:5|10|15|20|30|45|60)[- ]?(?:minutes?|minuten|min)\b`, "gi");

/** Lower case, one space, plain quotes: how two pieces of text are compared. */
export const plain = (s: string): string => s.toLowerCase().replace(/[“”„«»]/g, '"').replace(/[‘’‚]/g, "'").replace(/\s+/g, " ").trim();
const FIXED = new Set([...CLAIMS.flatMap((c) => [c.en, c.nl]), SANDBOX_LINE.en, SANDBOX_LINE.nl, NO_CUSTOMERS_LINE].flatMap(sentences).map(plain));

/** The refusals of free words: what is said about Purser, the figures and the words no message may use. */
/** `quoted`: the text is a passage of a committed page of Purser's (src/company/support.ts), so that page is its record; the forbidden words and the figures are read as ever. */
export function wordRefusals(text: string, o: { known: string; fixed?: readonly string[]; quoted?: true }): Refusal[] {
  const known = plain(o.known);
  const fixed = new Set([...FIXED, ...(o.fixed ?? []).flatMap(sentences).map(plain)]);
  const out: Refusal[] = [];
  const add = (r: Refusal) => { if (!out.some((x) => x.why === r.why)) out.push(r); };
  for (const s of sentences(text)) {
    if (fixed.has(plain(s))) continue;
    // Words quoted from the company's own page are theirs, not a claim of Purser's.
    const own = s.replace(/["“„]([^"“”„]{3,300})["”]/g, (m, q: string) => (known.includes(plain(q)) ? " " : m));
    for (const f of FORBIDDEN) if (f.re.test(own)) add({ rule: "Do 7", why: `${f.why} ("${clip(own.match(f.re)![0])}")` });
    if (!o.quoted && (/\?\W*$/.test(own) ? NAMES_PURSER : ABOUT_PURSER).test(own)) add({ rule: "Do 7", why: `No record in the list backs this sentence about Purser: "${clip(s, 120)}" Use a line from the list, or leave it out.` });
    const left = own.replace(/https?:\/\/\S+/g, " ").replace(HARMLESS_FIGURE, " ");
    for (const n of [...left.matchAll(/\d[\d.,]*(?:\s?%)?/g)].map((m) => m[0].replace(/[.,]+$/, "")).concat(left.match(NUMBER_WORDS) ?? [])) {
      if (!hasFigure(known, plain(n))) add({ rule: "Do 7", why: `"${clip(n)}" is a figure no committed record and no page of theirs shows.` });
    }
  }
  return out;
}
/** Whether `known` holds the figure whole: "50" is not in "1,500" or "250". */
function hasFigure(known: string, n: string): boolean {
  for (let i = known.indexOf(n); i >= 0; i = known.indexOf(n, i + 1)) {
    const before = known[i - 1] ?? " ", after = known.slice(i + n.length, i + n.length + 2);
    if (!/[\d.,a-z]/.test(before) && !/^(?:[a-z\d%]|[.,]\d| ?%)/.test(after)) return true;
  }
  return false;
}
const clip = (s: string, n = 60) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

// ── The lines every message carries, written by code ──

const FOUND_WORDS: Record<Lang, Record<Found, (where: string) => string>> = {
  en: {
    website: (w) => `I found this address on ${w}.`, kvk: () => "I found this address in your listing in the Dutch trade register (KvK).",
    linkedin: () => "I found you on LinkedIn, through your role at the company.", invited: () => "I write because you invited contact.",
  },
  nl: {
    website: (w) => `Ik vond dit adres op ${w}.`, kvk: () => "Ik vond dit adres in uw vermelding in het Handelsregister (KvK).",
    linkedin: () => "Ik vond u op LinkedIn, via uw rol bij het bedrijf.", invited: () => "Ik schrijf u omdat u om contact vroeg.",
  },
};
export const foundLine = (c: Contact, lang: Lang): string => FOUND_WORDS[lang][c.found](c.found_where.trim().replace(/[.\s]+$/, ""));
export const stopLine = (lang: Lang): string => (lang === "en"
  ? "Rather not hear from me? Reply \"stop\" and I will not write again."
  : "Liever geen berichten van mij? Antwoord met \"stop\" en ik schrijf niet meer.");
export const privacyLine = (lang: Lang): string => (lang === "en" ? `How your details are handled: ${PRIVACY_URL}` : `Zo gaat Purser met uw gegevens om: ${PRIVACY_URL}`);
export const whoLine = (s: Sender, lang: Lang): string => (lang === "en" ? `I am ${s.name} and I build Purser (KvK ${s.kvk}).` : `Ik ben ${s.name} en ik bouw Purser (KvK ${s.kvk}).`);
export const signature = (s: Sender): string => `${s.name}\nPurser, KvK ${s.kvk}`;

/** What a message's words are held against. `known`: the words of the facts found on the company's own page. */
export interface TextContext { kind: DraftKind; lang: Lang; contact: Contact; sender: Sender; known: string }

/** Why a message may not go out as written, each with its rule; empty when it may. */
export function textRefusals(subject: string, text: string, ctx: TextContext): Refusal[] {
  const out: Refusal[] = [];
  const body = plain(text), { sender, lang, contact } = ctx;
  if (!body.includes("purser") || !body.includes(plain(sender.name))) out.push({ rule: "Do 3", why: `Say who writes: Purser and ${sender.name}.` });
  if (!new RegExp(String.raw`\bkvk\b[^\d\n]{0,12}${sender.kvk}\b`, "i").test(text)) out.push({ rule: "Do 3", why: `The KvK number is missing: KvK ${sender.kvk}.` });
  if (!/\b(?:reply|answer|antwoord)\b[^.\n]{0,20}["']?\bstop\b/i.test(body)) out.push({ rule: "Do 4", why: "There is no easy way to stop: keep the line that says to reply \"stop\"." });
  if (!PRIVACY_LINK.test(body)) out.push({ rule: "Do 6", why: `The link to the privacy page is missing: ${PRIVACY_URL}` });
  if (ctx.kind === "first" && !body.includes(plain(foundLine(contact, lang)))) out.push({ rule: "Do 6", why: `Say where you found their details: "${foundLine(contact, lang)}"` });
  if (!/\bsandbox\b/i.test(body) || !/\btest ?(?:money|geld)\b/i.test(body)) out.push({ rule: "Do 7", why: "Say that Purser runs in a sandbox with test money only." });
  if (/^\s*(?:re|fwd?|aw|antw|doorst?)\s*:/i.test(subject)) out.push({ rule: "Don't 3", why: "The subject may not look like an answer to something they wrote." });
  if (!subject.trim() && contact.channel === "email") out.push({ rule: "Do 3", why: "An e-mail needs a subject." });
  for (const link of text.match(/\b(?:https?:\/\/|www\.)\S+/gi) ?? []) {
    let ok = false;
    try { ok = /(?:^|\.)purseragent\.com$/.test(new URL(link.replace(/[).,]+$/, "").replace(/^www\./i, "https://www.")).hostname) || foundLine(contact, lang).includes(link.replace(/[).,]+$/, "")); } catch { /* not a link: refused */ }
    if (!ok) out.push({ rule: "Don't 3", why: `Only links to purseragent.com: ${clip(link)}` });
  }
  if (text.length > MAX_MESSAGE_CHARS) out.push({ rule: "Do 1", why: `Too long: ${text.length} characters. Keep it under ${MAX_MESSAGE_CHARS}.` });
  const fixed = [whoLine(sender, lang), foundLine(contact, lang), stopLine(lang), privacyLine(lang), signature(sender)];
  return [...out, ...wordRefusals(`${subject}\n${text}`, { known: ctx.known, fixed })];
}

// ── What they answered ──

const STOP = /^\W*(?:please )?stop\b(?! (?:by|button|sign)\b)|\bplease stop\b|\bstop (?:with|sending|writing|e-?mailing|contacting|met|a\.?u\.?b|alstublieft)\b|\bunsubscribe\b|\bopt[- ]?out\b|\bremove (?:me|us|(?:my|our) (?:[\w-]+ )?(?:list|address(?:es)?|e-?mails?|name|details|data))\b|\b(?:do not|don't|never) (?:contact|write|e-?mail|message|call) (?:me|us)\b|\bno (?:more|further) (?:e-?mails|messages|contact)\b|\bnot interested\b|\bno interest\b|\bgeen (?:interesse|belangstelling|contact)\b|^\W*(?:graag )?geen (?:berichten|e-?mails?)\W*$|\bgeen (?:berichten|e-?mails?)\b.*\b(?:meer|sturen|a\.?u\.?b|alstublieft)\b|\bniet (?:geïnteresseerd|geinteresseerd|meer (?:mailen|schrijven|benaderen|contacten))\b|\b(?:afmelden|uitschrijven)\b|\bverwijder (?:mij|ons|(?:mijn|onze) (?:[\w-]+ )?(?:gegevens|adres(?:sen)?|e-?mail\w*|naam))\b/i;
/**
 * The line of an answer that may ask to stop, or null. The lines quoted from Purser's own message are not read. It only
 * asks the owner (22 Dec 2026): "remove our test invoice" is no request to stop, so a person says which it is before
 * anything is erased.
 */
export function stopAsked(answer: string): string | null {
  const own = (l: string) => l.length > 15 && (plain(stopLine("en")).includes(l) || plain(stopLine("nl")).includes(l));
  return answer.split("\n").filter((l) => !/^\s*>/.test(l)).find((l) => STOP.test(l.trim()) && !own(plain(l)))?.trim().slice(0, 300) ?? null;
}
export const asksToStop = (answer: string): boolean => stopAsked(answer) !== null;
