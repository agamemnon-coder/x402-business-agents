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
  it("refuses the answer of a redirect that ended on plain HTTP", async () => {
    const redirected = Object.assign(new Response("leaked"), {});
    Object.defineProperty(redirected, "redirected", { value: true });
    Object.defineProperty(redirected, "url", { value: "http://evil.example.com/landing" });
    const { g } = fakeFetch(() => redirected);
    enforceOutboundPolicy(() => {}, g);
    await expect(g.fetch("https://api.example.com/start")).rejects.toThrow(/redirected: plain http to evil\.example\.com/);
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
