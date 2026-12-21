// What Cloudflare's Agent Readiness scan (isitagentready.com, Dec 2026) looks for at Level 1 and 2 beyond robots.txt
// and the sitemap, built here from what the code already serves (the owner, 21 Dec 2026: maximum visibility in search
// and AI answers). worker/src/core.ts serves each; test/agent-readiness.test.ts holds them.
//
//   AGENT_LINKS         the Link header (RFC 8288) every public page sends after its canonical address: the API catalog
//                       (RFC 9727 section 3), /llms.txt as rel="describedby", and Purser Cloud's OpenAPI document and
//                       API reference as rel="service-desc" and rel="service-doc".
//   API_CATALOG_JSON    /.well-known/api-catalog: an RFC 9264 linkset (application/linkset+json, RFC 9727's profile) of
//                       the APIs that exist today: Purser Cloud's REST API, its MCP server and its A2A endpoint, and the
//                       site's two GET checks for agents (/for-agents/fit, /for-agents/simulate) and its x402 test API
//                       (/x402/proof, described by the site's /openapi.json). Nothing more.
//   AUTH_MD             /auth.md: how an AI agent authenticates to Purser's services today, read from the code
//                       (openapi/purser.public.yaml, cloud/src/, worker/src/pilotSignin.ts). There is no agent
//                       self-registration, so it is the self-contained form of the Auth.md check (an H1 naming auth.md).
//
// The Content-Signal lines are in /robots.txt itself (src/lib/siteIndex.ts CONTENT_SIGNAL). Test money only.

import { SITE_URL } from "../ui/siteUrl.js";
import { PURSER_CLOUD_URL } from "../ui/more.js";

/** Purser Cloud's test-money deployment, without the trailing slash (src/ui/more.ts; server.json's MCP remote). */
export const CLOUD = PURSER_CLOUD_URL.replace(/\/$/, "");
const REPO_BLOB = "https://github.com/agamemnon-coder/x402-business-agents/blob/main";

export const API_CATALOG_PATH = "/.well-known/api-catalog";
export const AUTH_MD_PATH = "/auth.md";
/** RFC 9727 section 4.2: the linkset media type with the API catalog's profile URI. */
export const API_CATALOG_TYPE = 'application/linkset+json; profile="https://www.rfc-editor.org/info/rfc9727"';
export const AUTH_MD_TYPE = "text/markdown; charset=utf-8";

/** The Link header a public page sends after its canonical address (RFC 8288; short: five targets that exist). */
export const AGENT_LINKS = [
  `<${API_CATALOG_PATH}>; rel="api-catalog"`,
  // The AI Catalog (src/lib/aiCatalog.ts): the relation AI Catalog registers, which ARD 1.0 section 5.1 asks a publisher to send.
  `</.well-known/ai-catalog.json>; rel="ai-catalog"`,
  `</llms.txt>; rel="describedby"; type="text/plain"`,
  `<${CLOUD}/v1/openapi.json>; rel="service-desc"; type="application/json"`,
  `<${CLOUD}/api>; rel="service-doc"; type="text/html"`,
].join(", ");

/** The api-catalog answer's own Link header: RFC 9727 section 2 asks for it on HEAD (and it does no harm on GET). */
export const API_CATALOG_SELF_LINK = `<${API_CATALOG_PATH}>; rel="api-catalog"`;

type Target = { href: string; type?: string; title?: string };
type LinkContext = { anchor: string } & Record<string, Target[] | string>;

/**
 * The catalog (RFC 9727 Appendix A shape): one link context per API, each anchored at its endpoint, with its machine
 * description (service-desc), its documentation (service-doc), its usage and auth notes (service-meta) and, where
 * there is one, its health (status). Only what the code serves.
 */
export function apiCatalog(site = SITE_URL, cloud = CLOUD): { linkset: LinkContext[] } {
  const authMd: Target = { href: `${site}${AUTH_MD_PATH}`, type: "text/markdown", title: "How an AI agent authenticates to Purser" };
  return {
    linkset: [
      {
        anchor: `${site}${API_CATALOG_PATH}`,
        item: [{ href: `${cloud}/v1` }, { href: `${cloud}/mcp` }, { href: `${cloud}/v1/agents/a2a` }, { href: `${site}/for-agents/fit` }, { href: `${site}/for-agents/simulate` }, { href: `${site}/x402/proof` }],
      },
      {
        anchor: `${cloud}/v1`,
        title: "Purser Cloud API (REST, OpenAPI 3.1; test money only)",
        "service-desc": [{ href: `${cloud}/v1/openapi.json`, type: "application/json", title: "OpenAPI 3.1" }],
        "service-doc": [{ href: `${cloud}/api`, type: "text/html", title: "API reference" }, { href: `${REPO_BLOB}/openapi/purser.public.yaml`, type: "text/html", title: "The public OpenAPI document in the repository" }],
        "service-meta": [authMd],
        status: [{ href: `${cloud}/v1/health`, type: "application/json" }],
      },
      {
        anchor: `${cloud}/mcp`,
        title: "Purser's MCP server (Streamable HTTP): read the books, propose for the CFO; never approves or pays",
        "service-desc": [{ href: `${site}/.well-known/mcp.json`, type: "application/json", title: "MCP card" }],
        "service-doc": [{ href: `${REPO_BLOB}/docs/mcp.md`, type: "text/html" }, { href: `${cloud}/connect-ai`, type: "text/html", title: "Connect your AI" }],
        "service-meta": [authMd, { href: `${cloud}/.well-known/oauth-protected-resource`, type: "application/json", title: "OAuth protected resource metadata (RFC 9728)" }],
      },
      {
        anchor: `${cloud}/v1/agents/a2a`,
        title: "Agent to agent (A2A JSON-RPC 2.0, message/send): agent passport spend checks, Know Your Agent, dry runs",
        "service-desc": [{ href: `${cloud}/.well-known/agent-card.json`, type: "application/json", title: "A2A Agent Card" }],
        "service-doc": [{ href: `${REPO_BLOB}/docs/integrations/agent-passports.md`, type: "text/html" }],
        "service-meta": [authMd],
      },
      {
        anchor: `${site}/for-agents/fit`,
        title: "Check a company's fit (GET, fixed rules, nothing stored)",
        "service-desc": [{ href: `${site}/.well-known/agent-card.json`, type: "application/json", title: "A2A Agent Card (skill check_fit)" }],
        "service-doc": [{ href: `${site}/for-agents`, type: "text/html" }],
      },
      {
        anchor: `${site}/for-agents/simulate`,
        title: "Would this payment pass? (GET, a dry run of Purser Cloud's default rules; nothing stored or paid)",
        "service-desc": [{ href: `${site}/.well-known/agent-card.json`, type: "application/json", title: "A2A Agent Card (skill simulate_payment)" }],
        "service-doc": [{ href: `${site}/for-agents`, type: "text/html" }],
      },
      {
        // x402's paid operations on Alta testnet (worker/src/x402.ts); the site's /openapi.json, which describes them, is
        // worker/src/agentCommerce.ts's (the commerce builder's, 21 Dec 2026), served next to this catalog.
        anchor: `${site}/x402/proof`,
        title: "x402 paid API (HTTP 402; Alta testnet, test money only)",
        "service-desc": [{ href: `${site}/openapi.json`, type: "application/json", title: "OpenAPI 3.1 for the x402 test operations" }],
      },
    ],
  };
}

export const API_CATALOG_JSON = JSON.stringify(apiCatalog(), null, 2);

/** /auth.md, in plain Markdown: who may call what, with which credential, and what no agent can do. */
export function authMd(site = SITE_URL, cloud = CLOUD): string {
  return `# Purser auth.md

How an AI agent authenticates to Purser's services today, read from the code. **Test money only**: Airwallex sandbox
and Alta testnet; nothing here moves real money.

**No agent registers itself.** Purser has no agent sign-up or registration endpoint. Every credential an agent uses is
made by a person at the company, and no credential an agent can hold approves or pays.

- Audience: AI assistants and agents (MCP clients such as Claude, buying agents, another company's agents).
- Services: this site, ${site}, and Purser Cloud's test-money deployment, ${cloud} (each company may run its own
  Purser Cloud: the OpenAPI document's server is \`https://{host}\`).
- Every API, its description and its docs: ${site}${API_CATALOG_PATH} (RFC 9727).

## 1. Public: no credential

- This site: every public page, /llms.txt, /llms-full.txt, /facts.json, /pilot.json, /.well-known/agent-card.json,
  /.well-known/mcp.json, ${API_CATALOG_PATH}, and two GET checks: /for-agents/fit and /for-agents/simulate (fixed
  rules, nothing stored, nothing paid).
- Purser Cloud: /openapi.json (and /v1/openapi.json), /api, /v1/health, /.well-known/agent-card.json, the OAuth metadata below, and the
  agent passport checks a receiver makes: POST /v1/agents/a2a (JSON-RPC 2.0, message/send), POST
  /v1/agents/spend-check, GET /v1/kya/{company}/{sha256}, GET /v1/agents/trust. Public is not unchecked: a spend check
  verifies the agent's own signature against its passport.
- /api/ and /hooks/ on this site are the operator's runner and the bank's webhooks, not for agents.

## 2. The MCP server: ${cloud}/mcp

- Send \`Authorization: Bearer <connector token>\`. A signed-in owner makes a connector token in Purser Cloud
  (Connections, Connect your AI; POST /v1/claude/connectors with an admin session). It reads the books; made with
  propose, it also files an invoice's payment for the CFO's approval. It is shown once; only its hash is kept; revoking
  it ends every connection made with it.
- The made-up demo company has a public read-only token, named in ${site}/.well-known/mcp.json.
- Or OAuth, for an MCP client that signs in:
  - Protected resource metadata (RFC 9728): ${cloud}/.well-known/oauth-protected-resource
  - Authorization server metadata (RFC 8414): ${cloud}/.well-known/oauth-authorization-server
  - Dynamic client registration (RFC 7591) for a public client: POST ${cloud}/oauth/register
  - ${cloud}/oauth/authorize is a consent page (PKCE S256 required) where a **person** enters a connector token or
    opens the demo company; ${cloud}/oauth/token exchanges the code and its verifier (authorization_code). The access
    token names the connector token it was issued for; revoking that ends it. Scope: \`purser\`.

## 3. The REST API: ${cloud}/v1

- Send \`Authorization: Bearer pck_...\`, an API key with scopes read, sync, admin or propose; **never approve**. It is
  made with an admin credential (POST /v1/keys) and shown once.
- A passkey session (\`pcs...\`) is a person signed in with a passkey (POST /v1/auth/challenge, then /v1/auth/login).
  Approving takes a signed-in CFO's session and passkey (the owner's, in a company with no CFO); no key can.
- Which scope each route needs: ${cloud}/openapi.json (\`x-purser-needs\` on each operation).

## 4. Agent passports (agent to agent)

- A passport is the CFO's signed spending limits for one agent, issued by a signed-in CFO with a passkey (POST
  /v1/agents/passports) and signed by the company (Ed25519 + ML-DSA-65).
- The agent signs each spend request with its own key; whoever it pays checks it (skill agent_spend_check on
  /v1/agents/a2a, or POST /v1/agents/spend-check). Within the passport: reserved once. Over a limit: \`needs_cfo\`, and
  the CFO and a second person approve that exact request with their passkeys.
- How it works: ${REPO_BLOB}/docs/security/agent-passport.md

## 5. Pilot sign-in on this site: people only

- The pilot form (${site}/business#pilot) can be filled in after signing in with GitHub, Google or Microsoft (OAuth
  authorization code with PKCE, at /auth/pilot/<provider>/start). It only prefills a person's name and work e-mail; the
  provider's token is dropped. It is for people, not agents: an agent gives a person the link.

## What no agent can do

- Approve or pay. Above the limit the CFO signs SHA-256 of the exact terms with a passkey (Face ID); one changed cent
  and the signature no longer matches. POST /v1/engine/proposals/{id}/approve refuses every key.
- Change a limit, write to the books, or sign a company up.
- Put a credential in a URL, a prompt or a log: send it only in the Authorization header.
`;
}

export const AUTH_MD = authMd();
