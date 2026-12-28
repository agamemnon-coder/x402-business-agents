// The committed pages of the breach desk, from the same words the desk uses: docs/compliance/breach-law.md (the rules
// with their source and the day it was read, what a lawyer must confirm, the owner's choices; src/breach/law.ts) and
// the one page to print, breach-card.nl.html and breach-card.en.html (cloud/src/breach/card.ts).
//   npm run breach:pages              writes them; test/breach-rules.test.ts holds the committed ones equal
import { writeFileSync } from "node:fs";
import { breachCard } from "../cloud/src/breach/card.js";
import { LAWYER, OWNER_CHOICES, RULES } from "../src/breach/law.js";

export function breachPages(): Record<string, string> {
  const law = `# What the law asks when data leaks

Written by \`npm run breach:pages\` from \`src/breach/law.ts\`; do not edit by hand. Not legal advice: each rule was read at
its source on the day beside it, and the last lists say what is not settled.

Purser has two roles, with two clocks and two receivers. For a customer's data it is the **processor**: it tells the
customer, and the customer decides about the supervisor. For its own data (site, pilot requests, its log) it is the
**controller**: it reports to the Autoriteit Persoonsgegevens (AP) itself.

| Rule | Whose duty | What it says | Read |
| --- | --- | --- | --- |
${RULES.map((r) => `| [${r.article}](${r.link}) | ${r.duty === "purser" ? "Purser" : "The customer"} | ${r.says.en} | ${r.read} |`).join("\n")}

## A lawyer must still confirm

${LAWYER.map((w) => `- ${w.en}`).join("\n")}

## The owner's choice

None of these is told to a customer as a promise.

${OWNER_CHOICES.map((w) => `- ${w.en}`).join("\n")}
`;
  return { "docs/compliance/breach-law.md": law, "docs/compliance/breach-card.nl.html": breachCard("nl", null), "docs/compliance/breach-card.en.html": breachCard("en", null) };
}

if (process.argv[1]?.endsWith("breach-pages.ts")) for (const [path, text] of Object.entries(breachPages())) { writeFileSync(path, text); console.log(path); }
