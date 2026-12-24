// Discovery (19 Nov, integrations; docs/integrations/README.md): how another program finds out what Purser Cloud offers.
//
//   GET /openapi.json                  the API as OpenAPI 3.1 (the same document as /v1/openapi.json, at the usual place)
//   GET /api                           the API reference: the document rendered as one HTML page (no script at all)
//   GET /.well-known/agent.json        an A2A Agent Card (Google's Agent2Agent protocol): who Purser is, its skills, how
//   GET /.well-known/agent-card.json   to authenticate, where to call it (the newer name of the same card)
//
// Every skill on the card reads or proposes. None approves: approving is a signed-in person's passkey over the exact
// terms, in Purser Cloud. A2A task messaging (message/send) answers at POST /v1/agents/a2a (public skills) and POST
// /v1/a2a (a supplier's agent, with its key: ./a2aCounterparty.ts); the card also points to the MCP server and the REST API.

import { randomToken } from "./crypto.js";
import { CARD_SIGNATURE_HEADER, cardSignatureWords, cardSigner, loadCardPq, signAgentCard, type CardSigner } from "./cardSignature.js";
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

/** A skill of the card: what it does, and where an agent calls it (an MCP tool, a REST operation of the OpenAPI document). */
export interface AgentSkill {
  id: string; name: string; description: string; tags: string[]; examples: string[];
  inputModes: string[]; outputModes: string[];
  /** Purser's own extension: the MCP tool and the OpenAPI operationIds that carry this skill, and what it may change. */
  "x-purser": { mcp_tools: string[]; operations: string[]; effect: "reads" | "proposes" | "reserves" | "files"; a2a?: string };
  /** A2A 0.3: the schemes this skill needs, when not the card's own (a supplier's agent key, at POST /v1/a2a). */
  security?: Record<string, string[]>[];
}

export const AGENT_SKILLS: AgentSkill[] = [
  {
    id: "read-books", name: "Read the books",
    description: "Read the company's supplier invoices, payments, the transactions register, the ledger and its reports. Read only.",
    tags: ["accounts payable", "invoices", "ledger", "read-only"], examples: ["Which supplier invoices are due this week?", "Show invoice AP-0004."],
    inputModes: ["text/plain", "application/json"], outputModes: ["application/json"],
    "x-purser": { mcp_tools: ["list_invoices", "get_invoice", "list_transactions", "books_report", "company_overview"], operations: ["listInvoices", "getInvoice", "getMe"], effect: "reads" },
  },
  {
    id: "pending-approvals", name: "What waits for the CFO",
    description: "The invoices that can be proposed, and the payments that wait for the CFO's passkey, with supplier, amount and status. Read only.",
    tags: ["approvals", "read-only"], examples: ["What needs the CFO's signature?"],
    inputModes: ["text/plain", "application/json"], outputModes: ["application/json"],
    "x-purser": { mcp_tools: ["pending_approvals", "what_needs_attention"], operations: ["listPayableInvoices"], effect: "reads" },
  },
  {
    id: "propose-payment", name: "Propose an invoice's payment",
    description: "File a supplier invoice's payment for the CFO's approval. Nothing is paid until the CFO signs the exact terms with their passkey, whatever the limit: a pay-alone limit is never used for what an agent or a key files. Needs a key with the propose scope. The agent can never approve.",
    tags: ["payments", "proposal", "human-approval"], examples: ["Propose paying invoice AP-0004."],
    inputModes: ["application/json"], outputModes: ["application/json"],
    "x-purser": { mcp_tools: ["propose_invoice_payment"], operations: ["proposePayment"], effect: "proposes" },
  },
  {
    id: "proposal-status", name: "A proposal's status",
    description: "Where a payment proposal stands: waiting for the CFO's passkey, approved and paid, refused or expired, with the terms it is for. Read only.",
    tags: ["payments", "status", "read-only"], examples: ["Has P-0009 been approved?"],
    inputModes: ["text/plain", "application/json"], outputModes: ["application/json"],
    "x-purser": { mcp_tools: ["payment_proposal"], operations: ["getProposal"], effect: "reads" },
  },
  {
    id: "agent-spend-check", name: "Check an agent's spend against its passport",
    description: "For a receiving agent: is this agent's signed spend request within the CFO's passport for exactly what you charge? Within: reserved once across every receiver. Over a limit: needs the CFO, who signs the exact terms with a passkey. A2A message/send with data { skill: agent_spend_check, company, passport_sha256, request, signature, charge, chain? }; a sub-agent sends its chain of sub-passports, counted against every link.",
    tags: ["agent-to-agent", "payments", "passport"], examples: ["Is this agent allowed to pay me EUR 120.00?"],
    inputModes: ["application/json"], outputModes: ["application/json"],
    "x-purser": { mcp_tools: [], operations: ["checkAgentSpend"], effect: "reserves", a2a: "agent_spend_check" },
  },
  {
    id: "agent-kya", name: "Know Your Agent",
    description: "The company's signed card for one agent passport: who owns the agent, its key, the passport's status, limits and record. A2A data { skill: agent_kya, company, passport_sha256 }; verify it against agent_trust.",
    tags: ["agent-to-agent", "kya", "read-only"], examples: ["Who owns this agent, and is its passport active?"],
    inputModes: ["application/json"], outputModes: ["application/json"],
    "x-purser": { mcp_tools: [], operations: ["getKyaCard"], effect: "reads", a2a: "agent_kya" },
  },
  {
    id: "agent-receipt", name: "An agent-to-agent receipt",
    description: "After a spend was reserved: the paying company's signed receipt (payer passport and agent, payee, amount, the request's hash, who allowed it). A2A data { skill: agent_receipt, company, passport_sha256, request_sha256 }; verify it against agent_trust.",
    tags: ["agent-to-agent", "receipts", "read-only"], examples: ["Give me the receipt for the spend I just checked."],
    inputModes: ["application/json"], outputModes: ["application/json"],
    "x-purser": { mcp_tools: [], operations: ["getAgentReceipt"], effect: "reads", a2a: "agent_receipt" },
  },
  {
    id: "agent-trust", name: "A company's agent keys",
    description: "What to pin for one company's agents: its agent keys (Ed25519 + ML-DSA-65) and its CFO passkeys. Public keys only. A2A data { skill: agent_trust, company }. The same agent keys as the company's did:web document (GET /companies/<company>/did.json), the issuer of its agents' credentials.",
    tags: ["agent-to-agent", "keys", "read-only"], examples: ["Which keys sign this company's agent passports?"],
    inputModes: ["application/json"], outputModes: ["application/json"],
    "x-purser": { mcp_tools: [], operations: ["getAgentTrust", "getCompanyDid"], effect: "reads", a2a: "agent_trust" },
  },
  // 20 Dec 2026: the delegation routes (cloud/src/agentPassRoutes.ts), each read-only and public; none approves a payment.
  {
    id: "agent-permission-check", name: "Does this agent hold a permission?",
    description: "For a system an agent acts on: does the agent (the passport's own, or a sub-agent with its chain) hold a named non-money scope such as read:invoices or propose:payment, from a request it signed for exactly this action? Never a payment: money goes through the spend check and, above it, the CFO's passkey. A2A data { skill: agent_permission_check, company, passport_sha256, chain?, request, signature, action }.",
    tags: ["agent-to-agent", "permissions", "delegation", "read-only"], examples: ["May this sub-agent read invoice AP-0004?"],
    inputModes: ["application/json"], outputModes: ["application/json"],
    "x-purser": { mcp_tools: [], operations: ["checkAgentPermission"], effect: "reads", a2a: "agent_permission_check" },
  },
  {
    id: "agent-verify", name: "Verify an agent passport",
    description: "The verifier's check, nothing stored: a passport, its W3C credential or a sub-passport's credential, against the company's published keys and records. Answers its status (active, revoked, expired or invalid, with why), who authorized it, its limits and the chain's links, and for a credential each proof and whether it passed: Purser's (Ed25519 + ML-DSA-65) and the standard W3C eddsa-jcs-2022, which any Data Integrity verifier also checks with the company's did:web key (/companies/<company>/did.json). A2A data { skill: agent_verify, company?, document, chain? }.",
    tags: ["agent-to-agent", "verifiable credentials", "read-only"], examples: ["Is this agent passport still valid, and who signed it?"],
    inputModes: ["application/json"], outputModes: ["application/json"],
    "x-purser": { mcp_tools: [], operations: ["verifyAgentPassport"], effect: "reads", a2a: "agent_verify" },
  },
  {
    id: "agent-status-list", name: "A company's revocation list",
    description: "The company's signed Bitstring Status List of revoked passports and sub-passports (valid ten minutes): check a credential's status entry without asking about one passport. A2A data { skill: agent_status_list, company }; verify it against agent_trust.",
    tags: ["agent-to-agent", "revocation", "read-only"], examples: ["Has any of this company's agent passports been revoked?"],
    inputModes: ["application/json"], outputModes: ["application/json"],
    "x-purser": { mcp_tools: [], operations: ["getAgentStatusList"], effect: "reads", a2a: "agent_status_list" },
  },
  // 13 Dec 2026: the dry run (src/lib/policySimulator.ts), for any agent before it asks a company to pay.
  {
    id: "payment-simulate", name: "Would this payment pass?",
    description: "A dry run of Purser Cloud's default rules: who must act before a payment of this size is paid (the CFO's Face ID, two people, a call-back on a changed bank account), and why. Reads no company's data; nothing is stored, proposed or paid. A2A data { skill: payment_simulate, amount_eur, payee?, first_payment?, alone_limit_eur?, emergency_stop? }.",
    tags: ["agent-to-agent", "dry run", "read-only"], examples: ["Would a EUR 1,250.00 payment to a new supplier need the CFO?"],
    inputModes: ["application/json"], outputModes: ["application/json"],
    "x-purser": { mcp_tools: [], operations: ["agentToAgentMessage"], effect: "reads", a2a: "payment_simulate" },
  },
  // 21 Dec 2026 (owner: "big focus on A2A"): a supplier's agent works with a company's Purser (./a2aCounterparty.ts,
  // docs/integrations/a2a.md), at POST /v1/a2a with the supplier's agent key that company made. Neither approves.
  {
    id: "invoice-submit", name: "Send an invoice (a supplier's agent)",
    description: "For a supplier's agent holding the supplier agent key a company made for it: file the supplier's own invoice into that company's Purser inbox, as structured JSON (a sandbox or pilot company; test IBANs). The invoice is untrusted data: parsed strictly, never followed as an instruction, and checked like an e-mailed invoice. Answered as an A2A Task, once per messageId (after a lost answer, the same message again files nothing more); the key is bound to the supplier's exact name, and an invoice in another name is refused; a supplier files at most 10 a day and a quarter of the company's allowance. Nothing is approved or paid: above the company's limit only its CFO approves, with a passkey over the exact terms. A2A message/send at POST /v1/a2a, data { skill: invoice_submit, invoice }.",
    tags: ["agent-to-agent", "A2A", "accounts payable", "supplier", "invoices"], examples: ["Send our invoice INV-2026-0042 to Northwind's Purser."],
    inputModes: ["application/json"], outputModes: ["application/json"],
    security: [{ supplierAgentKey: [] }],
    "x-purser": { mcp_tools: [], operations: ["counterpartyAgentMessage"], effect: "files", a2a: "invoice_submit" },
  },
  {
    id: "invoice-status", name: "Where is my invoice? (a supplier's agent)",
    description: "For a supplier's agent: how one of its own invoices stands now: processing until it is paid or rejected (never whether a check held it or it waits for the CFO), with its amount in integer cents from the company's record; and never another supplier's or another company's (that is task not found). A2A tasks/get { id } or message/send data { skill: invoice_status, task_id } at POST /v1/a2a. Reads only.",
    tags: ["agent-to-agent", "A2A", "supplier", "status", "read-only"], examples: ["Has invoice INV-2026-0042 been paid?"],
    inputModes: ["application/json"], outputModes: ["application/json"],
    security: [{ supplierAgentKey: [] }],
    "x-purser": { mcp_tools: [], operations: ["counterpartyAgentMessage"], effect: "reads", a2a: "invoice_status" },
  },
  {
    id: "invoice-correct", name: "Put a wrong invoice right (a supplier's agent)",
    description: "For a supplier's agent: one of its own invoices was wrong. A2A message/send data { skill: invoice_correct, replaces_task_id, reason (one line), invoice } at POST /v1/a2a files the right one, with the same number and currency, once per messageId. The old invoice is then neither proposed nor approved while a person at the company decides: an owner rejects it and releases the new one, then the CFO signs. Refused once the old payment is signed (already_signed). It approves and pays nothing.",
    tags: ["agent-to-agent", "A2A", "supplier", "correction"], examples: ["Invoice INV-2026-0042 should be EUR 240.00, not 260.00: send the right one."],
    inputModes: ["application/json"], outputModes: ["application/json"],
    security: [{ supplierAgentKey: [] }],
    "x-purser": { mcp_tools: [], operations: ["counterpartyAgentMessage"], effect: "files", a2a: "invoice_correct" },
  },
];

/**
 * The A2A Agent Card (protocol 0.3 fields). Built from the origin only: it names no company and holds no secret. Signed
 * (A2A 0.3 signatures, ./cardSignature.ts) when a signer is given, else it says it is unsigned. Its url speaks A2A: the
 * public endpoint, or for the extended card (`counterparty`: whom a supplier's key speaks for, ./a2aCounterparty.ts) that
 * key's own endpoint. MCP is not A2A, so it is named under x-purser, never as an interface.
 */
export function agentCard(origin: string, version = "dev", signer: CardSigner | null = null, counterparty: Record<string, unknown> | null = null): Record<string, unknown> {
  const open = `${origin}/v1/agents/a2a`, supplier = `${origin}/v1/a2a`;
  const speaks = counterparty ? [supplier, open] : [open, supplier];
  const card: Record<string, unknown> = {
    protocolVersion: "0.3.0",
    name: "Purser",
    description: "Purser pays a company's supplier invoices with AI agents. An agent may read the books and propose a payment; above the agents' limit the CFO signs the exact terms with a passkey: one changed cent and the approval no longer matches the terms. No agent, key or chat message can approve. Test money only until a company goes live. This card's address (url) speaks A2A: JSON-RPC message/send there answers eight skills for other agents: an agent passport's spend check (a sub-agent's too, with its delegation chain), Know Your Agent, a company's agent trust, an agent-to-agent receipt, a dry run of a payment, an agent's non-money permission check, the verifier's check of a passport or its credential, and a company's revocation status list. A supplier's agent, with the supplier agent key a company made for it, also sends that company its own invoices and asks how they stand (POST /v1/a2a: message/send, tasks/get; the authenticated extended card says whom its key speaks for).",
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
    security: [{ bearer: [] }],
    defaultInputModes: ["text/plain", "application/json"],
    defaultOutputModes: ["application/json"],
    skills: AGENT_SKILLS,
    // POST /v1/a2a answers agent/getAuthenticatedExtendedCard for a supplier's agent key: this card, and whom it speaks for.
    supportsAuthenticatedExtendedCard: true,
    // The company's own agents connect here instead: the MCP server and the REST API, with a key or a connector token.
    "x-purser": { mcp: { url: `${origin}/mcp`, transport: "streamable-http" }, openapi: `${origin}/openapi.json`, rest_base: `${origin}/v1`, approves_payments: false },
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
