// ASVS V9.2.5 (Level 3): a backend TLS connection failure is logged, whichever module made the call
// (src/lib/tlsFailures.ts, wired in cloud/src/worker.ts, worker/src/index.ts and the runner's start). The call's own
// error or answer is unchanged; the log names the host and the reason, never the path, query or a header.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { classifyFetchError, instrumentFetch } from "../src/lib/tlsFailures.js";

const nodeError = (code: string) => Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error(code), { code }) });

describe("backend TLS failures are logged", () => {
  it("classifies Node's certificate and handshake errors as TLS, others as connection, an abort as neither", () => {
    for (const code of ["CERT_HAS_EXPIRED", "UNABLE_TO_VERIFY_LEAF_SIGNATURE", "DEPTH_ZERO_SELF_SIGNED_CERT", "ERR_TLS_CERT_ALTNAME_INVALID", "ERR_SSL_WRONG_VERSION_NUMBER"]) expect(classifyFetchError(nodeError(code)), code).toEqual({ kind: "tls", reason: code });
    expect(classifyFetchError(new Error("TLS handshake failed with the origin"))?.kind).toBe("tls");
    expect(classifyFetchError(nodeError("ECONNREFUSED"))).toEqual({ kind: "connection", reason: "ECONNREFUSED" });
    expect(classifyFetchError(Object.assign(new Error("aborted"), { name: "AbortError" }))).toBeNull();
  });

  it("logs a thrown TLS failure and a Cloudflare 526, with the host only; the caller still gets its error and its answer", async () => {
    const logged: unknown[] = [];
    const g = { fetch: (async (u: string) => {
      if (u.includes("expired")) throw nodeError("CERT_HAS_EXPIRED");
      return new Response("", { status: u.includes("badcert") ? 526 : 200 });
    }) as unknown as typeof fetch };
    expect(instrumentFetch((event, f) => logged.push({ event, ...f }), g)).toBe(true);
    expect(instrumentFetch(() => {}, g)).toBe(false); // once only
    await expect(g.fetch("https://expired.example/pay?token=secret-in-query")).rejects.toThrow("fetch failed");
    expect((await g.fetch("https://badcert.example/x")).status).toBe(526);
    expect((await g.fetch("https://ok.example/x")).status).toBe(200);
    expect(logged).toEqual([
      { event: "backend.tls_failure", host: "expired.example", reason: "CERT_HAS_EXPIRED" },
      { event: "backend.tls_failure", host: "badcert.example", reason: "invalid SSL certificate (Cloudflare 526)" },
    ]);
    expect(JSON.stringify(logged)).not.toContain("secret-in-query");
  });

  it("a logger that throws never breaks the call", async () => {
    const g = { fetch: (async () => { throw nodeError("CERT_HAS_EXPIRED"); }) as unknown as typeof fetch };
    instrumentFetch(() => { throw new Error("log down"); }, g);
    await expect(g.fetch("https://x.example")).rejects.toThrow("fetch failed");
  });

  it("is wired in both Workers and the runner's start", () => {
    for (const f of ["cloud/src/worker.ts", "worker/src/index.ts", "src/ops/runnerStart.ts"]) expect(readFileSync(new URL(`../${f}`, import.meta.url), "utf8"), f).toMatch(/^instrumentFetch\(/m);
  });
});
