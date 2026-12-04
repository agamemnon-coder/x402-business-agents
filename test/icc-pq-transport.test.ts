// The ICC exchange's hybrid wrapper (src/icc/pqTransport.ts): the service's RSA-OAEP JWE (its format) carried in TLS 1.3
// that offers X25519MLKEM768 alone. Loopback servers stand in for the ICC host; no network. Refusals first: a host that
// will not negotiate the hybrid group gets nothing, and the client says nothing was sent; the switch decides the suite.
import { execFileSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import tls from "node:tls";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { setCryptoOverride } from "../src/config/cryptoAgility.js";
import { IccClient, IccNotAllowed } from "../src/icc/client.js";
import { ICC_MLE_CLASSICAL, ICC_MLE_HYBRID, ICC_PQ_GROUP, iccMleSuite, IccPqTlsRefused, pqTlsFetch } from "../src/icc/pqTransport.js";

const haveOpenssl = (() => { try { execFileSync("openssl", ["version"], { stdio: "ignore" }); return true; } catch { return false; } })();
const dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "icc-pqtls-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
afterEach(() => setCryptoOverride(null));
let certs: { key: string; cert: string } | null = null;
function selfSigned(): { key: string; cert: string } {
  if (!certs) {
    execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256", "-nodes", "-days", "1", "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost", "-keyout", join(dir, "key.pem"), "-out", join(dir, "cert.pem")], { stdio: "ignore" });
    certs = { key: readFileSync(join(dir, "key.pem"), "utf8"), cert: readFileSync(join(dir, "cert.pem"), "utf8") };
  }
  return certs;
}

/** A loopback HTTPS stand-in that accepts only `groups`; it records every byte of application data it receives. */
async function standIn<T>(groups: string, run: (url: string, ca: string, seen: () => string) => Promise<T>): Promise<T> {
  const { key, cert } = selfSigned();
  let received = "";
  const server = tls.createServer({ key, cert, minVersion: "TLSv1.3", ecdhCurve: groups }, (s) => {
    s.on("data", (d: Buffer) => {
      received += d.toString("utf8");
      if (received.includes("\r\n\r\n") && received.includes('"encryptedRequest"')) s.end('HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: 11\r\nconnection: close\r\n\r\n{"ok":true}');
    });
    s.on("error", () => undefined);
  });
  server.on("tlsClientError", () => undefined);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  try { return await run(`https://localhost:${port}/icc/v1/instructions`, cert, () => received); } finally { await new Promise((r) => server.close(r)); }
}

const post = { method: "POST", headers: { "content-type": "application/json" }, body: '{"encryptedRequest":"a.b.c.d.e"}' };
const opensslHasPq = (() => { try { tls.createSecureContext({ ecdhCurve: ICC_PQ_GROUP }); return true; } catch { return false; } })();

describe.skipIf(!haveOpenssl || !opensslHasPq)("the hybrid wrapper on a loopback ICC stand-in", () => {
  it("a host that offers only classical groups gets NOTHING: the handshake fails before one byte of the request", async () => {
    await standIn("X25519:P-256", async (url, ca, seen) => {
      const f = pqTlsFetch({ ca });
      await expect(f(url, post)).rejects.toBeInstanceOf(IccPqTlsRefused);
      await expect(f(url, post)).rejects.toThrow(/X25519MLKEM768 alone .*nothing was sent/);
      expect(seen()).toBe("");
    });
  });

  it("a host that negotiates X25519MLKEM768 gets the JWE, and its answer comes back", async () => {
    await standIn(`${ICC_PQ_GROUP}:X25519`, async (url, ca, seen) => {
      const res = await pqTlsFetch({ ca })(url, post);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true });
      expect(seen()).toContain('{"encryptedRequest":"a.b.c.d.e"}');
    });
  });

  it("certificate verification is unchanged: an untrusted certificate is refused, and nothing is sent", async () => {
    await standIn(ICC_PQ_GROUP, async (url, _ca, seen) => {
      await expect(pqTlsFetch()(url, post)).rejects.toBeInstanceOf(IccPqTlsRefused);
      expect(seen()).toBe("");
    });
  });
});

describe("what it offers, and the switch", () => {
  it("offers X25519MLKEM768 alone, TLS 1.3 only, verified, one connection per call", async () => {
    const seen: Record<string, unknown>[] = [];
    const fake = ((o: Record<string, unknown>) => { seen.push(o); return new (class extends EventEmitter { end() { queueMicrotask(() => this.emit("error", Object.assign(new Error("no shared group"), { code: "ERR_SSL_NO_SHARED_GROUP" }))); } destroy() { /* nothing to close */ } })(); }) as never;
    await expect(pqTlsFetch({ request: fake })("https://apitest.cybersource.com/icc/v1/instructions", post)).rejects.toThrow(/ERR_SSL_NO_SHARED_GROUP.*nothing was sent/);
    expect(seen[0]).toMatchObject({ hostname: "apitest.cybersource.com", ecdhCurve: "X25519MLKEM768", minVersion: "TLSv1.3", maxVersion: "TLSv1.3", rejectUnauthorized: true, agent: false });
  });

  it("the hybrid wrapper is the default; off, the classical path is the migration; both off, no ICC client is made", () => {
    expect(iccMleSuite()).toBe(ICC_MLE_HYBRID);
    setCryptoOverride({ disable: `icc-mle:${ICC_MLE_HYBRID}` });
    expect(iccMleSuite()).toBe(ICC_MLE_CLASSICAL);
    setCryptoOverride({ disable: `icc-mle:${ICC_MLE_HYBRID},icc-mle:${ICC_MLE_CLASSICAL}` });
    expect(iccMleSuite()).toBeNull();
    const cfg = { merchantId: "purser_test", signer: { scheme: "jwt-shared-secret" as const, keyId: "k", secret: Buffer.alloc(32, 1) }, mle: null, budget: 1, callLog: join(dir, "calls.log") };
    expect(() => new IccClient(cfg)).toThrow(IccNotAllowed);
    expect(() => new IccClient(cfg)).toThrow(/no icc-mle suite is in force/);
    setCryptoOverride(null);
    expect(new IccClient(cfg).mleSuite).toBe(ICC_MLE_HYBRID);
  });

  it("the client turns a refused hybrid handshake into 'nothing was sent', never an unknown outcome", async () => {
    const cfg = { merchantId: "purser_test", signer: { scheme: "http-signature" as const, keyId: "k", secret: Buffer.alloc(32, 1) }, mle: null, budget: 5, callLog: join(dir, "calls2.log"),
      fetchImpl: (async () => { throw new IccPqTlsRefused("ERR_SSL_NO_SHARED_GROUP"); }) as typeof fetch };
    const c = new IccClient(cfg);
    const err = await c.request("POST", "/icc/v1/instructions", { a: 1 }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(IccNotAllowed);
    expect(String(err)).toMatch(/nothing was sent/);
  });
});
