// Connect Claude (docs/connect-claude.md): the route table's block for it, handed the table's own helpers by
// cloud/src/app.ts (which imports this file, so this file cannot import it).
//
//   Connector tokens: an owner makes one in Purser Cloud (a signed-in owner only: making one is the company's consent),
//   sees it once, and revokes it there. A token is an API key with the read scope and purpose 'claude' (reads) or
//   'claude-propose' (also files an invoice's payment for the CFO's approval). It is stored as the hash of its secret
//   like every key, expires (90 days unless made with fewer), and works at /mcp only.
//   /mcp: the MCP server (./mcp.ts). The demo company's public token reads the demo company and nothing else.
//   OAuth (./oauth.ts): for claude.ai's custom connectors, which connect by address and sign in by OAuth.

import { z } from "zod";
import { AuthError, KEY_MAX_DAYS, newApiKey, withinRate, type Caller } from "../auth.js";
import type { EngineApi } from "../engine/api.js";
import { DEMO_END, ensureDemoCompany, isDemoTenant } from "../guest/guest.js";
import type { Blobs, Sql } from "../store.js";
import type { TenantDb } from "../tenant.js";
import { connectPage } from "./connectPage.js";
import { isSandbox, LIVE_REFUSED, pilotPrecheck, PilotRefused } from "../pilot.js";
import { mcpAnswer, SUBMIT_PURPOSE, type AskOutcome } from "./mcp.js";
import { askIdOk, askNow, createAsk, HeadlessRefused, oneAsk, proposerOf } from "../headless/asks.js";
import { isGateRefusal } from "../pilotAgreement.js";
import { AI_OPENAPI_PATH, AI_SUBMIT_PATH, aiSubmitOpenApi, SUBMIT_ONLY_REFUSED, submitFor, submitTokenMay } from "./submit.js";
import { requireSandbox } from "../sandboxRoutes.js";
import type { AwxReadPort } from "./awxCodemode.js";
import { awxMcpAnswer } from "./awxCodemodeMcp.js";
import { ICON_ICO, ICON_PNG_180, ICON_PNG_512, ICON_SVG } from "../../../src/ui/brand/icons.gen.js";
import { ICON_VERSION } from "../../../src/ui/brand/mark.js";
import { type FetchDoc, authorizationServer, authorizeAsk, consent, consentPage, exchange, OAuthRefused, protectedResource, registerClient } from "./oauth.js";

export interface ClaudeCtx {
  env: { sql: Sql; blobs: Blobs; sessionSecret: string; origin: string; engine?: (tenantId: string) => EngineApi; outbound?: FetchDoc; awxGateway?: AwxReadPort; noSamples?: boolean };
  req: Request;
  url: URL;
  now: Date;
  params: string[];
  caller: Caller | null;
  db: TenantDb | null;
}

export interface ClaudeKit<C extends ClaudeCtx> {
  json(status: number, body: unknown): Response;
  err(status: number, error: string): Response;
  body<T>(c: C, schema: z.ZodType<T>, maxBytes?: number): Promise<T>;
  text(c: C, maxBytes: number): Promise<string>;
}

export interface ClaudeRoute<C extends ClaudeCtx> { method: "GET" | "POST" | "DELETE"; path: string; summary: string; need: "public" | "read" | "admin"; run: (c: C) => Promise<Response> }

/** The MCP servers' paths: /mcp (the books) and /mcp/airwallex (the Airwallex sandbox, read only, ./awxCodemodeMcp.ts). */
export const isMcpPath = (p: string): boolean => p === "/mcp" || p === AWX_MCP_PATH || p === HEADLESS_MCP_PATH;
/** Headless Purser's MCP server (../headless/, docs/headless.md): five tools that only ask and one that reads an ask, for a token made to propose. */
export const HEADLESS_MCP_PATH = "/mcp/headless";
export const AWX_MCP_PATH = "/mcp/airwallex";

/** The paths outside /v1 this block answers (the rest of the site is the console's). */
export const isClaudePath = (p: string): boolean => isMcpPath(p) || p === "/connect-ai" || p.startsWith("/oauth/") || p.startsWith("/.well-known/oauth-") || ICON_PATHS.includes(p);

/** Purser's mark (src/ui/brand/icons.gen.ts, the site header's, the same bytes the site serves): what a browser tab, a home screen and a connector show. */
export const ICON_PATHS = ["/favicon.ico", "/favicon.svg", "/apple-touch-icon.png", "/icon.png"];
const bytes = (b64: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
/**
 * 2 Dec (site audit, speed): an icon asked for with the current version (?v=ICON_VERSION, the query every icon link
 * carries) is kept a year, immutable; anything else a day. test/cloud-cache-headers.test.ts holds ICON_VERSION to the
 * icons' bytes, so a changed icon cannot keep its old version.
 */
export const iconCache = (url: URL): string => (url.searchParams.get("v") === ICON_VERSION ? "public, max-age=31536000, immutable" : "public, max-age=86400");
const icon = (body: string | Uint8Array<ArrayBuffer>, type: string, url: URL) => new Response(body, { status: 200, headers: { "content-type": type, "cache-control": iconCache(url), "x-content-type-options": "nosniff" } });
export { iconsOf } from "../brand.js";

/** What a 401 at /mcp says, so a client finds where to sign in (RFC 9728 section 5.1). */
export const mcpChallenge = (origin: string) => `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource", scope="purser"`;

const CONNECTOR_PURPOSES = ["claude", "claude-propose", "claude-submit"];
/** /mcp/airwallex requests a minute per token (each may run a plan of up to ten reads). */
export const AWX_MCP_PER_MINUTE = 20;
const oauthError = (e: OAuthRefused) => new Response(JSON.stringify({ error: e.code, error_description: e.message }), { status: e.status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

/** A token request's or registration's body: a form (as OAuth sends it) or JSON. */
async function formOf<C extends ClaudeCtx>(kit: ClaudeKit<C>, c: C): Promise<URLSearchParams> {
  const text = await kit.text(c, 20_000);
  if ((c.req.headers.get("content-type") ?? "").includes("application/json")) {
    try {
      const o = JSON.parse(text) as Record<string, unknown>;
      return new URLSearchParams(Object.entries(o).filter(([, v]) => typeof v === "string") as [string, string][]);
    } catch {
      throw new OAuthRefused(400, "invalid_request", "the body is not JSON");
    }
  }
  return new URLSearchParams(text);
}

export function claudeRoutes<C extends ClaudeCtx>(kit: ClaudeKit<C>): ClaudeRoute<C>[] {
  const { json, err } = kit;
  const ownerSession = (c: C) => {
    if (c.caller!.kind !== "session" || c.caller!.role !== "owner") throw new AuthError(403, "only a signed-in owner makes or revokes a Claude connector token");
  };
  return [
    { method: "GET", path: "/v1/claude/connectors", summary: "The company's Claude connector tokens (never their secrets): name, whether it may propose payments, when made, when it expires, when last used, whether revoked.", need: "admin", run: async (c) => {
      const rows = await c.db!.select<{ id: string; name: string; purpose: string; created_at: string; expires_at: string | null; revoked_at: string | null; last_used_at: string | null }>("api_keys", { purpose: { in: CONNECTOR_PURPOSES } }, { order: ["created_at"] });
      return json(200, { mcp_url: `${c.env.origin}/mcp`, items: rows.reverse().map((r) => ({ id: r.id, name: r.name, can_propose: r.purpose === "claude-propose", can_submit: r.purpose === "claude-submit", created_at: r.created_at, expires_at: r.expires_at, revoked_at: r.revoked_at, last_used_at: r.last_used_at })) });
    } },
    { method: "POST", path: "/v1/claude/connectors", summary: "Make a Claude connector token (a signed-in owner): { name, propose?, submit?, expires_in_days? }. It reads the books at /mcp; with propose it also files an invoice's payment for the CFO's approval, which only the CFO's Face ID gives. With submit (a sandbox company only; not with propose) it is a submit-only token for the company's own AI: submit_invoice at /mcp and POST /v1/ai/invoices, and get_invoice; never a proposal, an approval or a payment. Returned once; only its hash is kept.", need: "admin", run: async (c) => {
      ownerSession(c);
      const b = await kit.body(c, z.object({ name: z.string().min(1).max(60), propose: z.boolean().optional(), submit: z.boolean().optional(), expires_in_days: z.number().int().min(1).max(KEY_MAX_DAYS).optional() }).strict());
      if (b.propose && b.submit) return err(400, "a token either proposes or submits test invoices, not both");
      if (b.submit) await requireSandbox(c.env.sql, c.caller!.tenantId);
      const purpose = b.submit ? SUBMIT_PURPOSE : b.propose ? "claude-propose" : "claude";
      const k = await newApiKey(c.db!, { name: b.name, scopes: ["read"], caller: c.caller!, purpose, ...(b.expires_in_days ? { expiresInDays: b.expires_in_days } : {}), now: c.now });
      return json(201, { id: k.id, token: k.key, can_propose: !!b.propose, can_submit: !!b.submit, expires_at: k.expires_at, mcp_url: `${c.env.origin}/mcp`, ...(b.submit ? { openapi_url: `${c.env.origin}${AI_OPENAPI_PATH}` } : {}), note: "shown once" });
    } },
    { method: "POST", path: AI_SUBMIT_PATH, summary: "For a sandbox company's own AI, as an OpenAPI action (ChatGPT's GPT actions, or any agent that calls HTTP): submit a test invoice, exactly as submit_invoice does at /mcp. A submit-only connector token as Authorization: Bearer, and nothing else. The body is the manual form's ({ supplier: { name, iban (a test IBAN only), ... }, invoice_no, issue_date, due_date, lines, ... }); untrusted data, parsed strictly, filed through the same inbox and the same checks; rate-limited, counted against the monthly quota. Answers { invoice, filed, approved: false, paid: false }. It never proposes, approves or pays.", need: "read", run: async (c) => {
      const out = await submitFor(c)(await kit.body(c, z.unknown(), 20_000) as Record<string, unknown>);
      if (!out.ok) return json(out.code === "invoice_quota" || out.code === "rate_limited" ? 429 : out.code === "invalid_arguments" ? 400 : 403, { error: out.message, code: out.code });
      return json(201, { invoice: out.invoice, filed: out.kind, approved: false, paid: false, note: "nothing is approved or paid: people decide, and only the CFO's passkey pays" });
    } },
    { method: "GET", path: AI_OPENAPI_PATH, summary: "The OpenAPI 3.1 document of POST /v1/ai/invoices alone, for an AI's action (ChatGPT: Configure, Actions, Import from URL; authentication: API key, Bearer, the submit-only token). Public; nothing of any company in it.", need: "public", run: async (c) => {
      const r = json(200, aiSubmitOpenApi(c.env.origin));
      r.headers.set("cache-control", "public, max-age=300");
      return r;
    } },
    { method: "DELETE", path: "/v1/claude/connectors/{id}", summary: "Revoke a Claude connector token (a signed-in owner): Claude's connection with it, and every access token signed for it, ends at once.", need: "admin", run: async (c) => {
      ownerSession(c);
      const t = c.db!;
      const k = await t.one<{ purpose: string | null; revoked_at: string | null }>("api_keys", { id: c.params[0]! });
      if (!k || !CONNECTOR_PURPOSES.includes(k.purpose ?? "")) return err(404, "no Claude connector token");
      if (!k.revoked_at) await t.apply([t.update("api_keys", { id: c.params[0]! }, { revoked_at: c.now.toISOString() })]);
      return json(200, { id: c.params[0], revoked: true });
    } },

    { method: "POST", path: "/mcp", summary: "Purser as a remote MCP server (Streamable HTTP; JSON answers, no session) for Claude: read the books, and with a token made to propose, file an invoice's payment for the CFO's approval. Never approves or pays. A Claude connector token (or an access token from /oauth/token) as Authorization: Bearer; the demo company's public token reads the demo company.", need: "read", run: async (c) => {
      const caller = c.caller!;
      const demo = isDemoTenant(caller.tenantId);
      if (demo) await ensureDemoCompany(c.env.sql, c.env.blobs, c.now);
      const company = (await c.env.sql.first<{ name: string }>("SELECT name FROM tenants WHERE id = ?", [caller.tenantId]))?.name ?? "the company";
      // The tools get the read-only handle (posture review, 4 Dec): a tool that tried to write would be refused; the one
      // that proposes does so through the engine, never this database.
      // A pilot's test-money caps (../pilot.ts), asked before the propose tool files anything.
      const pilot = { precheck: async (amounts: string[]) => { try { await pilotPrecheck(c.env.sql, caller.tenantId, amounts, c.now); return null; } catch (e) { if (e instanceof PilotRefused) return e.message; throw e; } } };
      const text = await kit.text(c, 1_000_000);
      // A submit-only token (money-path review): the handshake, tools/list and its two tools, nothing else at all.
      if (caller.purpose === SUBMIT_PURPOSE && !submitTokenMay(text)) return err(403, SUBMIT_ONLY_REFUSED);
      const out = await mcpAnswer({ origin: c.env.origin, caller, db: c.db!.reader(), now: demo ? new Date(DEMO_END) : c.now, company, engine: demo ? null : (c.env.engine?.(caller.tenantId) ?? null), demo, pilot,
        ...(caller.purpose === SUBMIT_PURPOSE ? { submit: submitFor(c) } : {}) }, text, c.req.headers);
      return out.status === 202 ? new Response(null, { status: 202 }) : json(out.status, out.body);
    } },

    { method: "POST", path: HEADLESS_MCP_PATH, summary: "Headless Purser as an MCP server (docs/headless.md): propose_payment, add_supplier, propose_limit_change, propose_rule and pause_agent_request, each of which only makes an ask (exact terms, their SHA-256, the CFO app's signing link) and executes nothing, and ask_status, which reads where one of the company's own asks stands; the CFO files it and approves with the passkey. A Claude connector token made to propose (a reading token lists no tool and is refused each one); never the demo company's or a submit-only token. 30 asks a minute per token.", need: "read", run: async (c) => {
      const caller = c.caller!;
      if (caller.purpose === SUBMIT_PURPOSE) return err(403, SUBMIT_ONLY_REFUSED);
      const demo = isDemoTenant(caller.tenantId);
      const company = (await c.env.sql.first<{ name: string }>("SELECT name FROM tenants WHERE id = ?", [caller.tenantId]))?.name ?? "the company";
      const text = await kit.text(c, 200_000);
      // The ask is written through the tenant-scoped layer of the token's own company (../headless/asks.ts createAsk).
      const ask = async (kind: Parameters<typeof createAsk>[1]["kind"], terms: unknown): Promise<AskOutcome> => {
        try {
          const a = await createAsk(c.env.sql, { tenantId: caller.tenantId, kind, terms, source: "mcp", by: proposerOf(caller), now: c.now, origin: c.env.origin });
          return { ok: true, ask: { id: a.id, kind: a.kind, status: a.status, terms_sha256: a.terms_sha256, signing_link: a.signing_link, executed: false } };
        } catch (e) {
          if (isGateRefusal(e)) return { ok: false, code: e.code, message: e.message };
          if (e instanceof HeadlessRefused) return { ok: false, code: e.status === 429 ? "rate_limited" : e.status === 400 ? "invalid_arguments" : "refused", message: e.message };
          throw e;
        }
      };
      const askStatus = async (id: string) => {
        if (!askIdOk(id)) return null;
        // Read under the token's own company (../headless/asks.ts oneAsk): another company's ask is not found.
        try {
          const v = await askNow(await oneAsk(c.db!, id), c.env.origin, c.now, c.env.engine?.(caller.tenantId) ?? null);
          return { id: v.id, kind: v.kind, status: v.status, status_words: v.status_words, payment: v.payment, terms_sha256: v.terms_sha256, signing_link: v.signing_link, expires_at: v.expires_at, engine_proposal_id: v.engine_proposal_id, executed: false };
        } catch (e) { if (e instanceof HeadlessRefused && e.status === 404) return null; throw e; }
      };
      const out = await mcpAnswer({ origin: c.env.origin, caller, db: c.db!.reader(), now: c.now, company, engine: null, demo, toolset: "headless", ask, askStatus }, text, c.req.headers);
      return out.status === 202 ? new Response(null, { status: 202 }) : json(out.status, out.body);
    } },

    { method: "POST", path: AWX_MCP_PATH, summary: "The Airwallex sandbox (test money), read only, as a Code Mode MCP server (docs/codemode.md): two tools, search over a small OpenAPI document of the allowed reads and execute running a declarative plan of GET calls. Never writes, pays or converts. A Claude connector token (or an access token from /oauth/token) as Authorization: Bearer; not the demo company's public token.", need: "read", run: async (c) => {
      const caller = c.caller!;
      if (caller.purpose === "claude-demo") return err(403, "the demo company's public token does not read the Airwallex sandbox; make a Claude connector token in Purser Cloud");
      // The shared sandbox account shows other pilots: never a submit-only token's (money-path review).
      if (caller.purpose === SUBMIT_PURPOSE) return err(403, SUBMIT_ONLY_REFUSED);
      if (await isSandbox(c.env.sql, caller.tenantId)) return json(403, { error: LIVE_REFUSED, code: "sandbox_live_refused" });
      // Production (money-path review): the one shared Airwallex sandbox account holds every pilot's payments and
      // payees, so no company reads it there, sandbox or not (invariant 4).
      if (c.env.noSamples) return json(403, { error: "the shared Airwallex sandbox account holds other companies' data; it is not read on this deployment", code: "shared_account_refused" });
      if (!(await withinRate(c.env.sql, `awx-mcp:${caller.tenantId}:${caller.principal}`, c.now, { windowSec: 60, max: AWX_MCP_PER_MINUTE }))) return err(429, "too many Airwallex reads; wait a minute");
      const out = await awxMcpAnswer({ port: c.env.awxGateway ?? null }, await kit.text(c, 100_000));
      return out.status === 202 ? new Response(null, { status: 202 }) : json(out.status, out.body);
    } },

    { method: "GET", path: "/connect-ai", summary: "How to connect each AI client (Claude, ChatGPT, Cursor, VS Code, Gemini CLI, Windsurf) to /mcp: a tab per client with an exact config or a one-click install link.", need: "public", run: async (c) => connectPage(c.env.origin) },
    { method: "GET", path: "/favicon.ico", summary: "Purser's icon (ICO, 32 and 48 px).", need: "public", run: async (c) => icon(bytes(ICON_ICO), "image/x-icon", c.url) },
    { method: "GET", path: "/favicon.svg", summary: "Purser's icon (SVG).", need: "public", run: async (c) => icon(ICON_SVG, "image/svg+xml", c.url) },
    { method: "GET", path: "/apple-touch-icon.png", summary: "Purser's icon for a home screen (PNG, 180 px).", need: "public", run: async (c) => icon(bytes(ICON_PNG_180), "image/png", c.url) },
    { method: "GET", path: "/icon.png", summary: "Purser's icon (PNG, 512 px): the MCP server's and the OAuth sign-in's.", need: "public", run: async (c) => icon(bytes(ICON_PNG_512), "image/png", c.url) },

    { method: "GET", path: "/.well-known/oauth-protected-resource", summary: "OAuth protected resource metadata (RFC 9728) for /mcp: this cloud is its authorization server.", need: "public", run: async (c) => json(200, protectedResource(c.env.origin)) },
    { method: "GET", path: "/.well-known/oauth-protected-resource/mcp", summary: "The same metadata at the path RFC 9728 derives from /mcp.", need: "public", run: async (c) => json(200, protectedResource(c.env.origin)) },
    { method: "GET", path: "/.well-known/oauth-authorization-server", summary: "OAuth authorization server metadata (RFC 8414): registration, the consent page and the token endpoint; PKCE S256; public clients.", need: "public", run: async (c) => json(200, authorizationServer(c.env.origin)) },
    { method: "POST", path: "/oauth/register", summary: "Dynamic client registration (RFC 7591) for a public client: { redirect_uris, client_name? }; its id is signed, nothing is stored.", need: "public", run: async (c) => {
      try {
        let b: unknown;
        try { b = JSON.parse(await kit.text(c, 20_000)); } catch { throw new OAuthRefused(400, "invalid_client_metadata", "the body is not JSON"); }
        return json(201, await registerClient(c.env.sessionSecret, b));
      } catch (e) {
        if (e instanceof OAuthRefused) return oauthError(e);
        throw e;
      }
    } },
    { method: "GET", path: "/oauth/authorize", summary: "The consent page: connect Claude with a connector token made in Purser Cloud, or open the demo company (read only). PKCE S256 required.", need: "public", run: async (c) => {
      try {
        const { ask, client } = await authorizeAsk(c.env.sessionSecret, c.env.origin, c.url.searchParams, c.env.outbound, c.now);
        return await consentPage(c.env.sessionSecret, ask, client, c.env.origin, c.now);
      } catch (e) {
        if (e instanceof OAuthRefused) return err(400, `${e.code}: ${e.message}`);
        throw e;
      }
    } },
    { method: "POST", path: "/oauth/authorize", summary: "The consent page's answer: the form's own token (signed, bound to this request, ten minutes, good once), then a live connector token (or the demo), then back to the client with a one-time code (five minutes).", need: "public", run: async (c) => {
      try {
        const out = await consent(c.env.sql, c.env.sessionSecret, c.env.origin, new URLSearchParams(await kit.text(c, 20_000)), c.now, c.env.outbound);
        return "page" in out ? out.page : new Response(null, { status: 303, headers: { location: out.redirect, "cache-control": "no-store", "referrer-policy": "no-referrer" } });
      } catch (e) {
        if (e instanceof OAuthRefused) return err(400, `${e.code}: ${e.message}`);
        throw e;
      }
    } },
    { method: "POST", path: "/oauth/token", summary: "A code and its PKCE verifier for an access token (authorization_code, public client). The token names the connector token it was issued for, never its secret; revoking that ends it.", need: "public", run: async (c) => {
      try {
        return json(200, await exchange(c.env.sql, c.env.sessionSecret, c.env.origin, await formOf(kit, c), c.now, c.env.outbound, c.req.headers.get("dpop") ? { jwt: c.req.headers.get("dpop")!, url: c.req.url } : null));
      } catch (e) {
        if (e instanceof OAuthRefused) return oauthError(e);
        throw e;
      }
    } },
  ];
}
