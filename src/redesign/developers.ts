// /developers (13 Dec 2026, site v2; the owner: "a Developers page: API, MCP, A2A, SDK, quick start"). What a builder or
// an AI agent connects to, each with the one call that starts it, and the line that never moves: an integration can
// read, propose and check; only the CFO's passkey approves. Every address here is one the site or Purser Cloud serves
// today; what is built but not tested live says so (docs/integrations/README.md).

import { PURSER_CLOUD_MCP, PURSER_CLOUD_URL, DEMO_CONNECTOR_TOKEN } from "../ui/more.js";
import { SITE_URL } from "../ui/siteUrl.js";
import { labelPill, outLink, productPage, siteLink } from "./productPage.js";
import { codeHtml, headHtml, heroHtml, KIT_CSS } from "./siteKit.js";
import { esc, icon } from "./ui.js";

const REPO = "https://github.com/agamemnon-coder/x402-business-agents";
const blob = (p: string) => `${REPO}/blob/main/${p}`;

/** The doors, each with what it does, its state and where it is documented. */
export const DEV_DOORS: { icon: string; title: string; text: string; tag: string; links: [string, string, boolean][] }[] = [
  { icon: "link-2", title: "REST API", text: "Invoices, proposals, payments, the books and webhooks, described by OpenAPI. Keys carry scopes (read, sync, propose, admin); no key ever holds approve.", tag: "live, test money", links: [[`${PURSER_CLOUD_URL}v1/openapi.json`, "OpenAPI", true], [blob("docs/connections.md"), "Connections", true]] },
  { icon: "bot", title: "MCP for Claude and other AI clients", text: "A remote MCP server: read the books, see what waits for the CFO's Face ID, explain a payment. It never approves or pays.", tag: "live", links: [[`${SITE_URL}/.well-known/mcp.json`, "mcp.json", true], [blob("docs/connect-any-ai.md"), "Connect any AI", true]] },
  { icon: "users", title: "A2A for other agents", text: "An agent card with three public skills: check an agent's spend against its passport, Know Your Agent, a company's agent keys (Ed25519 + ML-DSA-65).", tag: "built, not tested live", links: [[`${SITE_URL}/.well-known/agent-card.json`, "Agent card", true], [blob("docs/integrations/agent-passports.md"), "Agent passports", true]] },
  { icon: "package", title: "SDKs", text: "TypeScript (purser-client on npm) and Python: list payable invoices, propose a payment, follow it until the CFO signs.", tag: "built, not tested live", links: [[blob("sdk/typescript/README.md"), "TypeScript", true], [blob("sdk/python/README.md"), "Python", true]] },
  { icon: "zap", title: "Webhooks out", text: "approval.needed, payment.paid, books.closed: each signed with HMAC-SHA256. Check the signature first, then read the object.", tag: "live, test money", links: [[blob("docs/integrations/README.md#webhooks-out"), "Webhooks", true]] },
  { icon: "sliders-horizontal", title: "Dry run", text: "Would this payment pass? Who must act before Purser pays it, under the default rules, and why. Nothing is stored or paid.", tag: "live", links: [[`${SITE_URL}/for-agents/simulate?amount_eur=1250.00&payee=new`, "Try it", true]] },
];

const SDK_TS = `npm i purser-client

import { Purser } from "purser-client";
const purser = new Purser({ baseUrl: process.env.PURSER_BASE_URL!, apiKey: process.env.PURSER_API_KEY! });

for (const inv of await purser.listPayableInvoices()) {
  const p = await purser.proposePayment(inv.id);   // a proposal, never a payment
  console.log(p);                                  // the CFO signs it with Face ID
}`;

const MCP = `# Claude, ChatGPT, Cursor or any MCP client: add a remote server
URL:   ${PURSER_CLOUD_MCP}
Token: ${DEMO_CONNECTOR_TOKEN}     # the demo company's public, read-only token

Then ask: "What needs my Face ID?"`;

const DRY = `curl "${SITE_URL}/for-agents/simulate?amount_eur=1250.00&payee=new"
# { "verdict": "cfo_face_id", "says": "The CFO signs with Face ID: ...", "nothing_paid": true, ... }`;

const A2A = `curl ${SITE_URL}/.well-known/agent-card.json
curl ${SITE_URL}/agents/index.json      # capabilities, integrations, security, limitations, status, changelog`;

export const DEVELOPERS_LEAD = "Connect your AI, your agents and your systems to Purser. They read, propose and check; above the limit only the CFO's passkey approves.";

export function developersPage(): string {
  const doors = `<section class="sk-sec" id="doors">${headHtml("Connect", "Every way in", "Every door is scoped: none of them approves a payment.", "doors-h")}
  <div class="sk-grid dv-3">${DEV_DOORS.map((d) => `<article class="sk-card"><div class="sk-top"><span class="sk-ic">${icon(d.icon, 20)}</span><span class="sk-tag">${esc(d.tag)}</span></div><h3>${esc(d.title)}</h3><p>${esc(d.text)}</p><div class="sk-links">${d.links.map(([h, l, out]) => (out ? outLink(h, l) : siteLink(h, l))).join("")}</div></article>`).join("")}</div></section>`;
  const quick = `<section class="sk-sec" id="quick-start">${headHtml("Quick start", "Five minutes, test money", "Copy, run, and see what Purser answers. The demo company is made of demo data.", "quick-h")}
  <div class="sk-grid g2">
    <div class="dv-step"><p class="dv-n">1 · Ask from your AI</p>${codeHtml("Connect an MCP client", MCP)}</div>
    <div class="dv-step"><p class="dv-n">2 · Ask before you pay</p>${codeHtml("The dry run", DRY)}</div>
    <div class="dv-step"><p class="dv-n">3 · Propose from your code</p>${codeHtml("TypeScript SDK", SDK_TS)}</div>
    <div class="dv-step"><p class="dv-n">4 · Let agents find you</p>${codeHtml("Agent card and files", A2A)}</div>
  </div></section>`;
  const line = `<section class="sk-sec" id="the-line"><div class="sk-card dv-line"><div class="sk-top"><span class="sk-ic">${icon("scan-face", 20)}</span><h3>${esc("The line no integration crosses")}</h3></div><p>${esc("An API key, an MCP client, an A2A agent or a webhook can read, propose and check. Approving is a person's passkey over SHA-256 of the exact terms; one changed cent is refused before any transfer. That is in the code, and every refusal has a test.")}</p><div class="sk-links">${siteLink("trust", "Trust Center")}${outLink(blob("docs/assurance.md"), "The invariants and their tests")}</div></div></section>`;
  return productPage({
    key: "developers", title: "Developers", h1: "Build on Purser", label: "Test money only", lead: DEVELOPERS_LEAD,
    hero: heroHtml({ eyebrow: "Developers", pill: labelPill("Test money only"), h1: "Build on Purser", lead: DEVELOPERS_LEAD, actions: [{ href: "#quick-start", label: "Quick start", primary: true, icon: "arrow-right" }, { href: `${PURSER_CLOUD_URL}v1/openapi.json`, label: "OpenAPI", icon: "file-text" }, { href: "for-agents", label: "For AI agents", icon: "bot" }] }),
    flow: { invite: false },
    description: "Build on Purser: the REST API (OpenAPI), MCP for Claude and other AI clients, A2A for agents, TypeScript and Python SDKs, signed webhooks and a dry run. Integrations read, propose and check; only the CFO's passkey approves. Test money only.",
    css: `${KIT_CSS}\n.dv-3 { grid-template-columns: repeat(auto-fill, minmax(min(100%, 330px), 1fr)); } .dv-step { display: grid; gap: 8px; min-width: 0; align-content: start; } .dv-n { margin: 0; color: var(--sk-pale); font-size: 14px; letter-spacing: .04em; } .dv-line p { max-width: 60em; }`,
    body: `${doors}\n${quick}\n${line}`,
    source: "Source: src/redesign/developers.ts; the doors' states as docs/integrations/README.md badges them.",
    real: [
      "Test money only: the Airwallex sandbox and the Alta testnet.",
      "Built, not tested live: the A2A card and the SDKs have no recorded run by an outside client yet (docs/integrations/README.md).",
      "The demo token reads the demo company only, made of demo data; a pilot company gets its own keys.",
    ],
  });
}
