// What answer engines read on /ask (13 Dec 2026, the owner: "upgrade GEO"): what it is in schema.org JSON-LD (a
// WebApplication and its questions and answers as an FAQPage), a canonical address, a link preview and the site's
// llms.txt as an alternate (/try's canonical page is the site's, whose pages carry their own JSON-LD). Every answer here is what the
// code does (read only, never approves or pays, where a question goes when live AI is on), not a claim about customers.
// The button's panel (/ask?embed=1) is not a page to index: noindex. JSON-LD is a data block, never run (no nonce needed).

import { previewTags } from "../../src/ui/meta.js";
import { SITE_ORIGIN } from "./siteHeader.js";

export const ldScript = (ld: unknown, nonce = ""): string => `<script type="application/ld+json"${nonce ? ` nonce="${nonce}"` : ""}>${JSON.stringify(ld).replace(/</g, "\\u003c")}</script>`;

/** Ask Purser's questions and answers, as the page and its code say them (cloud/src/ask/page.ts, ./ask/extras.ts). */
export const ASK_FAQ: readonly (readonly [string, string])[] = [
  ["What is Ask Purser?", "An assistant for Purser and a demo company's books (made-up data, test money). It answers with the sources it read, and it only reads."],
  ["Can Ask Purser approve or pay an invoice?", "No. It cannot approve, pay, change a limit or write to the books. Above an agent's limit, only the CFO's passkey signature over the exact terms approves a payment, in Purser Cloud."],
  ["Can I connect Claude or my own AI agent to Purser?", "Yes. Purser is a remote MCP server: /mcp reads the books, /mcp/headless is for headless agents. It never approves or pays."],
  ["Where does my question go?", "With live AI on, your question and any file go to Anthropic (Claude) in the United States to answer it; otherwise Purser answers from its own docs and records. Do not upload real personal data or real invoices."],
  ["Can it make a chart or a PDF?", "It draws a bar chart from the figures an answer shows, and saves the conversation as a PDF with your browser's print. It can also take a spoken question and read the answer aloud, on your device."],
];

const APP = { "@type": "SoftwareApplication", name: "Purser", applicationCategory: "FinanceApplication", operatingSystem: "Web", url: SITE_ORIGIN };

/** /ask's head: its one canonical address (the site's, though three hosts answer /ask), preview, llms.txt and its JSON-LD; the panel: noindex only. */
export function askGeoHead(embed: boolean, nonce = ""): string {
  if (embed) return '<meta name="robots" content="noindex">';
  const url = `${SITE_ORIGIN}/ask`;
  const description = "Ask Purser about agentic payments and a demo company's books: read only, with sources; voice, charts and PDF. It never approves or pays.";
  return [
    `<link rel="canonical" href="${url}">`,
    `<link rel="alternate" type="text/plain" href="${SITE_ORIGIN}/llms.txt" title="Purser for AI assistants (llms.txt)">`,
    ...previewTags({ title: "Ask Purser", description, url }),
    ldScript([
      { "@context": "https://schema.org", "@type": "WebApplication", name: "Ask Purser", url, description, applicationCategory: "FinanceApplication", operatingSystem: "Web", isAccessibleForFree: true, isPartOf: APP,
        featureList: ["Answers with sources", "Read only: never approves or pays", "Voice questions and spoken answers", "Charts from an answer's figures", "Save as PDF", "Connect over MCP"] },
      { "@context": "https://schema.org", "@type": "FAQPage", mainEntity: ASK_FAQ.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })) },
    ], nonce),
  ].join("");
}
