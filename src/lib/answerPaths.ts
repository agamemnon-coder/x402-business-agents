// The answer pages' addresses (src/redesign/answers.ts, 21 Dec 2026), in a module with no file reads, so the site's
// Worker (worker/src/core.ts) and the sitemap's list (src/lib/siteIndex.ts) can import them. Each slug is a file in
// docs/growth/answers/ and a page at /answers/<slug>.

export const ANSWERS_PATH = "/answers";

/** The answer pages, in the order /answers lists them: each one's slug (its file and its address) and language. */
export const ANSWERS: readonly { slug: string; lang: "en" | "nl" }[] = [
  { slug: "supplier-new-bank-account", lang: "en" },
  { slug: "leverancier-nieuw-rekeningnummer", lang: "nl" },
  { slug: "ai-agents-pay-supplier-invoices-safely", lang: "en" },
  { slug: "what-is-agentic-accounts-payable", lang: "en" },
  { slug: "cfo-passkey-signature-ai-payment", lang: "en" },
  { slug: "ai-agent-spending-limits", lang: "en" },
  { slug: "x402-vs-card-payments-for-agents", lang: "en" },
  { slug: "ai-agent-facturen-veilig-betalen", lang: "nl" },
];

export const answerPath = (slug: string) => `${ANSWERS_PATH}/${slug}`;
/** /answers and every answer's address, for the sitemap's list of public pages. */
export const ANSWER_PATHS: readonly string[] = [ANSWERS_PATH, ...ANSWERS.map((a) => answerPath(a.slug))];
