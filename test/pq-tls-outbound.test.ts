// Post-quantum hybrid key exchange on the runner's outbound TLS (src/lib/pqTls.ts): X25519MLKEM768 offered first with
// key shares for it and for X25519 (OpenSSL 3.5's own default list, X25519MLKEM768 required); on a Node whose OpenSSL
// cannot take it, the classical default is kept without failing; nothing about certificate verification changes.
// The list is process-wide (tls.DEFAULT_ECDH_CURVE), so servers in the process must see no change: shown below.
// No network: loopback servers stand in for partners.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer as netServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import tls from "node:tls";
import { afterEach, describe, expect, it } from "vitest";
import { PQ_GROUP, PQ_GROUPS, applyPqTls, describePqTls, ensurePqTls, type TlsGroups } from "../src/lib/pqTls.js";

/** A group list's entries, its markers aside: "?*X25519" is { name: "X25519", share: true, optional: true }. */
const entries = (list: string) => list.split(/[:/]/).map((g) => g.trim()).filter(Boolean).map((g) => ({ name: g.replace(/^[?*]+/, ""), share: /^\??\*/.test(g), optional: /^\*?\?/.test(g) }));

/** A stand-in for node:tls: an OpenSSL that knows the groups in `known`, and nothing else. */
function fakeTls(known: string[], start = "auto"): TlsGroups & { contexts: string[] } {
  const contexts: string[] = [];
  return {
    DEFAULT_ECDH_CURVE: start,
    contexts,
    createSecureContext({ ecdhCurve }) {
      contexts.push(ecdhCurve);
      // What Node throws for a group its OpenSSL does not know (measured on Node 22.23.5: ERR_CRYPTO_OPERATION_FAILED).
      if (entries(ecdhCurve).some((g) => !g.optional && !known.includes(g.name))) throw Object.assign(new Error("Failed to set ECDH curve"), { code: "ERR_CRYPTO_OPERATION_FAILED" });
      return {};
    },
  };
}

const ALL = ["X25519MLKEM768", "X25519", "secp256r1", "X448", "secp384r1", "secp521r1", "ffdhe2048", "ffdhe3072"];

describe("outbound TLS offers X25519MLKEM768 first", () => {
  it("is OpenSSL 3.5's default list, with X25519MLKEM768 required: key shares for it and X25519", () => {
    expect(PQ_GROUP).toBe("X25519MLKEM768");
    // OpenSSL 3.5's TLS_DEFAULT_GROUP_LIST (ssl/t1_lib.c), but "*X25519MLKEM768" where it has "?*X25519MLKEM768".
    expect(PQ_GROUPS).toBe("?*X25519MLKEM768 / ?*X25519:?secp256r1 / ?X448:?secp384r1:?secp521r1 / ?ffdhe2048:?ffdhe3072".replace(/ /g, "").replace("?*X25519MLKEM768", "*X25519MLKEM768"));
    expect(entries(PQ_GROUPS).map((g) => g.name)).toEqual(ALL);
    expect(entries(PQ_GROUPS).filter((g) => g.share).map((g) => g.name)).toEqual(["X25519MLKEM768", "X25519"]);
    expect(entries(PQ_GROUPS).filter((g) => !g.optional).map((g) => g.name)).toEqual(["X25519MLKEM768"]);
    const t = fakeTls(ALL);
    expect(applyPqTls(t)).toEqual({ mode: "pq-hybrid", groups: PQ_GROUPS });
    expect(t.DEFAULT_ECDH_CURVE).toBe(PQ_GROUPS);
    // Idempotent.
    expect(applyPqTls(t)).toEqual({ mode: "pq-hybrid", groups: PQ_GROUPS });
  });

  it("falls back to the classical default, without failing, on an OpenSSL without ML-KEM", () => {
    const t = fakeTls(ALL.filter((g) => g !== PQ_GROUP));
    const s = applyPqTls(t);
    expect(s).toEqual({ mode: "classical", groups: "auto", why: "Failed to set ECDH curve" });
    expect(t.DEFAULT_ECDH_CURVE).toBe("auto"); // unchanged: Node's own (classical) default
    expect(describePqTls(s, { node: "22.12.0", openssl: "3.0.15" })).toMatch(/classical key exchange only.*X25519MLKEM768.*OpenSSL 3\.0\.15/);
  });

  it("keeps a group list someone set before, and does nothing outside Node", () => {
    const t = fakeTls(ALL, "P-384");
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
        expect(lines[0]).toContain(`post-quantum hybrid ${PQ_GROUP} offered first, key shares for it and X25519`);
      }
    } finally {
      tls.DEFAULT_ECDH_CURVE = before;
    }
  });
});

const pqNode = (() => { try { tls.createSecureContext({ ecdhCurve: PQ_GROUPS }); return true; } catch { return false; } })();
const before = tls.DEFAULT_ECDH_CURVE;

// The ClientHello as sent: read off a plain TCP socket on loopback (no TLS server), parsed for the supported groups
// (extension 10) and the key shares (extension 51), by IANA code point.
const NAME: Record<number, string> = { 0x11ec: "X25519MLKEM768", 0x1d: "X25519", 0x17: "secp256r1", 0x1e: "X448", 0x18: "secp384r1", 0x19: "secp521r1", 0x100: "ffdhe2048", 0x101: "ffdhe3072" };
function parseHello(b: Buffer): { groups: string[]; shares: string[] } {
  let p = 5 + 4 + 2 + 32; // record header, handshake header, version, random
  p += 1 + b[p]!; // session id
  p += 2 + b.readUInt16BE(p); // cipher suites
  p += 1 + b[p]!; // compression methods
  const end = p + 2 + b.readUInt16BE(p);
  p += 2;
  const out = { groups: [] as string[], shares: [] as string[] };
  const name = (c: number) => NAME[c] ?? `0x${c.toString(16)}`;
  while (p < end) {
    const type = b.readUInt16BE(p), len = b.readUInt16BE(p + 2), d = b.subarray(p + 4, p + 4 + len);
    p += 4 + len;
    if (type === 10) for (let i = 2; i < 2 + d.readUInt16BE(0); i += 2) out.groups.push(name(d.readUInt16BE(i)));
    if (type === 51) for (let q = 2; q < d.length; q += 4 + d.readUInt16BE(q + 2)) out.shares.push(name(d.readUInt16BE(q)));
  }
  return out;
}
/** The ClientHello a client with the process's default list (as fetch and the SDKs use it) sends. */
const clientHello = () => new Promise<{ groups: string[]; shares: string[] }>((resolve, reject) => {
  const srv = netServer((s) => {
    let buf = Buffer.alloc(0);
    s.on("data", (d: Buffer) => {
      buf = Buffer.concat([buf, d]);
      if (buf.length >= 5 && buf.length >= 5 + buf.readUInt16BE(3)) { s.destroy(); srv.close(); resolve(parseHello(buf)); }
    });
  });
  srv.listen(0, "127.0.0.1", () => {
    const c = tls.connect({ host: "127.0.0.1", port: (srv.address() as { port: number }).port, servername: "localhost" });
    c.once("error", () => {}); // the "server" hangs up after the hello
    c.once("secureConnect", () => reject(new Error("no handshake expected")));
  });
});

describe.skipIf(!pqNode)("the ClientHello the runner sends", () => {
  afterEach(() => { tls.DEFAULT_ECDH_CURVE = before; });

  it("offers X25519MLKEM768 first, with key shares for X25519MLKEM768 and X25519 (no HelloRetryRequest for a classical server)", async () => {
    applyPqTls(tls);
    const ours = await clientHello();
    expect(ours.groups[0]).toBe("X25519MLKEM768");
    expect(ours.shares).toEqual(["X25519MLKEM768", "X25519"]);
    expect(ours.groups).toEqual(ALL);
  });

  it("is what OpenSSL 3.5's default ('auto') sends, and not what a plain list sends (one key share, groups dropped)", async () => {
    tls.DEFAULT_ECDH_CURVE = "auto";
    const auto = await clientHello();
    tls.DEFAULT_ECDH_CURVE = PQ_GROUPS;
    expect(await clientHello()).toEqual(auto);
    // The list this module first used (4 Dec, review): one key share, and X448, P-521 and FFDHE gone.
    tls.DEFAULT_ECDH_CURVE = `${PQ_GROUP}:X25519:P-256:P-384`;
    expect(await clientHello()).toEqual({ groups: ["X25519MLKEM768", "X25519", "secp256r1", "secp384r1"], shares: ["X25519MLKEM768"] });
  });
});

// Real handshakes on loopback, with a self-signed certificate made here by OpenSSL's command line (skipped where it is
// not installed); a client trusts that certificate only, so verification stays on.
const haveOpenssl = (() => { try { execFileSync("openssl", ["version"], { stdio: "ignore" }); return true; } catch { return false; } })();
let certs: { key: string; cert: string } | null = null;
function selfSigned(): { key: string; cert: string } {
  if (certs) return certs;
  const dir = mkdtempSync(join(tmpdir(), "pq-tls-"));
  try {
    execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256", "-nodes", "-days", "1", "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost", "-keyout", join(dir, "key.pem"), "-out", join(dir, "cert.pem")], { stdio: "ignore" });
    certs = { key: readFileSync(join(dir, "key.pem"), "utf8"), cert: readFileSync(join(dir, "cert.pem"), "utf8") };
    return certs;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** A TLS 1.3 server on loopback with `ecdhCurve` (undefined: the process's default list, as any server in it). */
function withServer<T>(ecdhCurve: string | undefined, run: (port: number, cert: string) => Promise<T>): Promise<T> {
  const { key, cert } = selfSigned();
  const server = tls.createServer({ key, cert, minVersion: "TLSv1.3", ...(ecdhCurve ? { ecdhCurve } : {}) }, (s) => s.end("ok"));
  return new Promise<T>((resolve, reject) => {
    server.listen(0, "127.0.0.1", () => {
      run((server.address() as { port: number }).port, cert).then(resolve, reject).finally(() => server.close());
    });
  });
}

/** Connect with `ecdhCurve`, or the process's default list (no ecdhCurve of its own, as fetch and the SDKs do). */
const hello = (port: number, ca: string, ecdhCurve?: string) => new Promise<string>((resolve, reject) => {
  const s = tls.connect({ host: "127.0.0.1", port, servername: "localhost", ca: [ca], ...(ecdhCurve ? { ecdhCurve } : {}) }, () => {
    expect(s.authorized).toBe(true);
    let body = "";
    s.on("data", (d: Buffer) => { body += d.toString(); });
    s.on("end", () => resolve(body));
  });
  s.once("error", reject);
});

describe.skipIf(!haveOpenssl || !pqNode)("handshakes with the runner's list", () => {
  afterEach(() => { tls.DEFAULT_ECDH_CURVE = before; });

  it("completes with a server that accepts X25519MLKEM768 alone; a classical-only client is refused there", async () => {
    await withServer(PQ_GROUP, async (port, cert) => {
      expect(applyPqTls(tls).mode).toBe("pq-hybrid");
      expect(await hello(port, cert)).toBe("ok");
      // The refusal: the same server, a client that offers only classical groups.
      await expect(hello(port, cert, "X25519:P-256")).rejects.toThrow(/handshake failure|alert/i);
    });
  });

  it("completes with classical-only servers, without failing: X25519 (its key share), P-256, P-384, P-521, ffdhe2048", async () => {
    applyPqTls(tls);
    for (const curve of ["X25519", "P-256", "P-384", "P-521", "ffdhe2048"]) {
      await withServer(curve, async (port, cert) => { expect({ curve, said: await hello(port, cert) }).toEqual({ curve, said: "ok" }); });
    }
  });

  it("leaves servers in the process as they were: every group a client offers alone is still accepted", async () => {
    applyPqTls(tls);
    expect(tls.DEFAULT_ECDH_CURVE).toBe(PQ_GROUPS);
    // A server made after it, with no ecdhCurve of its own, takes the process's list: the same groups as "auto".
    await withServer(undefined, async (port, cert) => {
      for (const curve of [PQ_GROUP, "X25519", "P-256", "X448", "P-384", "P-521", "ffdhe2048", "ffdhe3072"]) {
        expect({ curve, said: await hello(port, cert, curve) }).toEqual({ curve, said: "ok" });
      }
    });
    // The list this module first used would have refused those three (4 Dec, review).
    tls.DEFAULT_ECDH_CURVE = `${PQ_GROUP}:X25519:P-256:P-384`;
    await withServer(undefined, async (port, cert) => {
      for (const curve of ["X448", "P-521", "ffdhe2048"]) await expect(hello(port, cert, curve)).rejects.toThrow(/handshake failure|alert/i);
    });
  });

  it("still verifies the certificate: an untrusted one is refused", async () => {
    await withServer(PQ_GROUP, async (port) => {
      applyPqTls(tls);
      await expect(hello(port, tls.rootCertificates[0]!)).rejects.toThrow(/self[- ]signed|unable to verify|certificate/i);
    });
  });
});
