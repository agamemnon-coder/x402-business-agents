// The settings the contract templates share (21 Dec 2026, the owner: one place for the choices a lawyer may change).
// Each template in docs/compliance/templates/ writes a choice as a placeholder, `{{name}}`; the site fills it in from
// here when it renders the template (src/redesign/legal.ts), in the template's own language. The templates' README holds
// the same values in its "Settings" table, and test/legal-contracts.test.ts holds the two equal, so a reader on GitHub
// sees what the site shows. Not legal advice: every value is the maintainer's proposal, "Counsel: open" until a lawyer
// confirms it (docs/compliance/templates/README.md).
//
// No I/O, no secret, nothing personal: the Worker may import it as it is.

/** Which text prevails when the English and the Dutch texts differ. */
export type PrevailingLanguage = "nl-for-dutch-customers" | "en" | "nl";
export type LegalLang = "en" | "nl";

export const LEGAL_SETTINGS = {
  /** The one language setting (default: the Dutch text prevails for a customer established in the Netherlands). Counsel: open. */
  prevailingLanguage: "nl-for-dutch-customers" as PrevailingLanguage,
  /** The court for disputes: the District Court of Rotterdam, the provider's seat. Counsel: open (Art. 108 Rv, kanton cases). */
  forum: { en: "the District Court of Rotterdam (Rechtbank Rotterdam), the Netherlands", nl: "de Rechtbank Rotterdam" },
  /** Notice before a change to the terms or a change to the service that reduces what the customer relies on. */
  changeNoticeDays: 30,
  /** Notice before a subprocessor is added or replaced (the DPA, clause 6). */
  subprocessorNoticeDays: 30,
  /** Notice before an audit or inspection (the DPA, clause 10). */
  auditNoticeDays: 30,
  /** Notice for ending the agreement without cause, by the provider. */
  terminationNoticeDays: 30,
  /** How long force majeure may last before either party may end the agreement. */
  forceMajeureDays: 60,
  /** A claim lapses this long after the customer knew or should have known of it. Counsel: open (6:237 sub h BW, reflexwerking). */
  claimPeriodMonths: 12,
  /** The fixed floor of the liability cap, in euros; 0: none (the cap is the fees paid). Counsel: open (6:248 lid 2 BW). */
  liabilityMinimumEur: 0,
  /** How long the duty of confidentiality lasts after the agreement ends. */
  confidentialityYears: 2,
  /** A data subject's request that reaches the processor is passed on within this many working days (the DPA, clause 7). */
  dsrForwardWorkingDays: 5,
} as const;

const days = (n: number, lang: LegalLang) => (lang === "nl" ? `${n} dagen` : `${n} days`);
const months = (n: number, lang: LegalLang) => (lang === "nl" ? `${n} maanden` : `${n} months`);
const years = (n: number, lang: LegalLang) => (lang === "nl" ? `${n} jaar` : `${n} years`);

/** The language clause's sentence for each setting, in each language. */
export const PREVAILING_WORDS: Record<PrevailingLanguage, Record<LegalLang, string>> = {
  "nl-for-dutch-customers": {
    en: "These terms are published in English and in Dutch. For a customer established in the Netherlands the Dutch text prevails if the two differ; for any other customer the English text prevails.",
    nl: "Deze voorwaarden zijn gepubliceerd in het Nederlands en in het Engels. Voor een klant die in Nederland is gevestigd gaat bij verschil de Nederlandse tekst voor; voor iedere andere klant gaat de Engelse tekst voor.",
  },
  en: {
    en: "These terms are published in English and in Dutch. If the two differ, the English text prevails.",
    nl: "Deze voorwaarden zijn gepubliceerd in het Nederlands en in het Engels. Bij verschil gaat de Engelse tekst voor.",
  },
  nl: {
    en: "These terms are published in English and in Dutch. If the two differ, the Dutch text prevails.",
    nl: "Deze voorwaarden zijn gepubliceerd in het Nederlands en in het Engels. Bij verschil gaat de Nederlandse tekst voor.",
  },
};

/** The liability cap's words, from the floor setting. */
function liabilityCap(lang: LegalLang, floor = LEGAL_SETTINGS.liabilityMinimumEur): string {
  if (lang === "nl") return `het bedrag dat u Purser voor de dienst heeft betaald in de twaalf maanden vóór de gebeurtenis die de schade veroorzaakte${floor > 0 ? `, of EUR ${floor} als dat hoger is` : ""}`;
  return `the fees you paid Purser for the service in the twelve months before the event that caused the loss${floor > 0 ? `, or EUR ${floor} if that is higher` : ""}`;
}

/** Every placeholder a template may use, and its words in each language. */
export const SETTING_TEXT: Record<string, (lang: LegalLang) => string> = {
  prevailing_language: (l) => PREVAILING_WORDS[LEGAL_SETTINGS.prevailingLanguage][l],
  forum: (l) => LEGAL_SETTINGS.forum[l],
  change_notice: (l) => days(LEGAL_SETTINGS.changeNoticeDays, l),
  subprocessor_notice: (l) => days(LEGAL_SETTINGS.subprocessorNoticeDays, l),
  audit_notice: (l) => days(LEGAL_SETTINGS.auditNoticeDays, l),
  termination_notice: (l) => days(LEGAL_SETTINGS.terminationNoticeDays, l),
  force_majeure: (l) => days(LEGAL_SETTINGS.forceMajeureDays, l),
  claim_period: (l) => months(LEGAL_SETTINGS.claimPeriodMonths, l),
  liability_cap: (l) => liabilityCap(l),
  confidentiality: (l) => years(LEGAL_SETTINGS.confidentialityYears, l),
  dsr_forward: (l) => (l === "nl" ? `${LEGAL_SETTINGS.dsrForwardWorkingDays} werkdagen` : `${LEGAL_SETTINGS.dsrForwardWorkingDays} working days`),
};

const PLACEHOLDER = /\{\{([a-z_]+)\}\}/g;

/** The placeholders a text uses, each once. */
export const placeholders = (md: string): string[] => [...new Set([...md.matchAll(PLACEHOLDER)].map((m) => m[1]!))];

/** A template's text with every placeholder filled in; an unknown placeholder is an error, never left as it is. */
export function fillSettings(md: string, lang: LegalLang): string {
  return md.replace(PLACEHOLDER, (_m, key: string) => {
    const f = SETTING_TEXT[key];
    if (!f) throw new Error(`legal settings: no setting "${key}" (src/lib/legalSettings.ts)`);
    return f(lang);
  });
}
