// A new company's mail address made on Cloudflare (18 Dec 2026; cloud/src/mailRoute.ts). Cloudflare is a stand-in here:
// it only lists rules and adds one; the refusals first: no token, a bad slug, a rule that sends the address elsewhere,
// Cloudflare saying no, and the token never in an answer.
import { describe, expect, it } from "vitest";
import { routeMailFor, type MailRouteCfg } from "../cloud/src/mailRoute.js";
import { ROUTES } from "../cloud/src/app.js";
import { ADMIN_ROUTE_SCOPES } from "../cloud/src/adminKeys.js";

const CFG: MailRouteCfg = { token: "tok-secret-123", zoneId: "d0236fa7e8a6918d1ea0d2a88d02304a", domain: "in.purseragent.com", worker: "purser-cloud" };
type R = { matchers: { type: string; field?: string; value?: string }[]; actions: { type: string; value?: string[] }[] };

function fakeCloudflare(rules: R[] = [], o: { refuse?: boolean } = {}) {
  const calls: { method: string; url: string; auth: string | null; body: unknown }[] = [];
  const out = async (url: string, init: RequestInit) => {
    const method = init.method ?? "GET";
    const body = init.body ? JSON.parse(String(init.body)) : null;
    calls.push({ method, url, auth: new Headers(init.headers).get("authorization"), body });
    if (o.refuse) return new Response(JSON.stringify({ success: false, errors: [{ message: "Authentication error" }] }), { status: 403 });
    if (method === "GET") return Response.json({ success: true, result: rules });
    rules.push(body as R);
    return Response.json({ success: true, result: body });
  };
  return { out, calls, rules };
}

describe("a company's mail address on Cloudflare", () => {
  it("a rule that does not read is passed over, never an error (found by fuzz/targets/forwarded-mail.ts)", async () => {
    const strange = [null, 7, { matchers: [null] }, { matchers: [{ type: "literal", field: "to", value: 7 }] }, { matchers: [{ type: "literal", field: "to", value: "acme-bv@in.purseragent.com" }], actions: [null] }] as unknown as R[];
    expect(await routeMailFor(fakeCloudflare(strange).out, CFG, "acme-bv")).toMatchObject({ routed: true, created: true });
  });
  it("adds one literal rule to this Worker, at the zone's rules, with the token; a second time adds nothing", async () => {
    const cf = fakeCloudflare([{ matchers: [{ type: "literal", field: "to", value: "max@purseragent.com" }], actions: [{ type: "forward", value: ["x@example.com"] }] }]);
    expect(await routeMailFor(cf.out, CFG, "acme-bv")).toEqual({ address: "acme-bv@in.purseragent.com", routed: true, created: true });
    const post = cf.calls.find((c) => c.method === "POST")!;
    expect(post.url).toBe("https://api.cloudflare.com/client/v4/zones/d0236fa7e8a6918d1ea0d2a88d02304a/email/routing/rules");
    expect(post.auth).toBe("Bearer tok-secret-123");
    expect(post.body).toMatchObject({ matchers: [{ type: "literal", field: "to", value: "acme-bv@in.purseragent.com" }], actions: [{ type: "worker", value: ["purser-cloud"] }] });
    expect(await routeMailFor(cf.out, CFG, "acme-bv")).toEqual({ address: "acme-bv@in.purseragent.com", routed: true, created: false });
    expect(cf.calls.filter((c) => c.method !== "GET" && c.method !== "POST")).toEqual([]);
    expect(cf.rules).toHaveLength(2);
  });

  it("refused: no token set; a bad slug; nothing is called", async () => {
    const cf = fakeCloudflare();
    expect(await routeMailFor(cf.out, undefined, "acme-bv")).toMatchObject({ routed: false, why: expect.stringMatching(/not set up/) });
    expect(await routeMailFor(cf.out, CFG, "Acme BV@evil")).toMatchObject({ routed: false });
    expect(await routeMailFor(cf.out, { ...CFG, zoneId: "../zones" }, "acme-bv")).toMatchObject({ routed: false });
    expect(cf.calls).toEqual([]);
  });

  it("refused: an existing rule that sends the address elsewhere is left as it is", async () => {
    const cf = fakeCloudflare([{ matchers: [{ type: "literal", field: "to", value: "acme-bv@in.purseragent.com" }], actions: [{ type: "forward", value: ["thief@example.com"] }] }]);
    expect(await routeMailFor(cf.out, CFG, "acme-bv")).toMatchObject({ routed: false, why: expect.stringMatching(/elsewhere/) });
    expect(cf.calls.some((c) => c.method !== "GET")).toBe(false);
  });

  it("Cloudflare saying no is said, without the token", async () => {
    const cf = fakeCloudflare([], { refuse: true });
    const r = await routeMailFor(cf.out, CFG, "acme-bv");
    expect(r).toMatchObject({ routed: false });
    expect(JSON.stringify(r)).not.toContain("tok-secret");
  });

  it("the retry route is the platform owner's alone", () => {
    const route = ROUTES.find((r) => r.method === "POST" && r.path === "/v1/admin/tenants/{id}/mail-route")!;
    expect(route.need).toBe("platform");
    expect(ADMIN_ROUTE_SCOPES["POST /v1/admin/tenants/{id}/mail-route"]).toBe("tenants");
  });
});
