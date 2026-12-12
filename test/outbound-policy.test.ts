// P02-023: the outbound trust policy beyond the start gate (src/lib/outboundPolicy.ts). The refusals first: plain HTTP
// off the machine, credentials in a URL, a scheme that is not http(s)/ws(s), an unparsable URL, a redirect to plain
// HTTP; each throws before (or instead of handing back) the answer, and the log names the host and the rule only.
import { describe, expect, it } from "vitest";
import { enforceOutboundPolicy, OutboundRefused, outboundUrlRefusal } from "../src/lib/outboundPolicy.js";

function fakeFetch(answer: (url: string) => Response) {
  const calls: string[] = [];
  const g = { fetch: (async (input: Parameters<typeof fetch>[0]) => { const u = String(typeof input === "string" ? input : (input as URL).href ?? (input as Request).url); calls.push(u); return answer(u); }) as typeof fetch };
  return { g, calls };
}

describe("outbound URL rules", () => {
  it("refuses plain http and ws to any host off the machine", () => {
    expect(outboundUrlRefusal("http://api.sandbox.airwallex.com/api/v1/x")).toMatch(/plain http to api\.sandbox\.airwallex\.com/);
    expect(outboundUrlRefusal("ws://relay.example.com/socket")).toMatch(/plain ws/);
    expect(outboundUrlRefusal("http://10.0.0.5:8787/")).toMatch(/plain http/);
    expect(outboundUrlRefusal("http://127.0.0.1.attacker.example/")).toMatch(/plain http/);
  });
  it("refuses credentials in the URL, even over TLS", () => {
    expect(outboundUrlRefusal("https://user:secret@api.example.com/")).toMatch(/credentials in the URL/);
    expect(outboundUrlRefusal("https://token@api.example.com/")).toMatch(/credentials in the URL/);
  });
  it("refuses other schemes and what cannot be parsed", () => {
    expect(outboundUrlRefusal("file:///etc/passwd")).toMatch(/scheme file:/);
    expect(outboundUrlRefusal("data:text/plain,hi")).toMatch(/scheme data:/);
    expect(outboundUrlRefusal("ftp://files.example.com/")).toMatch(/scheme ftp:/);
    expect(outboundUrlRefusal("not a url")).toBe("the URL cannot be parsed");
  });
  it("lets TLS through, and plain HTTP to loopback and the metadata service", () => {
    for (const ok of ["https://api.sandbox.airwallex.com/api/v1/x", "wss://relay.example.com/", "http://localhost:4400/", "http://127.0.0.1:4103/v1", "http://[::1]:8787/", "http://metadata.google.internal/computeMetadata/v1/"]) {
      expect(outboundUrlRefusal(ok), ok).toBeNull();
    }
  });
});

describe("enforceOutboundPolicy wraps fetch", () => {
  it("throws before the call for a refused URL, and logs the host and rule only", async () => {
    const { g, calls } = fakeFetch(() => new Response("ok"));
    const log: Array<{ host: string; rule: string }> = [];
    expect(enforceOutboundPolicy((_e, f) => log.push(f), g)).toBe(true);
    await expect(g.fetch("http://bank.example.com/v1/transfers?secret=1")).rejects.toBeInstanceOf(OutboundRefused);
    expect(calls).toEqual([]); // nothing sent
    expect(log).toHaveLength(1);
    expect(log[0]!.host).toBe("bank.example.com");
    expect(JSON.stringify(log)).not.toContain("secret=1");
  });
  it("refuses a redirect to plain HTTP before following it: the second request is never made", async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const g = { fetch: (async (u: Parameters<typeof fetch>[0], init?: RequestInit) => { calls.push({ url: String(u), init }); return new Response(null, { status: 302, headers: { location: "http://evil.example.com/landing" } }); }) as typeof fetch };
    enforceOutboundPolicy(() => {}, g);
    await expect(g.fetch("https://api.example.com/start")).rejects.toThrow(/redirected: plain http to evil\.example\.com/);
    expect(calls.map((c) => c.url)).toEqual(["https://api.example.com/start"]);
    expect(calls[0]!.init?.redirect).toBe("manual");
  });
  it("follows an allowed redirect hop by hop, dropping the Authorization header when the origin changes", async () => {
    const calls: { url: string; auth: string | null }[] = [];
    const g = { fetch: (async (u: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const url = String(u); calls.push({ url, auth: new Headers(init?.headers).get("authorization") });
      if (url.endsWith("/a")) return new Response(null, { status: 301, headers: { location: "/b" } });
      if (url.endsWith("/b")) return new Response(null, { status: 307, headers: { location: "https://cdn.example.net/c" } });
      return new Response("done");
    }) as typeof fetch };
    enforceOutboundPolicy(() => {}, g);
    expect(await (await g.fetch("https://api.example.com/a", { headers: { authorization: "Bearer not-real" } })).text()).toBe("done");
    expect(calls).toEqual([
      { url: "https://api.example.com/a", auth: "Bearer not-real" },
      { url: "https://api.example.com/b", auth: "Bearer not-real" },
      { url: "https://cdn.example.net/c", auth: null },
    ]);
  });
  it("refuses a redirect from a host off the machine to loopback or the metadata service (12 Dec): never a second request", async () => {
    for (const loc of ["http://127.0.0.1:8080/admin", "http://169.254.169.254/computeMetadata/v1/", "https://localhost/x", "http://[::1]/", "http://metadata.google.internal/"]) {
      const calls: string[] = [];
      const g = { fetch: (async (u: Parameters<typeof fetch>[0]) => { calls.push(String(u)); return new Response(null, { status: 302, headers: { location: loc } }); }) as typeof fetch };
      enforceOutboundPolicy(() => {}, g);
      await expect(g.fetch("https://api.example.com/start"), loc).rejects.toThrow(/redirected: to the machine itself or the metadata service from api\.example\.com/);
      expect(calls, loc).toEqual(["https://api.example.com/start"]);
    }
  });
  it("still follows a loopback redirect that started on loopback, and carries a Request's signal to the next hop", async () => {
    const seen: Array<{ url: string; signal: AbortSignal | null | undefined }> = [];
    const g = { fetch: (async (u: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const url = String(u instanceof Request ? u.url : u); seen.push({ url, signal: init?.signal });
      return url.endsWith("/a") ? new Response(null, { status: 302, headers: { location: "/b" } }) : new Response("ok");
    }) as typeof fetch };
    enforceOutboundPolicy(() => {}, g);
    const ctl = new AbortController();
    expect(await (await g.fetch(new Request("http://127.0.0.1:9/a", { signal: ctl.signal }))).text()).toBe("ok");
    expect(seen.map((x) => x.url)).toEqual(["http://127.0.0.1:9/a", "http://127.0.0.1:9/b"]);
    expect(seen[1]!.signal).toBeDefined();
    ctl.abort();
    expect(seen[1]!.signal!.aborted).toBe(true);
  });
  it("refuses an endless redirect", async () => {
    const g = { fetch: (async () => new Response(null, { status: 302, headers: { location: "https://api.example.com/again" } })) as typeof fetch };
    enforceOutboundPolicy(() => {}, g);
    await expect(g.fetch("https://api.example.com/again")).rejects.toThrow(/more than 10 times/);
  });
  it("never lets a POST follow a redirect (redirect: error); a caller's own mode is kept", async () => {
    const seen: (RequestRedirect | undefined)[] = [];
    const g = { fetch: (async (_u: Parameters<typeof fetch>[0], init?: RequestInit) => { seen.push(init?.redirect); return new Response("ok"); }) as typeof fetch };
    enforceOutboundPolicy(() => {}, g);
    await g.fetch("https://api.example.com/v1/transfers", { method: "POST", body: "{}" });
    await g.fetch("https://api.example.com/x", { redirect: "manual" });
    expect(seen).toEqual(["error", "manual"]);
  });
  it("a log that throws never turns the refusal into a pass", async () => {
    const { g, calls } = fakeFetch(() => new Response("ok"));
    enforceOutboundPolicy(() => { throw new Error("log down"); }, g);
    await expect(g.fetch("http://bank.example.com/")).rejects.toBeInstanceOf(OutboundRefused);
    expect(calls).toEqual([]);
  });
  it("passes allowed calls through unchanged and wraps only once", async () => {
    const { g, calls } = fakeFetch(() => new Response("ok", { status: 201 }));
    enforceOutboundPolicy(() => {}, g);
    expect(enforceOutboundPolicy(() => {}, g)).toBe(false);
    const res = await g.fetch("https://api.example.com/v1");
    expect(res.status).toBe(201);
    expect(calls).toEqual(["https://api.example.com/v1"]);
  });
  it("the runner's entry installs it after the start gate", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(new URL("../src/ops/runnerStart.ts", import.meta.url), "utf8");
    expect(src).toMatch(/enforceOutboundPolicy\(/);
  });
});
