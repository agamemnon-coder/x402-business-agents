// Post-quantum hybrid key exchange on the runner's outbound TLS (src/lib/pqTls.ts): X25519MLKEM768 offered first,
// classical after it; on a Node whose OpenSSL has no ML-KEM, the classical default is kept without failing; nothing
// about certificate verification changes. No network: a loopback TLS server stands in for a partner.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import tls from "node:tls";
import { afterEach, describe, expect, it } from "vitest";
import { PQ_GROUP, PQ_GROUPS, applyPqTls, describePqTls, ensurePqTls, type TlsGroups } from "../src/lib/pqTls.js";

/** A stand-in for node:tls: an OpenSSL that knows the groups in `known`, and nothing else. */
function fakeTls(known: string[], start = "auto"): TlsGroups & { contexts: string[] } {
  const contexts: string[] = [];
  return {
    DEFAULT_ECDH_CURVE: start,
    contexts,
    createSecureContext({ ecdhCurve }) {
      contexts.push(ecdhCurve);
      // What Node throws for a group its OpenSSL does not know (measured on Node 22.23.5: ERR_CRYPTO_OPERATION_FAILED).
      if (ecdhCurve.split(":").some((g) => !known.includes(g))) throw Object.assign(new Error("Failed to set ECDH curve"), { code: "ERR_CRYPTO_OPERATION_FAILED" });
      return {};
    },
  };
}

describe("outbound TLS offers X25519MLKEM768 first", () => {
  it("sets the hybrid group first, then classical ones, when OpenSSL has ML-KEM", () => {
    expect(PQ_GROUP).toBe("X25519MLKEM768");
    expect(PQ_GROUPS.split(":")).toEqual(["X25519MLKEM768", "X25519", "P-256", "P-384"]);
    const t = fakeTls(["X25519MLKEM768", "X25519", "P-256", "P-384"]);
    expect(applyPqTls(t)).toEqual({ mode: "pq-hybrid", groups: PQ_GROUPS });
    expect(t.DEFAULT_ECDH_CURVE).toBe(PQ_GROUPS);
    // Idempotent.
    expect(applyPqTls(t)).toEqual({ mode: "pq-hybrid", groups: PQ_GROUPS });
  });

  it("falls back to the classical default, without failing, on an OpenSSL without ML-KEM", () => {
    const t = fakeTls(["X25519", "P-256", "P-384"]);
    const s = applyPqTls(t);
    expect(s).toEqual({ mode: "classical", groups: "auto", why: "Failed to set ECDH curve" });
    expect(t.DEFAULT_ECDH_CURVE).toBe("auto"); // unchanged: Node's own (classical) default
    expect(describePqTls(s, { node: "22.12.0", openssl: "3.0.15" })).toMatch(/classical key exchange only.*X25519MLKEM768.*OpenSSL 3\.0\.15/);
  });

  it("keeps a group list someone set before, and does nothing outside Node", () => {
    const t = fakeTls(["X25519MLKEM768", "X25519", "P-256", "P-384"], "P-384");
    expect(applyPqTls(t)).toEqual({ mode: "operator", groups: "P-384" });
    expect(t.DEFAULT_ECDH_CURVE).toBe("P-384");
    expect(t.contexts).toEqual([]);
    expect(applyPqTls(null)).toEqual({ mode: "not-node", groups: null });
  });

  it("says once, at first use, which set is in use", () => {
    const lines: string[] = [];
    const before = tls.DEFAULT_ECDH_CURVE;
    try {
      const a = ensurePqTls((l) => lines.push(l));
      const b = ensurePqTls((l) => lines.push(l));
      expect(b).toBe(a);
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatch(/^outbound TLS: /);
      // This repository's Node (.nvmrc 22.23.5) carries OpenSSL 3.5: the hybrid is on.
      const [major, minor] = process.versions.openssl.split(".").map(Number) as [number, number];
      if (major > 3 || (major === 3 && minor >= 5)) {
        expect(a.mode).toBe("pq-hybrid");
        expect(tls.DEFAULT_ECDH_CURVE).toBe(PQ_GROUPS);
        expect(lines[0]).toContain(`post-quantum hybrid ${PQ_GROUP} offered first`);
      }
    } finally {
      tls.DEFAULT_ECDH_CURVE = before;
    }
  });
});

// A real handshake on loopback: a server that accepts X25519MLKEM768 alone (the strictest partner) with a self-signed
// certificate made here by OpenSSL's command line (skipped where it is not installed); the client trusts that
// certificate only, so verification stays on.
const haveOpenssl = (() => { try { execFileSync("openssl", ["version"], { stdio: "ignore" }); return true; } catch { return false; } })();
const pqNode = (() => { try { tls.createSecureContext({ ecdhCurve: PQ_GROUP }); return true; } catch { return false; } })();

describe.skipIf(!haveOpenssl || !pqNode)("a handshake with a server that accepts X25519MLKEM768 alone", () => {
  const before = tls.DEFAULT_ECDH_CURVE;
  afterEach(() => { tls.DEFAULT_ECDH_CURVE = before; });

  function withServer<T>(run: (port: number, cert: string) => Promise<T>): Promise<T> {
    const dir = mkdtempSync(join(tmpdir(), "pq-tls-"));
    execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256", "-nodes", "-days", "1", "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost", "-keyout", join(dir, "key.pem"), "-out", join(dir, "cert.pem")], { stdio: "ignore" });
    const key = readFileSync(join(dir, "key.pem"), "utf8");
    const cert = readFileSync(join(dir, "cert.pem"), "utf8");
    rmSync(dir, { recursive: true, force: true });
    const server = tls.createServer({ key, cert, ecdhCurve: PQ_GROUP, minVersion: "TLSv1.3" }, (s) => s.end("ok"));
    return new Promise<T>((resolve, reject) => {
      server.listen(0, "127.0.0.1", () => {
        const port = (server.address() as { port: number }).port;
        run(port, cert).then(resolve, reject).finally(() => server.close());
      });
    });
  }

  /** Connect with the process's default group list (no ecdhCurve of its own, as fetch and the SDKs do). */
  const hello = (port: number, ca: string, ecdhCurve?: string) => new Promise<string>((resolve, reject) => {
    const s = tls.connect({ host: "127.0.0.1", port, servername: "localhost", ca: [ca], ...(ecdhCurve ? { ecdhCurve } : {}) }, () => {
      expect(s.authorized).toBe(true);
      let body = "";
      s.on("data", (d: Buffer) => { body += d.toString(); });
      s.on("end", () => resolve(body));
    });
    s.once("error", reject);
  });

  it("completes with the list ensurePqTls sets; a classical-only client is refused", async () => {
    await withServer(async (port, cert) => {
      expect(applyPqTls(tls).mode).toBe("pq-hybrid");
      expect(await hello(port, cert)).toBe("ok");
      // The refusal: the same server, a client that offers only classical groups.
      await expect(hello(port, cert, "X25519:P-256")).rejects.toThrow(/handshake failure|alert/i);
    });
  });

  it("still verifies the certificate: an untrusted one is refused", async () => {
    await withServer(async (port) => {
      applyPqTls(tls);
      const other = tls.rootCertificates[0]!;
      await expect(hello(port, other)).rejects.toThrow(/self[- ]signed|unable to verify|certificate/i);
    });
  });
});
