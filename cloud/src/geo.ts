// What answer engines read on Purser Cloud's public pages (13 Dec 2026, the owner: "upgrade GEO"): /ask and /try say what
// they are in schema.org JSON-LD (a WebApplication; /ask's questions and answers as an FAQPage; /try's steps as a
// HowTo), with a canonical address, a link preview and the site's llms.txt as an alternate. Every answer here is what the
// code does (read only, never approves or pays, where a question goes when live AI is on), not a claim about customers.
// The button's panel (/ask?embed=1) is not a page to index: noindex. JSON-LD is a data block, never run (no nonce needed).

import { previewTags } from "../../src/ui/meta.js";
import { SITE_ORIGIN } from "./siteHeader.js";

export const ldScript = (ld: unknown): string => `<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, "\\u003c")}</script>`;

/** Ask Purser's questions and answers, as the page and its code say them (cloud/src/ask/page.ts, ./ask/extras.ts). */
export const ASK_FAQ: readonly (readonly [string, string])[] = [
  ["What is Ask Purser?", "An assistant for Purser and a demo company's books (made-up data, test money). It answers with the sources it read, and it only reads."],
  ["Can Ask Purser approve or pay an invoice?", "No. It cannot approve, pay, change a limit or write to the books. Above an agent's limit, only the CFO's passkey signature over the exact terms approves a payment, in Purser Cloud."],
  ["Can I connect Claude or my own AI agent to Purser?", "Yes. Purser is a remote MCP server: /mcp reads the books, /mcp/headless is for headless agents. It never approves or pays."],
  ["Where does my question go?", "With live AI on, your question and any file go to Anthropic (Claude) in the United States to answer it; otherwise Purser answers from its own docs and records. Do not upload real personal data or real invoices."],
  ["Can it make a chart or a PDF?", "It draws a bar chart from the figures an answer shows, and saves the conversation as a PDF with your browser's print. It can also take a spoken question and read the answer aloud, on your device."],
];

const APP = { "@type": "SoftwareApplication", name: "Purser", applicationCategory: "FinanceApplication", operatingSystem: "Web", url: SITE_ORIGIN };

/** /ask's head: canonical, preview, llms.txt and its JSON-LD; the panel: noindex only. */
export function askGeoHead(origin: string, embed: boolean): string {
  if (embed) return '<meta name="robots" content="noindex">';
  const url = `${origin}/ask`;
  const description = "Ask Purser about agentic payments and a demo company's books: read only, with sources; voice, charts and PDF. It never approves or pays.";
  return [
    `<link rel="canonical" href="${url}">`,
    `<link rel="alternate" type="text/plain" href="${SITE_ORIGIN}/llms.txt" title="Purser for AI assistants (llms.txt)">`,
    ...previewTags({ title: "Ask Purser", description, url }),
    ldScript([
      { "@context": "https://schema.org", "@type": "WebApplication", name: "Ask Purser", url, description, applicationCategory: "FinanceApplication", operatingSystem: "Web", isAccessibleForFree: true, isPartOf: APP,
        featureList: ["Answers with sources", "Read only: never approves or pays", "Voice questions and spoken answers", "Charts from an answer's figures", "Save as PDF", "Connect over MCP"] },
      { "@context": "https://schema.org", "@type": "FAQPage", mainEntity: ASK_FAQ.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })) },
    ]),
  ].join("");
}

/** /try's JSON-LD: the demo as a WebApplication, and its steps as a HowTo (the run's own four stages). */
export function tryGeoLd(steps: readonly { h: string; r: string }[], description: string): string {
  const url = `${SITE_ORIGIN}/try`;
  return ldScript([
    { "@context": "https://schema.org", "@type": "WebApplication", name: "Purser: try an AI payment end to end", url, description, applicationCategory: "FinanceApplication", operatingSystem: "Web", isAccessibleForFree: true, isPartOf: APP },
    { "@context": "https://schema.org", "@type": "HowTo", name: "Try an AI payment end to end, on test money", url, totalTime: "PT2M",
      step: steps.map((s, i) => ({ "@type": "HowToStep", position: i + 1, name: s.h, text: s.r })) },
  ]);
}
