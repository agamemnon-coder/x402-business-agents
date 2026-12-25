// Discovery (19 Nov, integrations; docs/integrations/README.md): how another program finds out what Purser Cloud offers.
//
//   GET /openapi.json                  the API as OpenAPI 3.1 (the same document as /v1/openapi.json, at the usual place)
//   GET /api                           the API reference: the document rendered as one HTML page (no script at all)
//   GET /.well-known/agent.json        an A2A Agent Card (Google's Agent2Agent protocol): who Purser is, its skills, how
//   GET /.well-known/agent-card.json   to authenticate, where to call it (the newer name of the same card)
//
// Every skill on the card reads, reserves or files. None approves: approving is a signed-in person's passkey over the exact
// terms, in Purser Cloud. A2A task messaging (message/send) answers at POST /v1/agents/a2a (public skills) and POST
// /v1/a2a (a supplier's agent, with its key: ./a2aCounterparty.ts); the card also points to the MCP server and the REST API.

import { randomToken } from "./crypto.js";
import { CARD_SIGNATURE_HEADER, cardSignatureWords, cardSigner, loadCardPq, signAgentCard, type CardSigner } from "./cardSignature.js";
import { A2A_SKILLS, callable, COUNTERPARTY_SKILLS, type Effect, NO_SKILL_APPROVES, NOT_A2A, SKILL_LIST, skillEntry, type SkillName } from "./a2aSkills.js";
import { TAG_DESCRIPTIONS } from "./apiSpec.js";

/** agentCardKey: the Worker secret PURSER_CLOUD_CARD_KEY that signs the A2A card (./cardSignature.ts); absent: unsigned. */
export interface DiscoveryCtx { env: { origin: string; version?: string; agentCardKey?: string } }
export interface DiscoveryKit {
  json(status: number, body: unknown): Response;
  openApi(origin: string): Record<string, unknown>;
}
export interface DiscoveryRoute<C extends DiscoveryCtx> { method: "GET"; path: string; summary: string; need: "public"; run: (c: C) => Promise<Response> }

export const DISCOVERY_PATHS = ["/openapi.json", "/api", "/.well-known/agent.json", "/.well-known/agent-card.json"] as const;
export const isDiscoveryPath = (p: string): boolean => (DISCOVERY_PATHS as readonly string[]).includes(p);

const REPO = "https://github.com/agamemnon-coder/x402-business-agents";

/** A skill of the card, under the name its address takes (./a2aSkills.ts, one list for the cards, the handlers and the refusals). */
export interface AgentSkill {
  id: SkillName; name: string; description: string; tags: string[]; examples: string[]; inputModes: string[]; outputModes: string[];
  /** A2A 0.3: the schemes this skill needs, when not the card's own (a supplier's agent key, at POST /v1/a2a). */
  security?: Record<string, string[]>[];
  /** Purser's own extension: the OpenAPI operations that carry this skill, and what it may change. */
  "x-purser": { operations: string[]; effect: Effect };
}
const forSuppliers = (n: SkillName): boolean => (COUNTERPARTY_SKILLS as readonly string[]).includes(n);
const cardSkill = (name: SkillName): AgentSkill => {
  const s = skillEntry(name);
  return { id: name, name: s.title, description: s.words, tags: s.tags, examples: [s.ask], inputModes: ["application/json"], outputModes: ["application/json"],
    ...(forSuppliers(name) ? { security: [{ supplierAgentKey: [] }] } : {}), "x-purser": { operations: s.operations, effect: s.effect } };
};
/** Every skill Purser answers over A2A, at one of its two addresses. A card lists those of its own address. */
export const AGENT_SKILLS: AgentSkill[] = SKILL_LIST.map((s) => cardSkill(s.name));

/** What this card's address does not answer, and the address that does: Purser's MCP server and REST API, a supplier's own. */
function elsewhere(origin: string, supplier: boolean) {
  const own = NOT_A2A.map((s) => ({ id: s.id, name: s.name, description: s.description, effect: s.effect, security: [{ bearer: [] }],
    at: [{ kind: "mcp", url: `${origin}/mcp`, tools: s.mcp_tools }, { kind: "rest", url: `${origin}/v1`, operations: s.operations }] }));
  return supplier ? own : [...own, ...COUNTERPARTY_SKILLS.map((n) => { const s = skillEntry(n); return { id: n, name: s.title, description: s.words, effect: s.effect, security: [{ supplierAgentKey: [] }], at: [{ kind: "a2a", url: `${origin}/v1/a2a` }] }; })];
}

/** Whom an extended card is for (./a2aCounterparty.ts extendedCard). */
export interface CardFor { company: { slug: string; name: string } | null; supplier: string | null; [k: string]: unknown }

/**
 * The A2A Agent Card (protocol 0.3 fields). Built from the origin only: it names no company and holds no secret. Signed
 * (A2A 0.3 signatures, ./cardSignature.ts) when a signer is given, else it says it is unsigned. Its url speaks A2A: the
 * public endpoint, or for the extended card (`counterparty`: whom a supplier's key speaks for, ./a2aCounterparty.ts) that
 * key's own endpoint. Its skills are the ones that url answers, each with its schema and one example under
 * x-purser.a2a, which the signature covers; what MCP, REST or the other address answers is under x-purser.elsewhere.
 */
export function agentCard(origin: string, version = "dev", signer: CardSigner | null = null, counterparty: CardFor | null = null): Record<string, unknown> {
  const names: SkillName[] = counterparty ? [...COUNTERPARTY_SKILLS, ...A2A_SKILLS] : [...A2A_SKILLS];
  const open = `${origin}/v1/agents/a2a`, supplier = `${origin}/v1/a2a`;
  const speaks = counterparty ? [supplier, open] : [open, supplier];
  const card: Record<string, unknown> = {
    protocolVersion: "0.3.0",
    name: "Purser",
    description: "Purser pays a company's supplier invoices with AI agents. An agent may read the books and propose a payment; above the agents' limit the CFO signs the exact terms with a passkey: one changed cent and the approval no longer matches the terms. Test money only until a company goes live. This card's address (url) speaks A2A: message/send with one data part naming a skill below; x-purser.a2a has each skill's JSON Schema and an example. " + NO_SKILL_APPROVES,
    url: speaks[0],
    preferredTransport: "JSONRPC",
    additionalInterfaces: speaks.map((url) => ({ url, transport: "JSONRPC" })),
    // A2A 1.0's name for the same thing (21 Dec 2026): where A2A task messaging answers, its binding and protocol version.
    supportedInterfaces: speaks.map((url) => ({ url, protocolBinding: "JSONRPC", protocolVersion: "0.3" })),
    version,
    provider: { organization: "Purser (open source, MIT)", url: REPO },
    documentationUrl: `${origin}/api`,
    iconUrl: `${origin}/icon.png`,
    capabilities: {
      streaming: false, pushNotifications: false, stateTransitionHistory: false,
      extensions: [{
        uri: `${REPO}/blob/main/docs/integrations/README.md#a2a-agent-card`,
        description: "Where Purser's skills are called: the MCP server and the REST API. Approving a payment is never one of them.",
        required: false,
        params: { mcp: `${origin}/mcp`, openapi: `${origin}/openapi.json`, rest_base: `${origin}/v1`, a2a_task_messaging: `${origin}/v1/agents/a2a`, a2a_counterparty: `${origin}/v1/a2a`, approves_payments: false, card_signature: cardSignatureWords(signer) },
      }],
    },
    securitySchemes: {
      bearer: { type: "http", scheme: "bearer", description: "A Purser API key (pck_…) with the read scope, and propose to file payments; at /mcp, a Claude connector token or an OAuth access token. Keys are made in Purser Cloud by an owner and shown once." },
      supplierAgentKey: { type: "http", scheme: "bearer", description: "A supplier's agent key (pck_…) for POST /v1/a2a: made by the paying company's owner for one supplier, shown once, at most 90 days. It files that supplier's own invoices and reads how they stand; nothing else, never an approval or a payment." },
    },
    // What this card's own address asks for: nothing at the public one, the supplier's agent key at a supplier's.
    security: counterparty ? [{ supplierAgentKey: [] }] : [],
    defaultInputModes: ["application/json"],
    defaultOutputModes: ["application/json"],
    skills: names.map(cardSkill),
    // POST /v1/a2a answers agent/getAuthenticatedExtendedCard for a supplier's agent key: this card, and whom it speaks for.
    supportsAuthenticatedExtendedCard: true,
    // The company's own agents connect here instead: the MCP server and the REST API, with a key or a connector token.
    "x-purser": {
      a2a: { url: speaks[0], words: `message/send with one data part: a skill's example, with your own facts in it. ${NO_SKILL_APPROVES}`, skills: callable(names, counterparty ? { supplier: counterparty.supplier ?? undefined, company: counterparty.company?.slug } : undefined) },
      elsewhere: elsewhere(origin, counterparty !== null),
      mcp: { url: `${origin}/mcp`, transport: "streamable-http" }, openapi: `${origin}/openapi.json`, rest_base: `${origin}/v1`, approves_payments: false,
    },
    ...(counterparty ? { "x-purser-counterparty": counterparty } : {}),
  };
  return signer ? signAgentCard(card, signer) : card;
}

// --- The reference page ----------------------------------------------------------------------------------------------

const esc = (s: unknown) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

interface Op { summary?: string; operationId?: string; tags?: string[]; parameters?: { name: string; in: string; description?: string }[]; requestBody?: { content?: Record<string, { schema?: unknown }> }; "x-purser-needs"?: string; "x-purser-step-up"?: string; responses?: Record<string, { content?: Record<string, { schema?: unknown }> }> }

/** The OpenAPI document as one page: every operation by tag, with what it needs, its parameters and its body. No script. */
export function referencePage(spec: Record<string, unknown>, nonce: string): string {
  const paths = spec.paths as Record<string, Record<string, Op>>;
  const byTag = new Map<string, string[]>();
  for (const [path, ops] of Object.entries(paths)) {
    for (const [method, op] of Object.entries(ops)) {
      const tag = op.tags?.[0] ?? "Company";
      const params = (op.parameters ?? []).map((p) => `<li><code>${esc(p.name)}</code> <span class="m">${esc(p.in)}</span>${p.description ? ` ${esc(p.description)}` : ""}</li>`).join("");
      const reqSchema = op.requestBody?.content?.["application/json"]?.schema;
      const okSchema = Object.entries(op.responses ?? {}).find(([s]) => s.startsWith("2"))?.[1]?.content?.["application/json"]?.schema;
      const html = `<article id="${esc(op.operationId ?? `${method}-${path}`)}"><h3><span class="v ${esc(method)}">${esc(method.toUpperCase())}</span> <code>${esc(path)}</code></h3>`
        + `<p>${esc(op.summary ?? "")}</p><p class="m">operationId <code>${esc(op.operationId ?? "")}</code> · needs <b>${esc(op["x-purser-needs"] ?? "")}</b>${op["x-purser-step-up"] ? ` · step-up: ${esc(op["x-purser-step-up"])}` : ""}</p>`
        + (params ? `<ul>${params}</ul>` : "")
        + (reqSchema ? `<details><summary>Request body</summary><pre>${esc(JSON.stringify(reqSchema, null, 2))}</pre></details>` : "")
        + (okSchema ? `<details><summary>Answer</summary><pre>${esc(JSON.stringify(okSchema, null, 2))}</pre></details>` : "")
        + "</article>";
      byTag.set(tag, [...(byTag.get(tag) ?? []), html]);
    }
  }
  const order = Object.keys(TAG_DESCRIPTIONS).filter((t) => byTag.has(t));
  const schemas = (spec.components as { schemas?: Record<string, unknown> } | undefined)?.schemas ?? {};
  const info = spec.info as { title: string; version: string; description: string };
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Purser API reference</title><style nonce="${nonce}">
:root{--bg:#fff;--fg:#1c1c1c;--muted:#5d5d5d;--line:#e3e3e3;--code:#f5f5f2;--accent:#0b5e3c}
@media (prefers-color-scheme:dark){:root{--bg:#141414;--fg:#ececec;--muted:#a6a6a6;--line:#2c2c2c;--code:#1e1e1e;--accent:#6fd3a6}}
body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}main{max-width:900px;margin:0 auto;padding:24px 16px}
h1{font-size:28px;margin:0 0 4px}h2{margin-top:40px;border-bottom:1px solid var(--line);padding-bottom:4px}h3{font-size:16px;margin:0 0 4px;word-break:break-all}
article{border:1px solid var(--line);border-radius:8px;padding:12px 14px;margin:12px 0}code,pre{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:13px}
pre{background:var(--code);padding:10px;border-radius:6px;overflow:auto}.m{color:var(--muted);font-size:14px}.v{display:inline-block;min-width:56px;font-weight:700;color:var(--accent)}
.safe{border-left:4px solid var(--accent);padding:8px 12px;background:var(--code)}a{color:var(--accent)}nav a{margin-right:12px}
p code,li code,h3 code{overflow-wrap:anywhere}</style></head><body><main>
<h1>${esc(info.title)}</h1><p class="m">Version ${esc(info.version)} · OpenAPI 3.1 · <a href="/openapi.json">/openapi.json</a> · <a href="/.well-known/agent.json">A2A Agent Card</a> · <a href="${REPO}/blob/main/docs/integrations/README.md">Ways to connect</a></p>
<p>${esc(info.description)}</p>
<p class="safe"><b>The safety boundary.</b> A key reads (scope <code>read</code>) and files an invoice's payment for the CFO's approval (scope <code>propose</code>). No key, agent, integration or chat message approves: approving is a signed-in person's passkey over the exact terms, in Purser Cloud. Test money only until a company goes live.</p>
<nav>${order.map((t) => `<a href="#${esc(t.replace(/\W+/g, "-"))}">${esc(t)}</a>`).join("")}<a href="#schemas">Schemas</a></nav>
${order.map((t) => `<section><h2 id="${esc(t.replace(/\W+/g, "-"))}">${esc(t)}</h2><p class="m">${esc(TAG_DESCRIPTIONS[t])}</p>${byTag.get(t)!.join("")}</section>`).join("\n")}
<section><h2 id="schemas">Schemas</h2>${Object.entries(schemas).map(([n, s]) => `<details><summary><code>${esc(n)}</code></summary><pre>${esc(JSON.stringify(s, null, 2))}</pre></details>`).join("")}</section>
</main></body></html>`;
}

const pageHeaders = (nonce: string) => ({
  "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=300", "x-content-type-options": "nosniff",
  // No script runs here at all: styles by nonce, nothing else may load.
  "content-security-policy": `default-src 'none'; style-src 'nonce-${nonce}'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
});

export function discoveryRoutes<C extends DiscoveryCtx>(kit: DiscoveryKit): DiscoveryRoute<C>[] {
  const card = async (c: C) => {
    // The ML-DSA-65 half (./cardSignature.ts), loaded only when a key would sign: without it the Ed25519 JWS alone, as before.
    if (c.env.agentCardKey) await loadCardPq();
    const signer = cardSigner(c.env.agentCardKey);
    const r = kit.json(200, agentCard(c.env.origin, c.env.version ?? "dev", signer));
    // v1.7.0: whether this card is signed (A2A 0.3 signatures; ./cardSignature.ts).
    r.headers.set(CARD_SIGNATURE_HEADER, signer ? "signed" : "unsigned");
    r.headers.set("cache-control", "public, max-age=300");
    // Read by agents and tools on other origins.
    r.headers.set("access-control-allow-origin", "*");
    return r;
  };
  return [
    { method: "GET", path: "/openapi.json", summary: "This API, as OpenAPI 3.1 (the same document as /v1/openapi.json).", need: "public", run: async (c) => {
      const r = kit.json(200, kit.openApi(c.env.origin));
      r.headers.set("access-control-allow-origin", "*");
      // 2 Dec (speed): the same document for every caller, nothing personal in it: kept five minutes.
      r.headers.set("cache-control", "public, max-age=300");
      return r;
    } },
    { method: "GET", path: "/api", summary: "The API reference: the OpenAPI document as one HTML page (no script).", need: "public", run: async (c) => {
      const nonce = randomToken(16);
      return new Response(referencePage(kit.openApi(c.env.origin), nonce), { status: 200, headers: pageHeaders(nonce) });
    } },
    { method: "GET", path: "/.well-known/agent.json", summary: "The A2A Agent Card (Agent2Agent protocol): Purser's skills (read and propose; never approve), its auth scheme and where to call it.", need: "public", run: card },
    { method: "GET", path: "/.well-known/agent-card.json", summary: "The same A2A Agent Card at the newer well-known name.", need: "public", run: card },
  ];
}
