// The answer pages' addresses (src/redesign/answers.ts, 21 Dec 2026), in a module with no file reads, so the site's
// Worker (worker/src/core.ts) and the sitemap's list (src/lib/siteIndex.ts) can import them. Each slug is a file in
// docs/growth/answers/ and a page at /answers/<slug>.

export const ANSWERS_PATH = "/answers";
/** The Dutch overview (24 Dec 2026): the Dutch answers, in Dutch; the pair of /answers (src/lib/seo.ts HREFLANG_GROUPS). */
export const ANSWERS_NL_PATH = "/nl/antwoorden";

/** The answer pages, in the order /answers lists them: each one's slug (its file and its address) and language. */
export const ANSWERS: readonly { slug: string; lang: "en" | "nl" }[] = [
  { slug: "supplier-new-bank-account", lang: "en" },
  { slug: "leverancier-nieuw-rekeningnummer", lang: "nl" },
  // 24 Dec 2026: what people type about invoices (the search plan), each from a checked draft with its sources.
  { slug: "betaald-op-vals-rekeningnummer", lang: "nl" },
  { slug: "terugbelformulier-nieuw-rekeningnummer", lang: "nl" },
  { slug: "dubbele-factuur-voorkomen", lang: "nl" },
  { slug: "may-ai-pay-your-invoices", lang: "en" },
  { slug: "mag-ai-agent-facturen-betalen", lang: "nl" },
  { slug: "ai-agents-pay-supplier-invoices-safely", lang: "en" },
  { slug: "what-is-agentic-accounts-payable", lang: "en" },
  { slug: "cfo-passkey-signature-ai-payment", lang: "en" },
  { slug: "ai-agent-spending-limits", lang: "en" },
  { slug: "x402-vs-card-payments-for-agents", lang: "en" },
  { slug: "ai-agent-facturen-veilig-betalen", lang: "nl" },
];

export const answerPath = (slug: string) => `${ANSWERS_PATH}/${slug}`;
/** A page's key in the bundle ("index", "nl", or the slug) as its address, and back; null for an address that is no answer page's. */
export const answerPathOf = (key: string) => (key === "index" ? ANSWERS_PATH : key === "nl" ? ANSWERS_NL_PATH : answerPath(key));
export function answerKeyOf(path: string): string | null {
  if (path === ANSWERS_PATH) return "index";
  if (path === ANSWERS_NL_PATH) return "nl";
  const slug = /^\/answers\/([a-z0-9-]{3,80})$/.exec(path)?.[1];
  return slug && slug !== "index" ? slug : null;
}
/** /answers, its Dutch overview and every answer's address, for the sitemap's list of public pages. */
export const ANSWER_PATHS: readonly string[] = [ANSWERS_PATH, ANSWERS_NL_PATH, ...ANSWERS.map((a) => answerPath(a.slug))];
