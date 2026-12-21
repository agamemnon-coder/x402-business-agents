// One outreach message, put together by code (21 Dec 2026): the opening is the Writer agent's when it passed the checks
// (./agents.ts askOpening), else code's own from the facts; every other line is fixed or from the list, in the order the
// outreach rules ask (docs/compliance/marketing-outreach.md, Do 3 to 7). What comes out still goes through the checker
// (./rules.ts), as a draft the owner changed does.
import { claimById, DEFAULT_CLAIMS, SANDBOX_LINE, type Lang } from "./claims.js";
import type { Fact, Opening } from "./agents.js";
import { foundLine, privacyLine, signature, stopLine, whoLine, type Contact, type DraftKind, type Sender } from "./rules.js";

export interface Message { subject: string; text: string }

const QUESTION: Record<Lang, string> = {
  en: "Would a test with a few of your own invoices be useful to you?",
  nl: "Zou een test met een paar van uw eigen facturen nuttig voor u zijn?",
};
const SUBJECT: Record<Lang, (company: string) => string> = { en: (c) => `Supplier invoices at ${c}`, nl: (c) => `Leveranciersfacturen bij ${c}` };

/** Code's own opening: the strongest thing the page says, in the company's words, or nothing about them at all. */
export function plainSituation(host: string, facts: readonly Fact[], lang: Lang): string {
  const best = ["invoices", "currencies", "size", "airwallex"].map((id) => facts.find((f) => f.id === id && f.answer === "yes")).find(Boolean);
  if (!best) return lang === "en" ? "I came across your company and have one question about how you pay suppliers." : "Ik kwam uw bedrijf tegen en heb één vraag over hoe u leveranciers betaalt.";
  const quote = best.quote.replace(/["“”„]/g, "'").replace(/[.\s]+$/, "");
  return lang === "en" ? `On ${host} I read: "${quote}".` : `Op ${host} las ik: "${quote}".`;
}

export function firstMessage(o: { company: string; host: string; facts: readonly Fact[]; opening: Opening | null; contact: Contact; sender: Sender; lang: Lang }): Message {
  const { lang, sender, contact } = o;
  const picked = (o.opening?.claims.length ? o.opening.claims : DEFAULT_CLAIMS).map((id) => claimById(id)?.[lang]).filter(Boolean);
  return {
    subject: SUBJECT[lang](o.company),
    text: [
      lang === "en" ? "Hello," : "Goedendag,",
      o.opening?.situation ?? plainSituation(o.host, o.facts, lang),
      `${whoLine(sender, lang)} ${picked.join(" ")}`,
      SANDBOX_LINE[lang],
      o.opening?.question ?? QUESTION[lang],
      `${foundLine(contact, lang)} ${stopLine(lang)}\n${privacyLine(lang)}`,
      signature(sender),
    ].join("\n\n"),
  };
}

const LAST: Record<Lang, Record<"followup1" | "followup2", string>> = {
  en: { followup1: "No answer is fine too.", followup2: "After this message I stop." },
  nl: { followup1: "Geen antwoord is ook goed.", followup2: "Na dit bericht stop ik." },
};
/** A follow-up: shorter than the first, the same sender, the same way out. No model writes it. */
export function followUp(o: { company: string; kind: Exclude<DraftKind, "first">; firstSentAt: number; sender: Sender; lang: Lang }): Message {
  const { lang, sender, kind } = o;
  const day = new Date(o.firstSentAt).toLocaleDateString(lang === "en" ? "en-GB" : "nl-NL", { day: "numeric", month: "long", timeZone: "UTC" });
  return {
    subject: SUBJECT[lang](o.company),
    text: [
      lang === "en" ? "Hello," : "Goedendag,",
      lang === "en" ? `On ${day} I wrote to you about supplier invoices. ${QUESTION.en}` : `Op ${day} schreef ik u over leveranciersfacturen. ${QUESTION.nl}`,
      `${whoLine(sender, lang)} ${SANDBOX_LINE[lang]}`,
      `${LAST[lang][kind]} ${stopLine(lang)}\n${privacyLine(lang)}`,
      signature(sender),
    ].join("\n\n"),
  };
}
