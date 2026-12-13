// How an AI agent finds Purser and hands a person the next step (13 Dec 2026, the owner: "make it as easy as possible
// for AI agents to find me and use me for partnerships, pilots, demos"): the agent card's four next steps, the MCP card,
// the contact points in every page's JSON-LD, the alternate links in every head, the sitemap. Each next step is a link a
// person opens: no write endpoint, no e-mail address, nothing an agent can sign, approve or pay with.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildPages } from "../src/relay/assets.js";
import { pageResponse } from "../worker/src/core.js";
import { INDEXABLE_PATHS, SITEMAP_URLS } from "../src/lib/siteIndex.js";
import { agentActions, contactPoints, mcpCard, withContactPoints } from "../src/redesign/agentDiscovery.js";
import { SITE_URL } from "../src/ui/siteUrl.js";
import { PRIVACY_CONTACT } from "../src/redesign/privacy.js";

const pages = buildPages();
const req = (path: string, method = "GET") => pageResponse(new Request(`https://relay.example.test${path}`, { method }), pages);
const get = (path: string) => req(path)!;
const SECRET = /sk-ant-|sk_live|sk_test|Bearer [A-Za-z0-9._-]{20,}|-----BEGIN|AKIA[0-9A-Z]{16}|"(?:api_?key|secret|password|private_?key)"\s*:/i;
const ldOf = (html: string) => [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].flatMap((m) => { const v = JSON.parse(m[1]!) as unknown; return Array.isArray(v) ? v : [v]; }) as Record<string, unknown>[];

describe("the next steps an agent offers a person", () => {
  it("are four links to the site's own pages, each saying what to send and that a person decides", () => {
    const acts = agentActions(SITE_URL);
    expect(acts.map((a) => a.id)).toEqual(["request_pilot", "book_demo", "partnership_inquiry", "try_demo"]);
    for (const a of acts) {
      expect(a.url.startsWith(`${SITE_URL}/`), a.id).toBe(true);
      expect(a.url, a.id).not.toMatch(/\/api\/|mailto:/);
      expect(a.send.length, a.id).toBeGreaterThan(5);
      expect(a.next.length, a.id).toBeGreaterThan(5);
    }
    for (const id of ["request_pilot", "book_demo", "partnership_inquiry"]) expect(acts.find((a) => a.id === id)!.url).toBe(`${SITE_URL}/business#pilot`);
    expect(acts.filter((a) => a.id !== "try_demo").every((a) => /a person/.test(a.next))).toBe(true);
  });

  it("are in the agent card, which still says an agent never signs up, approves or pays", async () => {
    const card = await get("/.well-known/agent-card.json").json() as { skills: { id: string; url: string; description: string }[]; limits: string };
    for (const a of agentActions(SITE_URL)) {
      const s = card.skills.find((x) => x.id === a.id)!;
      expect(s.url, a.id).toBe(a.url);
      expect(s.description, a.id).toContain(a.send);
    }
    expect(card.limits).toMatch(/never sign a company up, approve or pay/);
    expect(JSON.stringify(card)).not.toMatch(SECRET);
  });

  it("carry no e-mail address: the personal one stays on /privacy only", () => {
    const all = JSON.stringify({ acts: agentActions(SITE_URL), cp: contactPoints(SITE_URL), mcp: mcpCard(SITE_URL) });
    expect(all).not.toContain(PRIVACY_CONTACT);
    expect(all).not.toMatch(/[A-Za-z0-9._-]+@[A-Za-z0-9-]+\.[a-z]{2,}/);
  });
});

it("llms.txt offers the same next steps, with the reply time the form's code sets", async () => {
  const { PILOT_REPLY_WORKING_DAYS } = await import("../src/business/pilotRequest.js");
  const llms = readFileSync("llms.txt", "utf8");
  expect(llms).toContain(`${SITE_URL}/business#pilot (name and work e-mail only; a person replies within ${PILOT_REPLY_WORKING_DAYS} working days)`);
  expect(llms).toContain(`${SITE_URL}/.well-known/mcp.json`);
  expect(llms.indexOf("## For AI assistants and buying agents")).toBeLessThan(llms.indexOf("## In one minute"));
});

describe("/.well-known/mcp.json", () => {
  it("is JSON anyone may read, pointing at the MCP server server.json registers, read-only", async () => {
    const res = get("/.well-known/mcp.json");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/json; charset=utf-8");
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    const text = await res.text();
    const card = JSON.parse(text) as ReturnType<typeof mcpCard>;
    const server = JSON.parse(readFileSync("server.json", "utf8")) as { name: string; version: string; remotes: { url: string }[] };
    expect(card.schema).toBe("purser.mcp-card/v1");
    expect(card.name).toBe(server.name);
    expect(card.version).toBe(server.version);
    expect(card.endpoint.url).toBe(server.remotes[0]!.url);
    expect(card.cannot).toMatch(/approve, pay/);
    expect(card.money).toBe("test money only");
    expect(text).not.toMatch(SECRET);
  });

  it("refuses a write: only GET and HEAD reach it", () => {
    for (const m of ["POST", "PUT", "DELETE"]) expect(req("/.well-known/mcp.json", m), m).toBeNull();
  });

  it("refuses to build when server.json's remote is not Purser Cloud's MCP address", () => {
    const server = JSON.parse(readFileSync("server.json", "utf8")) as NonNullable<Parameters<typeof mcpCard>[1]>;
    expect(() => mcpCard(SITE_URL, server)).not.toThrow();
    expect(() => mcpCard(SITE_URL, { ...server, remotes: [{ ...server.remotes[0]!, url: "https://elsewhere.example/mcp" }] })).toThrow(/not Purser Cloud's MCP address/);
    expect(() => mcpCard(SITE_URL, { ...server, remotes: [] })).toThrow();
  });
});

describe("every public page", () => {
  it("is in the sitemap, the partner page and the pilot's scope too", () => {
    for (const p of ["/for-agents", "/partners/airwallex", "/pilot-scope", "/docs", "/privacy", "/security", "/status"]) expect(SITEMAP_URLS, p).toContain(`${SITE_URL}${p}`);
  });

  it("links llms.txt and the agent card in its head, and its Organization carries the contact points", async () => {
    let orgs = 0;
    for (const p of INDEXABLE_PATHS.filter((x) => x !== "/try")) {
      const res = get(p);
      if (res.status !== 200 || !(res.headers.get("content-type") ?? "").startsWith("text/html")) continue;
      const html = await res.text();
      expect(html, p).toContain('<link rel="alternate" type="text/plain" href="/llms.txt"');
      expect(html, p).toContain('<link rel="alternate" type="application/json" href="/.well-known/agent-card.json"');
      for (const n of ldOf(html).filter((x) => x["@type"] === "Organization")) {
        orgs++;
        expect((n.contactPoint as { contactType: string }[]).map((c) => c.contactType), p).toEqual(["pilot request", "demo request", "partnerships", "product demo"]);
      }
    }
    expect(orgs).toBeGreaterThanOrEqual(2); // Home and /for-agents
  });

  it("keeps a page's own contact points, and leaves every other node as it was", () => {
    const own = { "@type": "Organization", name: "X", contactPoint: [] };
    expect(withContactPoints([own, { "@type": "WebPage" }])).toEqual([own, { "@type": "WebPage" }]);
  });
});
