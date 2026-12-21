// /.well-known/ai-catalog.json (21 Dec 2026, Cloudflare Agent Readiness's ARD check): one document that lists every
// agent surface purseragent.com already serves, so an agent or a registry finds them all from the domain. The format is
// the AI Catalog (github.com/Agent-Card/ai-catalog, specVersion "0.9", the release candidate for v1.0) as Agentic
// Resource Discovery v1.0 reads it (agenticresourcediscovery.org/spec, section 5.1: the well-known document, its
// `entries` ARD entries; section 4.2: identifier, type and exactly one of url or data, with displayName and 2 to 5
// representativeQueries). The scanner's criteria: isitagentready.com/llms-full.txt, check 18 (`ard`).
//
// Only what exists, each entry the address of a document the Worker serves today (worker/src/core.ts, agentCommerce.ts):
//   the MCP Server Card, the A2A Agent Card, each published Agent Skill (its SKILL.md, with the digest the skills index
//   already gives: SHA-256 of the exact bytes served), the API catalog (RFC 9727), /auth.md, and the OpenAPI document
//   of the site's x402 endpoint on the Alta testnet. No entry carries a `version`: the AI Catalog requires an entry's
//   version to equal the artifact's own, and the cards carry theirs. No trust manifest, no signature: none is claimed.
//
// Identifiers follow ARD Appendix C, urn:air:<publisher>:<name>[:<kind>], with purseragent.com as the publisher. Built at
// build time (src/relay/assets.ts, which has the skills index) and served with application/ai-catalog+json, from any
// origin like the other public agent files. Test money only; nothing listed approves or pays.

import { SITE_URL } from "../ui/siteUrl.js";
import { API_CATALOG_PATH, AUTH_MD_PATH } from "./agentReadiness.js";

export const AI_CATALOG_PATH = "/.well-known/ai-catalog.json";
/** The AI Catalog's media type (AI Catalog 0.9, "Media Type"; ARD 1.0 section 5.1: SHOULD be served with it). */
export const AI_CATALOG_TYPE = "application/ai-catalog+json";
export const AI_CATALOG_SPEC_VERSION = "0.9";
/** ARD's base context (section 4.1), on each entry so generic JSON-LD tools read the terms too. */
export const ARD_CONTEXT = "https://agenticresourcediscovery.org/context/v1";

/** One skill as the Agent Skills index lists it (src/redesign/agentSkills.ts SkillEntry). */
export interface CatalogSkill { name: string; description: string; url: string; digest: string }

export interface CatalogEntry {
  "@context": string;
  identifier: string;
  displayName: string;
  type: string;
  url: string;
  description: string;
  tags: string[];
  representativeQueries: string[];
  capabilities?: string[];
  digest?: string;
  publisher: { identifier: string; displayName: string; identityType: "dns" };
}

export interface AiCatalog {
  specVersion: string;
  host: { displayName: string; identifier: string; documentationUrl: string; logoUrl: string };
  entries: CatalogEntry[];
}

/** The publisher domain: the site's host (purseragent.com). */
export const publisherDomain = (site = SITE_URL) => new URL(site).hostname;

/** What every entry repeats: no listed surface approves or pays, and the money is test money. */
const LIMITS = "Never approves or pays: above the CFO's limit the CFO signs the exact terms with a passkey. Test money only.";

/**
 * The catalog: one entry per surface, in the order an agent would use them. `skills` is the Agent Skills index's own
 * list, so each skill entry's digest is the index's (the SHA-256 of the SKILL.md served).
 */
export function aiCatalog(skills: readonly CatalogSkill[], site = SITE_URL): AiCatalog {
  const domain = publisherDomain(site);
  const urn = (name: string, kind?: string) => `urn:air:${domain}:${name}${kind ? `:${kind}` : ""}`;
  const publisher = { identifier: domain, displayName: "Purser", identityType: "dns" as const };
  const entry = (e: Omit<CatalogEntry, "@context" | "publisher">): CatalogEntry => ({ "@context": ARD_CONTEXT, ...e, publisher });
  return {
    specVersion: AI_CATALOG_SPEC_VERSION,
    host: { displayName: "Purser", identifier: domain, documentationUrl: `${site}/for-agents`, logoUrl: `${site}/icon.png` },
    entries: [
      entry({
        identifier: urn("purser", "mcp"),
        displayName: "Purser MCP server",
        type: "application/mcp-server-card+json",
        url: `${site}/.well-known/mcp/server-card.json`,
        description: `Read a company's books in Purser (invoices, payments, cash, VAT, approvals); a propose-scoped token files a payment for the CFO's approval. ${LIMITS}`,
        tags: ["mcp", "accounts payable", "finance", "test money"],
        representativeQueries: ["which supplier invoices are waiting for the CFO's approval", "show this month's payments and cash position", "explain why this payment needed the CFO's Face ID"],
        capabilities: ["read_books", "propose_payment"],
      }),
      entry({
        identifier: urn("purser", "a2a"),
        displayName: "Purser agent card",
        type: "application/a2a-agent-card+json",
        url: `${site}/.well-known/agent-card.json`,
        description: `Purser's skills for other agents (A2A): explain Purser, check a company's fit, dry-run a payment against the default rules, and check a paying agent's spend against its passport. ${LIMITS}`,
        tags: ["a2a", "agent passports", "payments", "test money"],
        representativeQueries: ["would a 12,000 euro payment to a new supplier need the CFO's approval", "is this company a fit for agentic accounts payable", "check this agent's spend against its passport"],
        capabilities: ["check_fit", "simulate_payment", "agent_spend_check"],
      }),
      ...skills.map((s) => entry({
        identifier: urn(s.name, "skill"),
        displayName: s.name,
        type: "application/agent-skills+md",
        url: new URL(s.url, site).href,
        description: s.description,
        tags: ["agent skill", "purser"],
        representativeQueries: [...(SKILL_QUERIES[s.name] ?? [])],
        digest: s.digest,
      })),
      entry({
        identifier: urn("api-catalog"),
        displayName: "Purser API catalog",
        type: "application/linkset+json",
        url: `${site}${API_CATALOG_PATH}`,
        description: "Every API Purser runs today (RFC 9727): Purser Cloud's REST API, its MCP server and A2A endpoint, the site's two GET checks and its x402 test endpoint, each with its description and documentation.",
        tags: ["api catalog", "rfc9727", "openapi"],
        representativeQueries: ["where is Purser's OpenAPI document", "list the APIs Purser offers to agents"],
      }),
      entry({
        identifier: urn("auth", "auth-md"),
        displayName: "How an agent authenticates to Purser (auth.md)",
        type: "text/markdown",
        url: `${site}${AUTH_MD_PATH}`,
        description: "Which credential each Purser service takes (connector tokens, OAuth for MCP clients, scoped API keys, agent passports), and what no agent can do. No agent registers itself.",
        tags: ["auth", "oauth", "mcp"],
        representativeQueries: ["how does an AI agent get a token for Purser's MCP server", "can an agent approve a payment in Purser"],
      }),
      entry({
        identifier: urn("x402-testnet", "openapi"),
        displayName: "Purser x402 endpoint (Alta testnet)",
        type: "application/vnd.oai.openapi+json",
        url: `${site}/openapi.json`,
        description: "The site's one paid endpoint: a signed proof for 0.01 test USDZ per call over x402 on the Alta testnet. Testnet only: no mainnet network and no real money; settlement is off unless the owner switches it on.",
        tags: ["x402", "testnet", "http 402"],
        representativeQueries: ["show an x402 payment flow on a testnet", "which endpoint answers HTTP 402 with x402 payment requirements"],
        capabilities: ["x402"],
      }),
    ],
  };
}

/** Each published skill's sample queries (2 to 5, ARD 4.2), by its name in the skills index. */
export const SKILL_QUERIES: Readonly<Record<string, readonly string[]>> = {
  "show-my-books": ["show my books in Purser", "what did we pay suppliers this month"],
  "pay-an-invoice": ["pay this supplier invoice through Purser", "file this invoice's payment for the CFO's approval"],
  "agent-decisions": ["why did the agent stop this payment", "show the agents' decisions this week"],
  "purser-spend": ["let my agent spend within its passport", "ask the CFO to approve a spend above my agent's limit"],
};
