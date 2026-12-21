// /.well-known/ai-catalog.json (src/lib/aiCatalog.ts, 21 Dec 2026): the AI Catalog (specVersion 0.9) that Agentic
// Resource Discovery 1.0 reads at the domain's well-known address, and Cloudflare's Agent Readiness scan checks (`ard`).
// Its media type and CORS, ARD's rules for each entry (section 4.2 and the conformance list of D.2, written out here as
// a schema), that every entry points at a document this site serves with the type it declares, and what stays out.
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { buildPages } from "../src/relay/assets.js";
import { pageResponse } from "../worker/src/core.js";
import { agentCommerceResponse } from "../worker/src/agentCommerce.js";
import { AI_CATALOG_PATH, AI_CATALOG_TYPE, SKILL_QUERIES, aiCatalog, publisherDomain } from "../src/lib/aiCatalog.js";
import { AGENT_LINKS } from "../src/lib/agentReadiness.js";
import { PUBLIC_SKILLS } from "../src/redesign/agentSkills.js";
import { SITE_URL } from "../src/ui/siteUrl.js";

const pages = buildPages();
const BASE = "https://purseragent.com";
const req = (path: string, method = "GET") => pageResponse(new Request(`${BASE}${path}`, { method }), pages);
/** A path as the Worker answers it: the pages, then the commerce discovery documents (/openapi.json). */
const serve = (path: string) => req(path) ?? agentCommerceResponse(new Request(`${BASE}${path}`));

/** ARD 1.0 section 4.2 and AI Catalog 0.9 "Catalog Entry", as a schema: what a conformant entry must carry. */
const Entry = z.object({
  "@context": z.literal("https://agenticresourcediscovery.org/context/v1"),
  // Appendix C: urn:air:<publisher>:<name>[:<kind>], lower case, no colon in name or kind (D.2: a departure is a warning; none here).
  identifier: z.string().regex(/^urn:air:purseragent\.com:[a-z0-9./-]+(?::[a-z0-9-]+)?$/),
  displayName: z.string().min(1),
  type: z.string().regex(/^[a-z]+\/[a-z0-9.+-]+$/),
  url: z.string().url(),
  description: z.string().min(1),
  tags: z.array(z.string()).optional(),
  representativeQueries: z.array(z.string().min(1)).min(2).max(5),
  capabilities: z.array(z.string()).optional(),
  digest: z.string().regex(/^sha256:[0-9a-f]{64}$/).optional(),
  publisher: z.object({ identifier: z.literal("purseragent.com"), displayName: z.string().min(1), identityType: z.literal("dns") }).strict(),
}).strict();
const Catalog = z.object({
  specVersion: z.string().regex(/^\d+\.\d+$/),
  host: z.object({ displayName: z.string().min(1), identifier: z.string(), documentationUrl: z.string().url(), logoUrl: z.string().url() }).strict(),
  entries: z.array(Entry).min(1),
}).strict();

describe("/.well-known/ai-catalog.json", () => {
  it("is application/ai-catalog+json, any origin may read it (no credentials), and it is not indexed as a page", async () => {
    const res = req(AI_CATALOG_PATH)!;
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe(AI_CATALOG_TYPE);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(res.headers.get("access-control-allow-credentials")).toBeNull();
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(Catalog.safeParse(JSON.parse(await res.text())).error?.issues ?? null).toBeNull();
  });

  it("answers HEAD, and refuses anything but GET and HEAD", () => {
    expect(req(AI_CATALOG_PATH, "HEAD")!.status).toBe(200);
    for (const m of ["POST", "PUT", "DELETE"]) expect(req(AI_CATALOG_PATH, m), m).toBeNull();
  });

  it("is the build's catalog, specVersion 0.9, its host purseragent.com", async () => {
    const served = JSON.parse(await req(AI_CATALOG_PATH)!.text()) as ReturnType<typeof aiCatalog>;
    expect(served.specVersion).toBe("0.9");
    expect(served.host).toEqual({ displayName: "Purser", identifier: "purseragent.com", documentationUrl: `${SITE_URL}/for-agents`, logoUrl: `${SITE_URL}/icon.png` });
    expect(publisherDomain()).toBe("purseragent.com");
  });

  it("lists the MCP server card, the A2A card, each published skill, the API catalog, /auth.md and x402's OpenAPI: nothing else", async () => {
    const { entries } = JSON.parse(await req(AI_CATALOG_PATH)!.text()) as ReturnType<typeof aiCatalog>;
    expect(entries.map((e) => [e.identifier, e.type, e.url.replace(SITE_URL, "")])).toEqual([
      ["urn:air:purseragent.com:purser:mcp", "application/mcp-server-card+json", "/.well-known/mcp/server-card.json"],
      ["urn:air:purseragent.com:purser:a2a", "application/a2a-agent-card+json", "/.well-known/agent-card.json"],
      ...PUBLIC_SKILLS.map((s) => [`urn:air:purseragent.com:${s.name}:skill`, "application/agent-skills+md", `/.well-known/agent-skills/${s.name}/SKILL.md`]),
      ["urn:air:purseragent.com:api-catalog", "application/linkset+json", "/.well-known/api-catalog"],
      ["urn:air:purseragent.com:auth:auth-md", "text/markdown", "/auth.md"],
      ["urn:air:purseragent.com:x402-testnet:openapi", "application/vnd.oai.openapi+json", "/openapi.json"],
    ]);
    // ARD 4.6: within one document an identifier without a version appears once.
    expect(new Set(entries.map((e) => e.identifier)).size).toBe(entries.length);
    // Exactly one of url or data (ARD 4.3): every entry references, none inlines.
    for (const e of entries) expect("data" in e, e.identifier).toBe(false);
  });

  it("points only at documents this site serves, each with the media type the entry declares (or JSON for the JSON ones)", async () => {
    const { entries } = JSON.parse(await req(AI_CATALOG_PATH)!.text()) as ReturnType<typeof aiCatalog>;
    for (const e of entries) {
      expect(e.url.startsWith(`${SITE_URL}/`), e.url).toBe(true);
      const res = serve(e.url.slice(SITE_URL.length))!;
      expect(res?.status, e.url).toBe(200);
      const type = res.headers.get("content-type") ?? "";
      if (e.type.endsWith("+json")) expect(type, e.url).toMatch(/^application\/([a-z0-9.+-]+\+)?json\b/);
      if (e.type.endsWith("+md") || e.type === "text/markdown") expect(type, e.url).toMatch(/^text\/markdown\b/);
      if (e.type === "application/mcp-server-card+json") expect(type).toBe("application/mcp-server-card+json");
      if (e.type === "application/linkset+json") expect(type).toMatch(/^application\/linkset\+json/);
    }
  });

  it("gives each skill the skills index's own digest: the SHA-256 of the SKILL.md served", async () => {
    const { entries } = JSON.parse(await req(AI_CATALOG_PATH)!.text()) as ReturnType<typeof aiCatalog>;
    const index = JSON.parse(await req("/.well-known/agent-skills/index.json")!.text()) as { skills: { name: string; digest: string; description: string }[] };
    for (const s of index.skills) {
      const e = entries.find((x) => x.identifier === `urn:air:purseragent.com:${s.name}:skill`)!;
      expect(e.digest, s.name).toBe(s.digest);
      expect(e.description, s.name).toBe(s.description);
      expect(SKILL_QUERIES[s.name]?.length, s.name).toBeGreaterThanOrEqual(2);
    }
    expect(entries.filter((e) => e.digest).length).toBe(PUBLIC_SKILLS.length);
  });

  it("claims no version, trust manifest or signature it does not have, holds no secret, and says test money", async () => {
    const text = await req(AI_CATALOG_PATH)!.text();
    expect(text).not.toMatch(/"(?:version|trustManifests|signature|additionalSignatures)"\s*:/);
    expect(text).not.toMatch(/sk-ant-|sk_live|pck_[A-Za-z0-9]{8,}|Bearer [A-Za-z0-9._-]{20,}|-----BEGIN/);
    expect(text).not.toMatch(/mainnet (?:is|now)|real money (?:is|now)/i);
    const { entries } = JSON.parse(text) as ReturnType<typeof aiCatalog>;
    for (const id of ["urn:air:purseragent.com:purser:mcp", "urn:air:purseragent.com:purser:a2a"]) expect(entries.find((e) => e.identifier === id)!.description).toMatch(/Never approves or pays.*Test money only\./);
    expect(entries.find((e) => e.identifier.includes("x402"))!.description).toMatch(/Testnet only: no mainnet network and no real money/);
  });

  it("is named in every public page's Link header with rel=\"ai-catalog\" (ARD 5.1, AI Catalog's link relation)", () => {
    expect(AGENT_LINKS).toContain(`<${AI_CATALOG_PATH}>; rel="ai-catalog"`);
    for (const p of ["/home", "/for-agents", "/docs"]) expect(req(p)!.headers.get("link"), p).toContain(`<${AI_CATALOG_PATH}>; rel="ai-catalog"`);
  });

  it("builds the same catalog from any skills list, and a skill without queries gets none invented", () => {
    const c = aiCatalog([{ name: "unknown-skill", description: "d", url: "/.well-known/agent-skills/unknown-skill/SKILL.md", digest: `sha256:${"0".repeat(64)}` }], "https://example.test");
    const e = c.entries.find((x) => x.identifier === "urn:air:example.test:unknown-skill:skill")!;
    expect(e.representativeQueries).toEqual([]);
    expect(e.url).toBe("https://example.test/.well-known/agent-skills/unknown-skill/SKILL.md");
    expect(c.host.identifier).toBe("example.test");
  });
});
