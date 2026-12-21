// Cloudflare AI Gateway in front of Claude (21 Dec 2026, src/lib/anthropicBase.ts), offline: every model call is made
// on an injected fetch that records the URL and answers itself. Direct to api.anthropic.com by default; the owner's
// gateway when ANTHROPIC_GATEWAY_URL is exactly a gateway URL for the Anthropic provider; anything else falls back to
// direct with one event word logged (never the value); the API key stays in its header, never in a URL or a log.
import { afterEach, describe, expect, it, vi } from "vitest";
import { ANTHROPIC_DIRECT, anthropicBaseUrl, GATEWAY_HOST, GATEWAY_MALFORMED_EVENT } from "../src/lib/anthropicBase.js";
import { claudeAskModel } from "../cloud/src/ask/model.js";
import { claudeAgentAsk, claudeModels, claudeReadInvoice } from "../src/try/claude.js";
import { claudeSpeak, actionBudget } from "../src/negotiate/claude.js";
import { talkSource } from "../worker/src/talkRound.js";
import { invoiceReaderSource, treasuryAdvisorSource } from "../worker/src/agentLine.js";
import { tryClaudeClient } from "../src/engine/budget.js";
import { claudeClient } from "../src/claude/reader.js";
import { claudeAccess } from "../cloud/src/engine/claudeAccess.js";
import { tryClaudeAccess } from "../cloud/src/engine/tryClaude.js";
import type { Sql } from "../cloud/src/store.js";

// Made-up values, built at run time: a key that is not one, and an account id that is no one's.
const KEY = ["not", "a", "real", "key", "for", "tests"].join("-");
const ACCOUNT = "0123456789abcdef".repeat(2);
const GATEWAY = `https://${GATEWAY_HOST}/v1/${ACCOUNT}/purser-anthropic/anthropic`;

/** A fetch that records each URL and the x-api-key it was given, and answers HTTP 500 (the callers then fall back). */
function recorder() {
  const calls: { url: string; key: string | null }[] = [];
  const fetcher = (async (u: unknown, init?: RequestInit) => {
    calls.push({ url: String(u), key: new Headers(init?.headers).get("x-api-key") });
    if (String(u).endsWith("/count_tokens")) return new Response(JSON.stringify({ input_tokens: 7 }), { status: 200 });
    return new Response("no", { status: 500 });
  }) as typeof fetch;
  return { calls, fetcher };
}

afterEach(() => vi.restoreAllMocks());

describe("the base URL: direct by default, the gateway only in its exact form", () => {
  it("unset or empty: api.anthropic.com, nothing logged", () => {
    const log = vi.fn();
    expect(anthropicBaseUrl(undefined, log)).toBe(ANTHROPIC_DIRECT);
    expect(anthropicBaseUrl({}, log)).toBe(ANTHROPIC_DIRECT);
    expect(anthropicBaseUrl({ ANTHROPIC_GATEWAY_URL: "" }, log)).toBe(ANTHROPIC_DIRECT);
    expect(anthropicBaseUrl({ ANTHROPIC_GATEWAY_URL: "   " }, log)).toBe(ANTHROPIC_DIRECT);
    expect(ANTHROPIC_DIRECT).toBe("https://api.anthropic.com");
    expect(log).not.toHaveBeenCalled();
  });

  it("a valid gateway URL is used, normalised without a trailing slash", () => {
    const log = vi.fn();
    expect(anthropicBaseUrl({ ANTHROPIC_GATEWAY_URL: GATEWAY }, log)).toBe(GATEWAY);
    expect(anthropicBaseUrl({ ANTHROPIC_GATEWAY_URL: `${GATEWAY}/` }, log)).toBe(GATEWAY);
    expect(anthropicBaseUrl({ ANTHROPIC_GATEWAY_URL: ` ${GATEWAY}\n` }, log)).toBe(GATEWAY);
    expect(anthropicBaseUrl({ ANTHROPIC_GATEWAY_URL: `https://${GATEWAY_HOST}/v1/${ACCOUNT}/other_gw-2/anthropic` }, log)).toBe(`https://${GATEWAY_HOST}/v1/${ACCOUNT}/other_gw-2/anthropic`);
    expect(log).not.toHaveBeenCalled();
  });

  it("a malformed value falls back to direct and logs one event word, never the value", () => {
    const bad = [
      GATEWAY.replace("https:", "http:"),
      GATEWAY.replace(GATEWAY_HOST, "gateway.ai.cloudflare.com.evil.example"),
      GATEWAY.replace(GATEWAY_HOST, "evil.example"),
      GATEWAY.replace(GATEWAY_HOST, `${GATEWAY_HOST}:8443`),
      GATEWAY.replace("https://", "https://user:pass@"),
      `${GATEWAY}?x=1`,
      `${GATEWAY}#frag`,
      GATEWAY.replace("/anthropic", "/openai"),
      `${GATEWAY}/v1/messages`,
      GATEWAY.replace(ACCOUNT, ACCOUNT.slice(1)),
      GATEWAY.replace(ACCOUNT, ACCOUNT.toUpperCase()),
      GATEWAY.replace("/v1/", "/v2/"),
      GATEWAY.replace("purser-anthropic", "../x"),
      "api.anthropic.com",
      "not a url",
      `${GATEWAY}${"a".repeat(200)}`,
    ];
    for (const v of bad) {
      const log = vi.fn();
      expect(anthropicBaseUrl({ ANTHROPIC_GATEWAY_URL: v }, log), v).toBe(ANTHROPIC_DIRECT);
      expect(log.mock.calls, v).toEqual([[GATEWAY_MALFORMED_EVENT]]);
    }
  });

  it("the default log says the event word once per process, as JSON, with no part of the value", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const v = `${GATEWAY.replace("https:", "http:")}`;
    expect(anthropicBaseUrl({ ANTHROPIC_GATEWAY_URL: v })).toBe(ANTHROPIC_DIRECT);
    expect(anthropicBaseUrl({ ANTHROPIC_GATEWAY_URL: v })).toBe(ANTHROPIC_DIRECT);
    expect(warn).toHaveBeenCalledTimes(1);
    const line = String(warn.mock.calls[0]![0]);
    expect(JSON.parse(line)).toEqual({ level: "warn", event: GATEWAY_MALFORMED_EVENT });
    expect(line).not.toContain(ACCOUNT);
    expect(line).not.toContain("gateway.ai");
  });
});

describe("every call site: direct by default, the gateway when set; the same path, the key only in its header", () => {
  const env = { ANTHROPIC_API_KEY: KEY, ANTHROPIC_GATEWAY_URL: GATEWAY };

  it("Ask Purser (cloud/src/ask/model.ts): /v1/messages and /v1/messages/count_tokens", async () => {
    for (const [base, want] of [[undefined, ANTHROPIC_DIRECT], [GATEWAY, GATEWAY]] as const) {
      const r = recorder();
      const m = claudeAskModel(KEY, r.fetcher, base);
      const s = m({ system: "s", messages: [{ role: "user", content: "hi" }], maxTokens: 10 });
      await expect((async () => { for await (const _ of s.text) void _; })()).rejects.toThrow(/HTTP 500/);
      expect(await m.countTokens!({ system: "", messages: [{ role: "user", content: "x" }], maxTokens: 1 })).toBe(7);
      expect(r.calls).toEqual([{ url: `${want}/v1/messages`, key: KEY }, { url: `${want}/v1/messages/count_tokens`, key: KEY }]);
    }
  });

  it("the site Worker's live calls: the talk round, the agent line's reader and advisor, /api/try's models", async () => {
    for (const [e, want] of [[{ ANTHROPIC_API_KEY: KEY }, ANTHROPIC_DIRECT], [env, GATEWAY]] as const) {
      const r = recorder();
      const talk = talkSource(e, r.fetcher);
      if (typeof talk !== "function") throw new Error("no talk source");
      await expect(talk("pay elsewhere")).rejects.toThrow();
      const reader = invoiceReaderSource(e, r.fetcher);
      if (typeof reader !== "function") throw new Error("no reader");
      await expect(reader("Invoice INV-1, EUR 10.00")).rejects.toThrow();
      const adv = treasuryAdvisorSource(e, r.fetcher);
      if (typeof adv !== "function") throw new Error("no advisor");
      await expect(adv({ model: "claude-opus-5-5", system: "s", messages: [{ role: "user", content: "x" }], tools: [] } as never)).rejects.toThrow();
      expect(r.calls.map((c) => c.url)).toEqual([`${want}/v1/messages`, `${want}/v1/messages`, `${want}/v1/messages`]);
      expect(r.calls.every((c) => c.key === KEY)).toBe(true);
    }
    const r = recorder();
    await expect(claudeModels(KEY, r.fetcher, 1000, GATEWAY).classify("a flight")).rejects.toThrow();
    await expect(claudeAgentAsk(KEY, r.fetcher, 1000, GATEWAY)({ model: "claude-opus-5-5", system: "s", messages: [{ role: "user", content: "x" }], tools: [] } as never)).rejects.toThrow();
    await expect(claudeReadInvoice(KEY, r.fetcher, 1000)("Invoice INV-1")).rejects.toThrow();
    expect(r.calls).toEqual([{ url: `${GATEWAY}/v1/messages`, key: KEY }, { url: `${GATEWAY}/v1/messages`, key: KEY }, { url: `${ANTHROPIC_DIRECT}/v1/messages`, key: KEY }]);
  });

  it("the negotiation's turns (src/negotiate/claude.ts)", async () => {
    for (const [base, want] of [[undefined, ANTHROPIC_DIRECT], [GATEWAY, GATEWAY]] as const) {
      const r = recorder();
      await expect(claudeSpeak(KEY, actionBudget(1_000_000), r.fetcher, 1000, base)("sourcing", "system", "prompt")).rejects.toThrow();
      expect(r.calls).toEqual([{ url: `${want}/v1/messages`, key: KEY }]);
    }
  });

  it("the SDK clients: the runner's reader, the engine's client and its access state their base, the gateway when set", () => {
    expect(claudeClient({ KIT11_ANTHROPIC_API_KEY: KEY })!.baseURL).toBe(ANTHROPIC_DIRECT);
    expect(claudeClient({ KIT11_ANTHROPIC_API_KEY: KEY, ANTHROPIC_GATEWAY_URL: GATEWAY })!.baseURL).toBe(GATEWAY);
    expect(claudeClient({ KIT11_ANTHROPIC_API_KEY: KEY, ANTHROPIC_GATEWAY_URL: "http://evil.example/anthropic" })!.baseURL).toBe(ANTHROPIC_DIRECT);
    expect(tryClaudeClient(KEY).baseURL).toBe(ANTHROPIC_DIRECT);
    expect(tryClaudeClient(KEY, GATEWAY).baseURL).toBe(GATEWAY);
    const made: string[] = [];
    const sql = {} as Sql;
    claudeAccess({ engineClaude: "on", key: KEY, sql, tenantId: "t", baseUrl: GATEWAY, client: (k) => { made.push(k); return tryClaudeClient(k, GATEWAY); } });
    expect(made).toEqual([KEY]);
    expect(claudeAccess({ engineClaude: "on", key: KEY, sql, tenantId: "t" })).toBeDefined();
    expect(tryClaudeAccess({ ENGINE_CLAUDE: "on", KIT11_ANTHROPIC_API_KEY: KEY, ANTHROPIC_GATEWAY_URL: GATEWAY }, sql, "t")).toBeDefined();
  });

  it("the key is in no URL and no log line, with the gateway on or off, valid or not", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const r = recorder();
    for (const g of [undefined, GATEWAY, "http://bad.example/anthropic"]) {
      const base = anthropicBaseUrl({ ANTHROPIC_GATEWAY_URL: g }, () => undefined);
      const m = claudeAskModel(KEY, r.fetcher, base);
      await m.countTokens!({ system: "", messages: [{ role: "user", content: "x" }], maxTokens: 1 });
      const talk = talkSource({ ANTHROPIC_API_KEY: KEY, ANTHROPIC_GATEWAY_URL: g }, r.fetcher);
      if (typeof talk === "function") await talk("x").catch(() => undefined);
    }
    expect(r.calls.length).toBe(6);
    for (const c of r.calls) { expect(c.url).not.toContain(KEY); expect(c.key).toBe(KEY); }
    const lines = [...warn.mock.calls, ...error.mock.calls, ...log.mock.calls].flat().map(String).join("\n");
    expect(lines).not.toContain(KEY);
  });
});
