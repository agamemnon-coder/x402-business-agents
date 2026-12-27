// Search and answer engines (21 Dec 2026, the owner: purseragent.com should come up first when people or AI assistants
// search for Purser, its founder or its category, in English and Dutch). One table of the public pages' search titles,
// their short names for breadcrumbs, and the renderer files each is built from (for the sitemap's lastmod, written by
// `npm run seo:lastmod`). No imports but the site's origin: the site's Worker reads it through src/lib/siteIndex.ts.
//
// "Purser" alone is a common English word (a ship's officer), so the brand is said as "Purser AI" where a title needs
// it, and every title leads with the category a person searches for and ends with the brand. Nothing in this file is a
// figure: the pages' own descriptions, read from their records, stay as they are (src/redesign/seoHead.ts).

import { SITE_URL } from "../ui/siteUrl.js";

export interface SeoPage {
  /** The <title>: the category first, the brand last ("· Purser" or "· Purser AI"). */
  title: string;
  /** The page's short name, as a breadcrumb says it. */
  name: string;
  /** The parent page's path in the breadcrumb (default: Home). */
  parent?: string;
  /** A meta description in place of the page's own, only where the page's own does not say what Purser is. */
  description?: string;
  /** The page's language (default English). */
  lang?: "en" | "nl";
  /** The files the page is rendered from, for its lastmod (scripts/seo-lastmod.ts). */
  sources: readonly string[];
}

/** The brand as search results should read it, and the names it also goes by. */
export const BRAND = "Purser";
export const BRAND_ALIASES: readonly string[] = ["Purser AI", "Purser Agent"];
/** The one-line disambiguation, said in llms.txt, /facts.json, /for-agents' JSON-LD and /nl. */
export const BRAND_DISAMBIGUATION = "Purser (purseragent.com) is software for companies: AI agents that pay supplier invoices within the CFO's limits. Not the ship's officer called a purser.";
/** The category phrases people and assistants search for, in English and in Dutch. */
export const CATEGORY_PHRASES: { readonly en: readonly string[]; readonly nl: readonly string[] } = {
  en: ["AI agents that pay supplier invoices", "AI accounts payable with CFO approval", "AI agent payments with passkey approval", "accounts payable automation with AI agents", "spending limits for AI agents"],
  nl: ["AI-agents die leveranciersfacturen betalen", "crediteurenadministratie met AI", "crediteurenadministratie met goedkeuring door de CFO", "betalingen door AI-agents met passkey-goedkeuring"],
};

/** Home and the Dutch landing page. */
export const NL_PATH = "/nl";
export const HOME_PATH = "/home";
/** The questions people ask (src/redesign/faqPage.ts), in English and Dutch: each the other's alternate. */
export const FAQ_PATH = "/faq";
export const FAQ_NL_PATH = "/nl/faq";
/** Who makes Purser and why (24 Dec 2026, src/redesign/about.ts), in English and Dutch. */
export const ABOUT_PATH = "/about";
export const ABOUT_NL_PATH = "/nl/over-ons";
/**
 * The pages that exist in both languages (24 Dec 2026: only Home and /nl named each other). Each names both and x-default
 * (the English one), in its head (hreflangLinks) and in the sitemap. The binding legal pairs (/terms and /nl/voorwaarden,
 * and so on) are not here: they are served only once the Worker has the legal entity, and a head is built before that.
 */
export const HREFLANG_GROUPS: readonly { en: string; nl: string }[] = [
  { en: HOME_PATH, nl: NL_PATH },
  { en: ABOUT_PATH, nl: ABOUT_NL_PATH },
  { en: FAQ_PATH, nl: FAQ_NL_PATH },
  { en: "/acceptable-use", nl: "/nl/aanvaardbaar-gebruik" },
  { en: "/responsible-disclosure", nl: "/nl/kwetsbaarheid-melden" },
  { en: "/cookies", nl: "/nl/cookies" },
  { en: "/privacy-statement", nl: "/nl/privacy" },
  { en: "/ai", nl: "/nl/ai" },
  { en: "/disclaimer", nl: "/nl/disclaimer" },
  { en: "/answers/ai-agents-pay-supplier-invoices-safely", nl: "/answers/ai-agent-facturen-veilig-betalen" },
  { en: "/answers/supplier-new-bank-account", nl: "/answers/leverancier-nieuw-rekeningnummer" },
  { en: "/answers", nl: "/nl/antwoorden" },
  { en: "/answers/may-ai-pay-your-invoices", nl: "/answers/mag-ai-agent-facturen-betalen" },
];
/** The pair a page belongs to ("/" is Home), or null for a page in one language. */
export const hreflangGroupOf = (path: string) => HREFLANG_GROUPS.find((g) => g.en === (path === "/" ? HOME_PATH : path) || g.nl === path) ?? null;
/** The alternates a page names, itself among them; none for a page in one language. */
export function hreflangAlternates(path: string): { lang: "en" | "nl" | "x-default"; path: string }[] {
  const g = hreflangGroupOf(path);
  return g ? [{ lang: "en", path: g.en }, { lang: "nl", path: g.nl }, { lang: "x-default", path: g.en }] : [];
}

const R = "src/redesign/";
/** Every public page by its path (src/lib/siteIndex.ts INDEXABLE_PATHS holds the same paths; test/seo.test.ts both). */
export const SEO_PAGES: Readonly<Record<string, SeoPage>> = {
  "/": { title: "AI pays your invoices, your Face ID signs the big ones · Purser AI", name: "Home", sources: [`${R}home.ts`, `${R}homeDemo.ts`],
    description: "Purser AI is software for accounts payable: AI agents pay supplier invoices within the CFO's limits; above them the CFO signs the exact terms with Face ID." },
  "/home": { title: "AI pays your invoices, your Face ID signs the big ones · Purser AI", name: "Home", sources: [`${R}home.ts`, `${R}homeDemo.ts`],
    description: "Purser AI is software for accounts payable: AI agents pay supplier invoices within the CFO's limits; above them the CFO signs the exact terms with Face ID." },
  "/nl": { title: "AI voor je crediteurenadministratie: jij tekent · Purser AI", name: "Nederlands", lang: "nl", sources: [`${R}nl.ts`] },
  "/watch": { title: "Demo video: AI agents pay invoices within CFO limits · Purser", name: "Demo video", sources: [`${R}filmWatch.ts`] },
  "/proof": { title: "Proof: every AI agent payment with its record · Purser", name: "Proof", sources: [`${R}proof.ts`] },
  "/verify": { title: "Verify an AI agent payment's passkey signature · Purser", name: "Verify a payment", sources: ["src/proof/verifyPage.ts"] },
  // 24 Dec 2026: the game: a visitor changes a bill and the product's own checks answer.
  "/rob": { title: "Try to rob Purser: test invoice fraud checks yourself · Purser", name: "Try to rob Purser", sources: [`${R}rob.ts`, "src/rob/view.ts"] },
  "/runs": { title: "Live runs of AI agent payments, newest first · Purser", name: "Live runs", parent: "/proof", sources: [`${R}runs.ts`] },
  "/trace": { title: "Trace an AI agent payment, step by step · Purser", name: "Trace a payment", parent: "/proof", sources: [`${R}trace.ts`] },
  "/security": { title: "Security for AI agent payments: limits, passkeys, audit · Purser", name: "Security", sources: [`${R}security.ts`] },
  "/docs": { title: "Docs and API for AI agent payments: MCP, REST, A2A · Purser", name: "Docs and API", sources: [`${R}docs.ts`] },
  "/books": { title: "AI bookkeeping: agent payments booked to the ledger · Purser", name: "Books", sources: [`${R}booksPage.ts`] },
  "/status": { title: "Service status and latest live runs · Purser", name: "Status", sources: [`${R}status.ts`] },
  "/airwallex": { title: "AI agent payments on Airwallex: cards, FX, payouts · Purser", name: "Airwallex", sources: [`${R}partners.ts`] },
  "/airwallex/calls": { title: "Every Airwallex sandbox API call by AI agents · Purser", name: "Airwallex API calls", parent: "/airwallex", sources: [`${R}awxTrailPage.ts`] },
  "/alta": { title: "On-chain spending mandates for AI agents on Alta · Purser", name: "Alta", sources: [`${R}partners.ts`] },
  "/visa": { title: "One-time card payments by AI agents, in a sandbox · Purser", name: "Visa", sources: [`${R}partners.ts`] },
  "/claude": { title: "Claude AI agents that decide payment exceptions · Purser", name: "Claude", sources: [`${R}claudePage.ts`] },
  "/business": { title: "AI accounts payable pilot for companies, free for 30 days · Purser AI", name: "For companies", sources: [`${R}business.ts`] },
  "/one-pager": { title: "AI agents pay suppliers, the CFO stays in control: one-pager · Purser", name: "One-pager", parent: "/business", sources: [`${R}business.ts`] },
  "/privacy": { title: "Privacy and GDPR for AI agent payments, built in the EU · Purser", name: "Privacy", sources: [`${R}privacy.ts`] },
  "/for-agents": { title: "Guide for AI assistants and buying agents · Purser AI", name: "For agents", sources: [`${R}forAgents.ts`] },
  "/partners/airwallex": { title: "Airwallex sandbox: what ran with AI agents · Purser", name: "Purser on Airwallex", parent: "/airwallex", sources: [`${R}partnersAirwallex.ts`] },
  "/connections": { title: "Connections: Airwallex, Alta, Visa, books, AI and chat · Purser", name: "Connections", sources: [`${R}connectionsPage.ts`, "cloud/src/connections.ts"] },
  "/faq": { title: "Questions about AI paying your bills, answered plainly · Purser", name: "Questions", sources: [`${R}faqPage.ts`, "src/lib/faq.ts"] },
  "/nl/faq": { title: "Vragen over AI die je facturen betaalt, eerlijk beantwoord · Purser", name: "Vragen", parent: "/nl", lang: "nl", sources: [`${R}faqPage.ts`, "src/lib/faq.ts"] },
  "/pilot-scope": { title: "Pilot scope for AI accounts payable, in a sandbox · Purser", name: "Pilot scope", parent: "/business", sources: [`${R}pilotScope.ts`] },
  // 24 Dec 2026: who makes Purser and why (src/redesign/about.ts).
  "/about": { title: "About us: who makes Purser, and why · Purser AI", name: "About", sources: [`${R}about.ts`, `${R}aboutPicture.ts`] },
  "/nl/over-ons": { title: "Over ons: wie Purser maakt, en waarom · Purser AI", name: "Over ons", parent: "/nl", lang: "nl", sources: [`${R}about.ts`, `${R}aboutPicture.ts`] },
  "/press": { title: "Press: Airwallex Agentic Banking Hackathon awards · Purser AI", name: "Press", sources: [`${R}press.ts`, "docs/evidence/airwallex-hackathon-2026.json"] },
  "/bank-check": { title: "The bank's own check of a signed AI payment · Purser", name: "Bank check", sources: [`${R}bankCheck.ts`, "src/bankcheck/check.ts"] },
  "/nl/pers": { title: "Pers: prijzen, teksten en lastige vragen · Purser", name: "Pers", lang: "nl", sources: [`${R}press.ts`] },
  "/fraud-test": { title: "The fraud test: 2,018 made-up invoices, every miss shown · Purser", name: "Fraud test", sources: [`${R}fraudTest.ts`, "docs/evals/series.json"] },
  "/trust": { title: "Trust: privacy and security answers for buyers · Purser", name: "Trust", sources: [`${R}trust.ts`] },
  // 21 Dec 2026: the answer pages (src/redesign/answers.ts), each from docs/growth/answers/.
  "/answers": { title: "Answers: AI agents paying supplier invoices · Purser AI", name: "Answers", sources: [`${R}answers.ts`, "src/lib/answerPaths.ts"] },
  "/nl/antwoorden": { title: "Antwoorden over facturen, rekeningnummers en AI · Purser AI", name: "Antwoorden", parent: "/nl", lang: "nl", sources: [`${R}answers.ts`, "src/lib/answerPaths.ts"] },
  "/answers/supplier-new-bank-account": { title: "Supplier changed bank account: what to do · Purser AI", name: "A supplier's new bank account", sources: [`${R}answers.ts`, "docs/growth/answers/supplier-new-bank-account.md"] },
  "/answers/leverancier-nieuw-rekeningnummer": { title: "Leverancier heeft nieuw rekeningnummer: wat nu? · Purser AI", name: "Een nieuw rekeningnummer", parent: "/nl/antwoorden", lang: "nl", sources: [`${R}answers.ts`, "docs/growth/answers/leverancier-nieuw-rekeningnummer.md"] },
  "/answers/betaald-op-vals-rekeningnummer": { title: "Betaald op vals rekeningnummer: opnieuw betalen? · Purser AI", name: "Betaald op een vals rekeningnummer", parent: "/nl/antwoorden", lang: "nl", sources: [`${R}answers.ts`, "docs/growth/answers/betaald-op-vals-rekeningnummer.md"] },
  "/answers/terugbelformulier-nieuw-rekeningnummer": { title: "Terugbelformulier nieuw rekeningnummer leverancier · Purser AI", name: "Terugbelformulier", parent: "/nl/antwoorden", lang: "nl", sources: [`${R}answers.ts`, "docs/growth/answers/terugbelformulier-nieuw-rekeningnummer.md"] },
  "/answers/dubbele-factuur-voorkomen": { title: "Dubbele factuur voorkomen: zes stappen · Purser AI", name: "Dubbele factuur", parent: "/nl/antwoorden", lang: "nl", sources: [`${R}answers.ts`, "docs/growth/answers/dubbele-factuur-voorkomen.md"] },
  "/answers/may-ai-pay-your-invoices": { title: "May AI pay your invoices? Who says yes · Purser AI", name: "May AI pay your invoices?", sources: [`${R}answers.ts`, "docs/growth/answers/may-ai-pay-your-invoices.md"] },
  "/answers/mag-ai-agent-facturen-betalen": { title: "Mag AI facturen betalen voor je bedrijf? · Purser AI", name: "Mag AI je facturen betalen?", parent: "/nl/antwoorden", lang: "nl", sources: [`${R}answers.ts`, "docs/growth/answers/mag-ai-agent-facturen-betalen.md"] },
  "/answers/ai-agents-pay-supplier-invoices-safely": { title: "How can AI agents pay supplier invoices safely? · Purser AI", name: "Paying invoices safely", sources: [`${R}answers.ts`, "docs/growth/answers/ai-agents-pay-supplier-invoices-safely.md"] },
  "/answers/what-is-agentic-accounts-payable": { title: "What is agentic accounts payable? · Purser AI", name: "Agentic accounts payable", sources: [`${R}answers.ts`, "docs/growth/answers/what-is-agentic-accounts-payable.md"] },
  "/answers/cfo-passkey-signature-ai-payment": { title: "How a CFO signs an AI payment with a passkey · Purser AI", name: "CFO passkey signature", sources: [`${R}answers.ts`, "docs/growth/answers/cfo-passkey-signature-ai-payment.md"] },
  "/answers/ai-agent-spending-limits": { title: "AI agent spending limits: how they work · Purser AI", name: "Spending limits", sources: [`${R}answers.ts`, "docs/growth/answers/ai-agent-spending-limits.md"] },
  "/answers/x402-vs-card-payments-for-agents": { title: "x402 vs card payments for AI agents · Purser AI", name: "x402 vs cards", sources: [`${R}answers.ts`, "docs/growth/answers/x402-vs-card-payments-for-agents.md"] },
  "/answers/ai-agent-facturen-veilig-betalen": { title: "Hoe laat je een AI-agent veilig facturen betalen? · Purser AI", name: "Facturen veilig betalen", parent: "/nl/antwoorden", lang: "nl", sources: [`${R}answers.ts`, "docs/growth/answers/ai-agent-facturen-veilig-betalen.md"] },
  // 21 Dec 2026: the legal pages (src/redesign/legal.ts), each built from its compliance record; /terms and /dpa only while live.
  "/legal": { title: "Legal: privacy, sub-processors, retention, incidents · Purser", name: "Legal", sources: [`${R}legal.ts`] },
  "/subprocessors": { title: "Sub-processors: who processes data for Purser · Purser", name: "Sub-processors", sources: [`${R}legal.ts`, "docs/compliance/third-parties.json"] },
  "/retention": { title: "Data retention: what Purser keeps and for how long · Purser", name: "Retention", sources: [`${R}legal.ts`, "docs/privacy/retention.md", "src/compliance/retention.ts"] },
  "/incidents": { title: "Security incidents and data breaches: how Purser responds · Purser", name: "Incidents", sources: [`${R}legal.ts`, "docs/compliance/incident-response.md", "docs/compliance/breach-register.md"] },
  "/terms": { title: "Terms of service for Purser Cloud (B2B) · Purser", name: "Terms", sources: [`${R}legal.ts`, "docs/compliance/templates/terms-of-service.md"] },
  "/dpa": { title: "Data processing agreement (GDPR Art. 28) · Purser", name: "DPA", sources: [`${R}legal.ts`, "docs/compliance/templates/dpa.md"] },
  "/subprocessor-changes": { title: "Sub-processor changes: what changed and when · Purser", name: "Sub-processor changes", sources: [`${R}legal.ts`, "docs/compliance/templates/subprocessor-changes.md"] },
  "/acceptable-use": { title: "Acceptable use policy for Purser Cloud · Purser", name: "Acceptable use", sources: [`${R}legal.ts`, "docs/compliance/templates/acceptable-use.md"] },
  "/responsible-disclosure": { title: "Responsible disclosure: report a vulnerability · Purser", name: "Responsible disclosure", sources: [`${R}legal.ts`, "docs/compliance/templates/responsible-disclosure.md"] },
  "/privacy-statement": { title: "Privacy statement: what we keep about you · Purser", name: "Privacy statement", sources: [`${R}legal.ts`, "docs/compliance/templates/privacy-statement.md"] },
  "/ai": { title: "How Purser uses AI, and what AI may never do · Purser", name: "How Purser uses AI", sources: [`${R}legal.ts`, "docs/compliance/templates/ai-statement.md"] },
  "/disclaimer": { title: "Disclaimer and trademarks: software, not a bank · Purser", name: "Disclaimer", sources: [`${R}legal.ts`, "docs/compliance/templates/disclaimer.md"] },
  "/nl/privacy": { title: "Privacyverklaring: wat we over je bewaren · Purser", name: "Privacyverklaring", lang: "nl", sources: [`${R}legal.ts`, "docs/compliance/templates/privacyverklaring.md"] },
  "/nl/ai": { title: "Hoe Purser AI gebruikt, en wat AI nooit mag · Purser", name: "Hoe Purser AI gebruikt", lang: "nl", sources: [`${R}legal.ts`, "docs/compliance/templates/ai-verklaring.md"] },
  "/nl/disclaimer": { title: "Disclaimer en merken: software, geen bank · Purser", name: "Disclaimer", lang: "nl", sources: [`${R}legal.ts`, "docs/compliance/templates/disclaimer-nl.md"] },
  "/cookies": { title: "Cookie statement: no tracking cookies · Purser", name: "Cookies", sources: [`${R}legal.ts`, "docs/compliance/templates/cookie-statement.md"] },
  "/nl/aanvaardbaar-gebruik": { title: "Aanvaardbaar gebruik van Purser Cloud · Purser", name: "Aanvaardbaar gebruik", lang: "nl", sources: [`${R}legal.ts`, "docs/compliance/templates/aanvaardbaar-gebruik.md"] },
  "/nl/kwetsbaarheid-melden": { title: "Kwetsbaarheid melden (coordinated vulnerability disclosure) · Purser", name: "Kwetsbaarheid melden", lang: "nl", sources: [`${R}legal.ts`, "docs/compliance/templates/kwetsbaarheid-melden.md"] },
  "/nl/cookies": { title: "Cookieverklaring: geen trackingcookies · Purser", name: "Cookieverklaring", lang: "nl", sources: [`${R}legal.ts`, "docs/compliance/templates/cookieverklaring.md"] },
  "/pilot-agreement": { title: "Pilot agreement for Purser Cloud (test money) · Purser", name: "Pilot agreement", sources: [`${R}legal.ts`, "docs/compliance/templates/pilot-agreement.md"] },
  "/service-levels": { title: "Service levels for Purser Cloud · Purser", name: "Service levels", sources: [`${R}legal.ts`, "docs/compliance/templates/service-levels.md"] },
  "/nl/voorwaarden": { title: "Algemene voorwaarden van Purser Cloud (B2B) · Purser", name: "Algemene voorwaarden", lang: "nl", sources: [`${R}legal.ts`, "docs/compliance/templates/algemene-voorwaarden.md"] },
  "/nl/verwerkersovereenkomst": { title: "Verwerkersovereenkomst (art. 28 AVG) · Purser", name: "Verwerkersovereenkomst", lang: "nl", sources: [`${R}legal.ts`, "docs/compliance/templates/verwerkersovereenkomst.md"] },
  "/nl/pilotovereenkomst": { title: "Pilotovereenkomst voor Purser Cloud (testgeld) · Purser", name: "Pilotovereenkomst", lang: "nl", sources: [`${R}legal.ts`, "docs/compliance/templates/pilotovereenkomst.md"] },
  "/nl/serviceniveau": { title: "Serviceniveau van Purser Cloud · Purser", name: "Serviceniveau", lang: "nl", sources: [`${R}legal.ts`, "docs/compliance/templates/serviceniveau.md"] },
  "/agents/sourcing": { title: "Sourcing agent: AI spending limits and payments · Purser", name: "Sourcing agent", sources: [`${R}agents.ts`] },
  "/agents/support": { title: "Support agent: AI spending limits and payments · Purser", name: "Support agent", sources: [`${R}agents.ts`] },
  "/agents/treasury": { title: "Treasury agent: AI spending limits and payments · Purser", name: "Treasury agent", sources: [`${R}agents.ts`] },
};

/** A public page's search entry; undefined for a path that is not a public page. */
export const seoPage = (path: string): SeoPage | undefined => (Object.hasOwn(SEO_PAGES, path) ? SEO_PAGES[path] : undefined);

/** The <link rel="alternate" hreflang> tags of a page in two languages; "" for any other page. */
export function hreflangLinks(path: string, site = SITE_URL): string {
  return hreflangAlternates(path).map((h) => `<link rel="alternate" hreflang="${h.lang}" href="${site}${h.path}">`).join("\n");
}
