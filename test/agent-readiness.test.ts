// Cloudflare Agent Readiness, Level 3 and up (21 Dec 2026): the MCP Server Card (SEP-2127), the A2A Agent Card with A2A
// 1.0's required fields, the Agent Skills discovery index (v0.2.0) and its SKILL.md files, and Web Bot Auth's signed key
// directory and request signatures (RFC 9421, draft-ietf-webbotauth-httpsig-protocol-01). Every key here is made by the
// test; no key is in the repository. Each signature is checked against a signature base this file builds itself.
import { createHash, createPublicKey, generateKeyPairSync, verify } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildPages } from "../src/relay/assets.js";
import { pageResponse } from "../worker/src/core.js";
import { MCP_PROTOCOL_VERSIONS, SERVER_CARD_SCHEMA, serverCard } from "../src/redesign/agentDiscovery.js";
import { agentSkills, frontMatter, PUBLIC_SKILLS, SKILLS_SCHEMA } from "../src/redesign/agentSkills.js";
import { PROTOCOL_VERSIONS } from "../cloud/src/claude/mcp.js";
import { agentCard as cloudAgentCard } from "../cloud/src/discovery.js";
import { PURSER_CLOUD_MCP, PURSER_CLOUD_URL } from "../src/ui/more.js";
import { SITE_URL } from "../src/ui/siteUrl.js";
import { DIRECTORY_PATH, DIRECTORY_TTL_S, DIRECTORY_TYPE, REQUEST_SIGNATURE_TTL_S, SIGNATURE_AGENT_URL, authorityOf, directoryResponse, jwkThumbprint, loadSigner, signRequest, signedFetch } from "../worker/src/webBotAuth.js";

const pages = buildPages();
const req = (path: string, method = "GET") => pageResponse(new Request(`https://relay.example.test${path}`, { method }), pages);
const get = (path: string) => req(path)!;
const read = (p: string) => readFileSync(p, "utf8");
const SECRET = /sk-ant-|sk_live|sk_test|-----BEGIN|AKIA[0-9A-Z]{16}|"d"\s*:|"(?:api_?key|secret|password|private_?key)"\s*:/i;

describe("the MCP Server Card", () => {
  it("is served at /.well-known/mcp/server-card.json in SEP-2127's shape, from server.json", async () => {
    const res = get("/.well-known/mcp/server-card.json");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/mcp-server-card+json");
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    const text = await res.text();
    const card = JSON.parse(text) as ReturnType<typeof serverCard>;
    const server = JSON.parse(read("server.json")) as { name: string; version: string; description: string; remotes: { url: string; type: string }[] };
    expect(card.$schema).toBe(SERVER_CARD_SCHEMA);
    expect(card.name).toBe(server.name);
    expect(card.name).toMatch(/^[a-z0-9-]+(?:\.[a-z0-9-]+)+\/[a-z0-9._-]+$/i); // reverse-DNS, as the schema asks
    expect(card.version).toBe(server.version);
    expect(card.description).toBe(server.description);
    expect(card.remotes).toHaveLength(1);
    expect(card.remotes[0]).toMatchObject({ type: "streamable-http", url: PURSER_CLOUD_MCP });
    expect(text).not.toMatch(SECRET);
    expect(card._meta["com.purseragent/discovery"].cannot).toMatch(/approve, pay/);
  });

  it("names exactly the MCP revisions Purser Cloud's server speaks", () => {
    expect([...MCP_PROTOCOL_VERSIONS]).toEqual([...PROTOCOL_VERSIONS]);
    expect(serverCard().remotes[0]!.supportedProtocolVersions).toEqual([...PROTOCOL_VERSIONS]);
  });

  it("is also in /.well-known/mcp.json, beside the fields that file had before", async () => {
    const card = await get("/.well-known/mcp.json").json() as Record<string, unknown>;
    expect(card.$schema).toBe(SERVER_CARD_SCHEMA);
    expect(card.remotes).toEqual(serverCard().remotes);
    expect(card.schema).toBe("purser.mcp-card/v1");
    expect((card.endpoint as { url: string }).url).toBe(PURSER_CLOUD_MCP);
  });

  it("answers only GET and HEAD", () => {
    for (const m of ["POST", "PUT", "DELETE"]) expect(req("/.well-known/mcp/server-card.json", m), m).toBeNull();
    expect(req("/.well-known/mcp/server-card.json", "HEAD")!.status).toBe(200);
  });
});

/** A2A 1.0's required AgentCard and AgentSkill fields (specification/a2a.proto, field_behavior REQUIRED). */
function a2a10Problems(card: Record<string, unknown>): string[] {
  const bad: string[] = [];
  const str = (o: Record<string, unknown>, k: string, w: string) => { if (typeof o[k] !== "string" || !(o[k] as string)) bad.push(`${w}.${k}`); };
  for (const k of ["name", "description", "version"]) str(card, k, "card");
  const ifs = card.supportedInterfaces as Record<string, unknown>[] | undefined;
  if (!Array.isArray(ifs) || !ifs.length) bad.push("card.supportedInterfaces");
  for (const [i, f] of (ifs ?? []).entries()) {
    for (const k of ["url", "protocolBinding", "protocolVersion"]) str(f, k, `interface ${i}`);
    if (typeof f.url === "string" && !f.url.startsWith("https://")) bad.push(`interface ${i}.url is not https`);
  }
  if (!card.capabilities || typeof card.capabilities !== "object") bad.push("card.capabilities");
  for (const k of ["defaultInputModes", "defaultOutputModes", "skills"]) if (!Array.isArray(card[k]) || !(card[k] as unknown[]).length) bad.push(`card.${k}`);
  for (const s of (card.skills ?? []) as Record<string, unknown>[]) {
    for (const k of ["id", "name", "description"]) str(s, k, `skill ${String(s.id)}`);
    if (!Array.isArray(s.tags) || !s.tags.length) bad.push(`skill ${String(s.id)}.tags`);
  }
  return bad;
}

describe("the A2A Agent Card", () => {
  it("has A2A 1.0's required fields at /.well-known/agent-card.json, its interface Purser Cloud's A2A endpoint", async () => {
    const card = await get("/.well-known/agent-card.json").json() as Record<string, unknown>;
    expect(a2a10Problems(card)).toEqual([]);
    expect(card.supportedInterfaces).toEqual([{ url: `${PURSER_CLOUD_URL}v1/agents/a2a`, protocolBinding: "JSONRPC", protocolVersion: "0.3" }, { url: "https://cloud.example.test/v1/a2a", protocolBinding: "JSONRPC", protocolVersion: "0.3" }]);
    // The 0.3 fields agree with it: the endpoint speaks protocol 0.3 (cloud/src/agentPassRoutes.ts).
    expect(card).toMatchObject({ url: `${PURSER_CLOUD_URL}v1/agents/a2a`, preferredTransport: "JSONRPC", protocolVersion: "0.3.0" });
    expect(await get("/.well-known/agent.json").json()).toEqual(card);
  });

  it("finds a missing required field (the validator itself)", () => {
    expect(a2a10Problems({ name: "x", skills: [{ id: "s" }] })).toEqual(expect.arrayContaining(["card.description", "card.version", "card.supportedInterfaces", "card.capabilities", "skill s.name", "skill s.tags"]));
  });

  it("Purser Cloud's own card names the same endpoint in A2A 1.0's field, signed or not", () => {
    const card = cloudAgentCard("https://cloud.example.test") as Record<string, unknown>;
    expect(card.supportedInterfaces).toEqual([{ url: "https://cloud.example.test/v1/agents/a2a", protocolBinding: "JSONRPC", protocolVersion: "0.3" }]);
  });
});

describe("the Agent Skills discovery index", () => {
  it("lists the public skills in the v0.2.0 format, each digest the SHA-256 of the SKILL.md it serves", async () => {
    const res = get("/.well-known/agent-skills/index.json");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/json; charset=utf-8");
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    const index = await res.json() as { $schema: string; skills: { name: string; type: string; description: string; url: string; digest: string }[] };
    expect(index.$schema).toBe(SKILLS_SCHEMA);
    expect(index.skills.map((s) => s.name)).toEqual(PUBLIC_SKILLS.map((s) => s.name));
    for (const s of index.skills) {
      expect(s.type, s.name).toBe("skill-md");
      expect(s.url, s.name).toBe(`/.well-known/agent-skills/${s.name}/SKILL.md`);
      expect(s.digest, s.name).toMatch(/^sha256:[0-9a-f]{64}$/);
      const md = get(s.url);
      expect(md.status, s.name).toBe(200);
      expect(md.headers.get("content-type"), s.name).toBe("text/markdown; charset=utf-8");
      const bytes = Buffer.from(await md.arrayBuffer());
      expect(`sha256:${createHash("sha256").update(bytes).digest("hex")}`, s.name).toBe(s.digest);
      expect(frontMatter(bytes.toString("utf8"))).toEqual({ name: s.name, description: s.description });
    }
  });

  it("serves the repository's own files, and none of the maintainers' commands", () => {
    for (const s of PUBLIC_SKILLS) expect(pages.agentGuide!.skills!.files[s.name]).toBe(read(s.file));
    for (const name of ["verify-money-path", "new-rail", "purser-security-review", "explain-payment", "..%2f..%2fCLAUDE.md"]) expect(req(`/.well-known/agent-skills/${name}/SKILL.md`), name).toBeNull();
  });

  it("refuses to build a skill whose front matter names another skill", () => {
    const text = read(PUBLIC_SKILLS[0]!.file);
    expect(() => agentSkills(() => text, [{ name: "not-this-one", file: "x" }])).toThrow(/names "show-my-books"/);
    expect(() => frontMatter("# no front matter")).toThrow();
  });
});

// --- Web Bot Auth ---------------------------------------------------------------------------------------------------

/** A fresh Ed25519 key, as the owner's script makes it: the private JWK (the secret's text) and the public key. */
function testKey() {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const jwk = privateKey.export({ format: "jwk" }) as { d: string; x: string };
  return { secret: JSON.stringify({ kty: "OKP", crv: "Ed25519", d: jwk.d, x: jwk.x }), x: jwk.x, publicKey };
}
const thumbOf = (x: string) => createHash("sha256").update(`{"crv":"Ed25519","kty":"OKP","x":"${x}"}`).digest("base64url");
/** One member of a Signature-Input or Signature dictionary, by label. */
const member = (header: string, label: string) => header.split(/,\s*(?=sig\d+=)/).find((m) => m.startsWith(`${label}=`))!.slice(label.length + 1);
const verifies = (base: string, sig: string, publicKey: ReturnType<typeof createPublicKey>) => verify(null, Buffer.from(base), publicKey, Buffer.from(sig.replace(/^:|:$/g, ""), "base64"));
const NOW = Date.parse("2026-12-21T12:00:00Z");
const dirReq = (method = "GET") => new Request(`https://purseragent.com${DIRECTORY_PATH}`, { method });

describe("Web Bot Auth's key directory", () => {
  it("answers 404 while no key is set, and for a secret that is not an Ed25519 private JWK", async () => {
    for (const env of [{}, { WEB_BOT_AUTH_KEY: "" }, { WEB_BOT_AUTH_KEY: "not json" }, { WEB_BOT_AUTH_KEY: JSON.stringify({ kty: "RSA", n: "x", e: "AQAB" }) }, { WEB_BOT_AUTH_KEY: JSON.stringify({ kty: "OKP", crv: "Ed25519", x: testKey().x }) }]) {
      const res = (await directoryResponse(dirReq(), env, NOW))!;
      expect(res.status, JSON.stringify(env)).toBe(404);
      expect(res.headers.get("signature")).toBeNull();
    }
  });

  it("leaves every other request to the rest of the Worker", async () => {
    const { secret } = testKey();
    expect(await directoryResponse(new Request("https://purseragent.com/"), { WEB_BOT_AUTH_KEY: secret }, NOW)).toBeNull();
    for (const m of ["POST", "PUT", "DELETE"]) expect(await directoryResponse(dirReq(m), { WEB_BOT_AUTH_KEY: secret }, NOW), m).toBeNull();
  });

  it("publishes the public key as a JWK Set, with the draft's media type, its kid the JWK thumbprint, no private part", async () => {
    const k = testKey();
    const res = (await directoryResponse(dirReq(), { WEB_BOT_AUTH_KEY: k.secret }, NOW))!;
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe(DIRECTORY_TYPE);
    expect(res.headers.get("cache-control")).toBe(`public, max-age=${DIRECTORY_TTL_S}`);
    const text = await res.text();
    expect(text).not.toMatch(SECRET);
    const body = JSON.parse(text) as { keys: Record<string, string>[] };
    expect(body.keys).toEqual([{ kty: "OKP", crv: "Ed25519", x: k.x, kid: thumbOf(k.x), use: "sig" }]);
    expect(await jwkThumbprint(k.x)).toBe(thumbOf(k.x));
  });

  it("signs itself with its key: @authority;req and Content-Digest, tag http-message-signatures-directory, a day", async () => {
    const k = testKey();
    const res = (await directoryResponse(dirReq(), { WEB_BOT_AUTH_KEY: k.secret }, NOW))!;
    const body = await res.text();
    const digest = `sha-256=:${createHash("sha256").update(body).digest("base64")}:`;
    expect(res.headers.get("content-digest")).toBe(digest);
    const created = NOW / 1000;
    const params = `("@authority";req "content-digest");alg="ed25519";created=${created};expires=${created + DIRECTORY_TTL_S};keyid="${thumbOf(k.x)}";tag="http-message-signatures-directory"`;
    expect(res.headers.get("signature-input")).toBe(`sig1=${params}`);
    const base = `"@authority";req: purseragent.com\n"content-digest": ${digest}\n"@signature-params": ${params}`;
    expect(verifies(base, member(res.headers.get("signature")!, "sig1"), k.publicKey)).toBe(true);
    // Re-served under another authority, the same signature no longer verifies.
    expect(verifies(base.replace("purseragent.com", "elsewhere.example"), member(res.headers.get("signature")!, "sig1"), k.publicKey)).toBe(false);
  });

  it("publishes the next key beside the current one while rotating, each signing the response once", async () => {
    const a = testKey(), b = testKey();
    const res = (await directoryResponse(dirReq(), { WEB_BOT_AUTH_KEY: a.secret, WEB_BOT_AUTH_KEY_NEXT: b.secret }, NOW))!;
    const body = await res.text();
    expect((JSON.parse(body) as { keys: { x: string }[] }).keys.map((key) => key.x)).toEqual([a.x, b.x]);
    const digest = res.headers.get("content-digest")!;
    for (const [label, k] of [["sig1", a], ["sig2", b]] as const) {
      const params = member(res.headers.get("signature-input")!, label);
      expect(params).toContain(`keyid="${thumbOf(k.x)}"`);
      expect(verifies(`"@authority";req: purseragent.com\n"content-digest": ${digest}\n"@signature-params": ${params}`, member(res.headers.get("signature")!, label), k.publicKey), label).toBe(true);
    }
    // The same key in both secrets is published once.
    const same = (await directoryResponse(dirReq(), { WEB_BOT_AUTH_KEY: a.secret, WEB_BOT_AUTH_KEY_NEXT: a.secret }, NOW))!;
    expect((await same.json() as { keys: unknown[] }).keys).toHaveLength(1);
  });

  it("answers HEAD with the headers and no body", async () => {
    const res = (await directoryResponse(dirReq("HEAD"), { WEB_BOT_AUTH_KEY: testKey().secret }, NOW))!;
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe(DIRECTORY_TYPE);
    expect(await res.text()).toBe("");
  });
});

describe("Web Bot Auth's request signatures", () => {
  it("cover @method, @authority, @path and the Signature-Agent member, tag web-bot-auth, five minutes", async () => {
    const k = testKey();
    const signer = (await loadSigner(k.secret))!;
    const h = await signRequest("https://purser-try.max-31b.workers.dev/mcp?x=1", "post", signer, NOW);
    expect(h["signature-agent"]).toBe(`sig1="${SIGNATURE_AGENT_URL}"`);
    expect(SIGNATURE_AGENT_URL).toBe(`${SITE_URL}${DIRECTORY_PATH}`);
    const params = member(h["signature-input"]!, "sig1");
    const created = NOW / 1000;
    expect(params).toMatch(new RegExp(`^\\("@method" "@authority" "@path" "signature-agent";key="sig1"\\);alg="ed25519";created=${created};expires=${created + REQUEST_SIGNATURE_TTL_S};keyid="${thumbOf(k.x)}";nonce="[A-Za-z0-9_-]{22}";tag="web-bot-auth"$`));
    const base = `"@method": POST\n"@authority": purser-try.max-31b.workers.dev\n"@path": /mcp\n"signature-agent";key="sig1": "${SIGNATURE_AGENT_URL}"\n"@signature-params": ${params}`;
    expect(verifies(base, member(h.signature!, "sig1"), k.publicKey)).toBe(true);
    expect(verifies(base.replace("/mcp", "/elsewhere"), member(h.signature!, "sig1"), k.publicKey)).toBe(false);
  });

  it("works out @authority as RFC 9421 does: lower case, no default port", () => {
    expect(authorityOf(new URL("https://Example.COM:443/a"))).toBe("example.com");
    expect(authorityOf(new URL("https://example.com:8443/a"))).toBe("example.com:8443");
  });

  it("signedFetch adds the three headers and changes nothing else; without a key it is the plain fetch", async () => {
    const k = testKey();
    const seen: { url: string; init: RequestInit }[] = [];
    const fake = async (url: string, init: RequestInit) => { seen.push({ url, init }); return new Response("ok"); };
    const init: RequestInit = { method: "POST", body: "{}", redirect: "manual", headers: { "content-type": "application/json", authorization: "Bearer purser-demo-read-only" } };
    await signedFetch(fake, k.secret, () => NOW)("https://purser-try.max-31b.workers.dev/mcp", init);
    const sent = seen[0]!;
    expect(sent.url).toBe("https://purser-try.max-31b.workers.dev/mcp");
    expect(sent.init.body).toBe("{}");
    expect(sent.init.method).toBe("POST");
    expect(sent.init.redirect).toBe("manual");
    const h = new Headers(sent.init.headers);
    expect(h.get("content-type")).toBe("application/json");
    expect(h.get("authorization")).toBe("Bearer purser-demo-read-only");
    expect([...h.keys()].sort()).toEqual(["authorization", "content-type", "signature", "signature-agent", "signature-input"]);
    // Without a key (or with a bad one): the request exactly as given.
    for (const secret of [undefined, "", "{}"]) {
      seen.length = 0;
      await signedFetch(fake, secret, () => NOW)("https://example.test/", init);
      expect(seen[0]!.init).toBe(init);
    }
  });

  it("leaves a request that already carries a signature as it is", async () => {
    const seen: RequestInit[] = [];
    const init: RequestInit = { method: "GET", headers: { signature: "sig9=:AAAA:" } };
    await signedFetch(async (_u, i) => { seen.push(i); return new Response(""); }, testKey().secret)("https://example.test/", init);
    expect(seen[0]).toBe(init);
  });
});
