// Plain http answered 200 on both public hosts (v1.7.0 security review: purser-try's /v1/health and kit11's home over
// http://). Both Workers' entry points now send a request that came over http to the same address over https first,
// before anything else runs: 301 for GET and HEAD, 308 for any other method (so a client that follows it keeps its
// method). Never for a local host (wrangler dev, tests): localhost, *.localhost, 127.0.0.0/8, [::1], 0.0.0.0.
import { describe, expect, it } from "vitest";
import cloud, { type Bindings } from "../cloud/src/worker.js";
import { httpsRedirect } from "../src/lib/httpsRedirect.js";

/** A request as Cloudflare's edge hands it to a Worker after the visitor came over http. */
const edge = (u: string, init: RequestInit = {}) => new Request(u, { ...init, headers: { "x-forwarded-proto": "http", "cf-visitor": '{"scheme":"http"}' } });

describe("httpsRedirect", () => {
  it("sends http to the same host, path and query over https: 301 for GET and HEAD, 308 otherwise", () => {
    const r = httpsRedirect(edge("http://purser-try.max-31b.workers.dev/v1/health?x=1"))!;
    expect(r.status).toBe(301);
    expect(r.headers.get("location")).toBe("https://purser-try.max-31b.workers.dev/v1/health?x=1");
    expect(httpsRedirect(edge("http://kit11.max-31b.workers.dev/", { method: "HEAD" }))!.status).toBe(301);
    const post = httpsRedirect(edge("http://kit11.max-31b.workers.dev/api/approve", { method: "POST", body: "{}" }))!;
    expect(post.status).toBe(308);
    expect(post.headers.get("location")).toBe("https://kit11.max-31b.workers.dev/api/approve");
  });

  it("leaves https and local hosts alone", () => {
    expect(httpsRedirect(new Request("https://kit11.max-31b.workers.dev/"))).toBeNull();
    for (const u of ["http://localhost:8787/", "http://127.0.0.1:8787/x", "http://[::1]:8787/", "http://0.0.0.0:8787/", "http://purser.localhost/"]) {
      expect({ u, r: httpsRedirect(edge(u)) }).toEqual({ u, r: null });
    }
  });

  it("only when the edge says the visitor came over http: local workerd serves any host over http and says nothing", () => {
    // A test's https://cloud.test reaches local workerd as http://cloud.test with neither header: no redirect loop.
    expect(httpsRedirect(new Request("http://cloud.test/v1/health"))).toBeNull();
    expect(httpsRedirect(new Request("http://kit11.max-31b.workers.dev/", { headers: { "x-forwarded-proto": "https" } }))).toBeNull();
    expect(httpsRedirect(new Request("http://kit11.max-31b.workers.dev/", { headers: { "cf-visitor": '{"scheme":"https"}' } }))).toBeNull();
    expect(httpsRedirect(new Request("http://kit11.max-31b.workers.dev/", { headers: { "cf-visitor": '{"scheme":"http"}' } }))!.status).toBe(301);
    expect(httpsRedirect(new Request("http://kit11.max-31b.workers.dev/", { headers: { "x-forwarded-proto": "http" } }))!.status).toBe(301);
  });
});

describe("the entry points redirect first", () => {
  it("purser-try and Purser Cloud: http answers 301 to https before the Worker reads a binding", async () => {
    const res = await cloud.fetch(edge("http://purser-try.max-31b.workers.dev/v1/health"), {} as Bindings);
    expect(res.status).toBe(301);
    expect(res.headers.get("location")).toBe("https://purser-try.max-31b.workers.dev/v1/health");
  });

  // kit11's entry point: test/relay-worker-entry.test.ts ("sends plain http to https first").
});
