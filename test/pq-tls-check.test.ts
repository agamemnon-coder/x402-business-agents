// The post-quantum TLS check (scripts/pq-tls-check.ts; nightly in .github/workflows/pq-tls.yml): what it reads from
// Cloudflare's trace and from the handshake, and the verdict it gives. Only a handshake that offered nothing but
// X25519MLKEM768, with the host's certificate verified against Node's own root store, and a trace that names the same
// group, counts as post-quantum. Through an HTTPS proxy's CONNECT tunnel that is still the host's own handshake (a byte
// pipe: the certificate proves it); a proxy that re-terminates TLS cannot show a publicly trusted certificate for the
// host, measures nothing about it, and is never read as a pass. No network here.
import { readFileSync } from "node:fs";
import { TLS_RULES } from "../src/crypto/steward/policy.js";
import { CRYPTO_DISABLE_ENV } from "../src/config/cryptoAgility.js";
import { describe, expect, it } from "vitest";
import {
  caVerdict, CLASSICAL_GROUPS, HOSTS, isP256, P256_CA_DISTRUST, PARTNERS, pemChain, PQ_GROUP, parseTrace, partnerVerdict, refusal, verdict, type ChainCert, type Handshake, type HostProbe,
} from "../scripts/pq-tls-check.js";

const TRACE = "fl=1\nh=purser-try.max-31b.workers.dev\nip=1.2.3.4\nts=1796060503.000\nvisit_scheme=https\nhttp=http/1.1\ntls=TLSv1.3\nkex=X25519MLKEM768\n";
const probe = (o: Partial<HostProbe>): HostProbe => ({ host: "purser-try.max-31b.workers.dev", direct: true, verified: true, issuer: "Let's Encrypt / YE2", handshake: "ok", protocol: "TLSv1.3", trace: parseTrace(TRACE), error: null, ...o });

/** The two hosts there were on 4 December 2026; the domain's two joined the list on 26 December and are not in those records. */
const MEASURED_4_DEC = ["kit11.max-31b.workers.dev", "purser-try.max-31b.workers.dev"];

describe("the post-quantum TLS check", () => {
  it("asks the addresses a customer uses, and may reach every host it asks (pq-tls.yml)", () => {
    expect(HOSTS).toEqual(expect.arrayContaining(["purseragent.com", "app.purseragent.com", ...MEASURED_4_DEC]));
    const wf = readFileSync(new URL("../.github/workflows/pq-tls.yml", import.meta.url), "utf8");
    for (const h of [...HOSTS, ...PARTNERS.map((p) => p.host)]) expect(wf, h).toContain(` ${h}:443\n`);
  });

  it("the domain's addresses: hybrid when the trace says so, never when they were not measured", () => {
    for (const host of ["purseragent.com", "app.purseragent.com"]) {
      expect(verdict(probe({ host, trace: parseTrace(TRACE.replace("purser-try.max-31b.workers.dev", host)) })).result).toBe("pq-hybrid");
      expect(verdict(probe({ host, handshake: "error", error: "ENOTFOUND", trace: {} })).result).toBe("unmeasured");
    }
  });

  it("reads Cloudflare's trace", () => {
    expect(PQ_GROUP).toBe("X25519MLKEM768");
    expect(parseTrace(TRACE)).toMatchObject({ kex: "X25519MLKEM768", tls: "TLSv1.3", h: "purser-try.max-31b.workers.dev" });
    expect(parseTrace("garbage")).toEqual({});
  });

  it("passes only a verified handshake offering X25519MLKEM768 alone, that the trace confirms", () => {
    expect(verdict(probe({}))).toEqual({ result: "pq-hybrid", why: expect.stringContaining("X25519MLKEM768") });
    expect(verdict(probe({ trace: parseTrace(TRACE.replace("kex=X25519MLKEM768", "kex=X25519")) })).result).toBe("classical");
    expect(verdict(probe({ handshake: "refused", error: "no shared group", trace: {} })).result).toBe("classical");
    // Through a CONNECT tunnel, end to end (the certificate verified against the public roots): the host's own handshake.
    expect(verdict(probe({ direct: false }))).toEqual({ result: "pq-hybrid", why: expect.stringContaining("CONNECT tunnel") });
  });

  it("never reads a proxy's handshake, or one it could not verify, as the host's", () => {
    expect(verdict(probe({ direct: false, verified: false, trace: parseTrace(TRACE.replace("kex=X25519MLKEM768", "kex=X25519")) })).result).toBe("unmeasured");
    expect(verdict(probe({ direct: false, verified: false })).result).toBe("unmeasured");
    expect(verdict(probe({ verified: false })).result).toBe("unmeasured");
    expect(verdict(probe({ handshake: "error", error: "ECONNRESET", trace: {} })).result).toBe("unmeasured");
  });
});

// Partners (4 Dec): no Cloudflare trace, so two handshakes per host. Completing one that offered X25519MLKEM768 alone,
// with a verified certificate, is the proof (a TLS 1.3 server picks only a group the client offered); a refusal reads
// as "no ML-KEM" only when the classical control completes end to end with a verified certificate.
describe("the partner check", () => {
  const hs = (o: Partial<Handshake>): Handshake => ({ groups: PQ_GROUP, handshake: "ok", verified: true, issuer: "DigiCert Inc / GeoTrust TLS RSA CA G1", protocol: "TLSv1.3", group: null, error: null, ...o });
  const control = (o: Partial<Handshake> = {}) => hs({ groups: CLASSICAL_GROUPS, group: "X25519", ...o });
  const refused = hs({ handshake: "refused", verified: false, issuer: null, protocol: null, error: "ERR_SSL_SSL/TLS_ALERT_HANDSHAKE_FAILURE ssl/tls alert handshake failure" });

  it("measures the hosts the runner's code calls, and nothing else", () => {
    expect(PARTNERS.map((p) => p.host)).toEqual(["api.sandbox.airwallex.com", "files.sandbox.airwallex.com", "api.anthropic.com", "x402-testnet.metalntwx.com", "testnet.metalntwx.com", "rekor.sigstore.dev", "rpc-testnet.metalntwx.com", "gateway.ai.cloudflare.com"]);
    // Every partner host the Crypto Steward watches is one this check measures, so it never reports one as unmeasured.
    for (const h of TLS_RULES.partnerHosts) expect(PARTNERS.map((p) => p.host)).toContain(h.host);
    expect(CLASSICAL_GROUPS).not.toContain("MLKEM");
  });

  it("passes a verified handshake that offered X25519MLKEM768 alone", () => {
    expect(partnerVerdict({ direct: false, pq: hs({}), control: control() })).toEqual({ result: "pq-hybrid", why: expect.stringContaining("CONNECT tunnel") });
  });

  it("reads a refusal as classical only when the classical control verifies end to end", () => {
    expect(refusal(refused.error!)).toBe(true);
    expect(refusal("ECONNRESET socket hang up")).toBe(false);
    expect(partnerVerdict({ direct: true, pq: refused, control: control() })).toEqual({ result: "classical", why: expect.stringContaining("completed with X25519") });
    expect(partnerVerdict({ direct: false, pq: refused, control: control({ verified: false, error: "SELF_SIGNED_CERT_IN_CHAIN" }) }).result).toBe("unmeasured");
    expect(partnerVerdict({ direct: false, pq: refused, control: control({ handshake: "error", verified: false, error: "timed out" }) }).result).toBe("unmeasured");
  });

  it("never passes a proxy's handshake or a failed connection", () => {
    expect(partnerVerdict({ direct: false, pq: hs({ verified: false, issuer: "Sandbox Proxy CA / proxy" }), control: control() }).result).toBe("unmeasured");
    expect(partnerVerdict({ direct: true, pq: hs({ handshake: "error", verified: false, error: "getaddrinfo ENOTFOUND" }), control: control() }).result).toBe("unmeasured");
  });
});

// The certificate chain (4 Dec): Chrome distrusts ECDSA P-256 CA keys from 15 March 2027 (Google, 3 Dec 2026). Fixture
// chains made with OpenSSL (test/fixtures/tls-chains/, throwaway keys, certificates only): a P-256 CA anywhere after the
// leaf fails our host; P-384 or RSA CAs pass; a P-256 leaf passes with a note. Offline.
describe("the certificate chain's CA keys", () => {
  const chain = (name: string) => pemChain(readFileSync(new URL(`./fixtures/tls-chains/${name}.pem`, import.meta.url), "utf8"));

  it("reads each certificate's key type and curve, leaf first", () => {
    expect(chain("p384-ca").map((c) => [c.position, c.key, c.curve])).toEqual([[0, "ec", "prime256v1"], [1, "ec", "secp384r1"], [2, "ec", "secp384r1"]]);
    expect(chain("p384-ca-rsa-root").at(-1)).toMatchObject({ key: "rsa", curve: null, bits: 2048, subject: expect.stringContaining("Test Root RSA") });
    expect(isP256({ key: "ec", curve: "prime256v1" })).toBe(true);
    expect(isP256({ key: "ec", curve: "secp384r1" })).toBe(false);
    expect(P256_CA_DISTRUST).toBe("2027-03-15");
  });

  it("fails a chain whose root or intermediate is ECDSA P-256, naming it and the date", () => {
    const all = caVerdict(chain("p256-ca"));
    expect(all).toMatchObject({ result: "p256-ca", why: expect.stringContaining("Test Intermediate P-256") });
    expect(all.why).toContain("Test Root P-256");
    expect(all.why).toContain("2027-03-15");
    // One P-256 intermediate under a P-384 root is enough, whatever the leaf.
    expect(caVerdict(chain("p256-intermediate"))).toMatchObject({ result: "p256-ca", why: expect.stringContaining("Test Intermediate P-256 under P-384"), note: null });
  });

  it("passes P-384 and RSA CAs; a P-256 leaf passes with a note, and so does a P-256 leaf alone", () => {
    expect(caVerdict(chain("p384-ca"))).toMatchObject({ result: "ok", note: expect.stringContaining("the leaf's own key is ECDSA P-256") });
    expect(caVerdict(chain("p384-ca-rsa-root"))).toMatchObject({ result: "ok", keys: expect.arrayContaining([expect.stringContaining("RSA 2048")]) });
    expect(caVerdict(chain("p256-leaf-only"))).toMatchObject({ result: "ok", why: expect.stringContaining("only the leaf"), note: expect.stringContaining("passes") });
    expect(caVerdict([])).toMatchObject({ result: "unmeasured" });
  });

  it("the recorded chain of our two hosts (4 Dec 2026) has no P-256 CA key, and the record carries no client address", () => {
    const lines = readFileSync(new URL("../docs/evidence/pq-tls-2026-12-04.jsonl", import.meta.url), "utf8").trim().split("\n")
      .map((l) => JSON.parse(l) as { host: string; chain: ChainCert[]; ca: { result: string }; trace: Record<string, string> });
    expect(lines.map((l) => l.host).sort()).toEqual(MEASURED_4_DEC);
    for (const l of lines) {
      expect(l.ca.result).toBe("ok");
      expect(caVerdict(l.chain).result).toBe("ok");
      expect(l.chain.slice(1).some(isP256)).toBe(false);
      expect(l.trace.ip).toBeUndefined();
    }
  });

  it("the TLS group it counts is the crypto-agility switch's: taken off, a negotiated X25519MLKEM768 is no pass", () => {
    process.env[CRYPTO_DISABLE_ENV] = "tls-group:X25519MLKEM768";
    try {
      expect(verdict(probe({}))).toMatchObject({ result: "classical", why: expect.stringContaining("tls-group:X25519MLKEM768 is disabled by the crypto-agility switch") });
      const hs: Handshake = { groups: PQ_GROUP, handshake: "ok", verified: true, issuer: "x", protocol: "TLSv1.3", group: null, error: null };
      expect(partnerVerdict({ direct: true, pq: hs, control: hs }).result).toBe("classical");
    } finally { delete process.env[CRYPTO_DISABLE_ENV]; }
  });
});

describe("server authentication (4 Dec): the CA's signature on each certificate, read from its DER, and the auth verdict", async () => {
  const { authVerdict, signatureOid, SIGNATURE_ALGORITHMS } = await import("../scripts/pq-tls-check.js");
  const chain = (f: string) => pemChain(readFileSync(new URL(`./fixtures/tls-chains/${f}`, import.meta.url), "utf8"));

  it("names each certificate's signature algorithm from its own bytes (the fixture chains, made with OpenSSL)", () => {
    const c = chain("p384-ca-rsa-root.pem");
    for (const x of c) expect(x.signature).toMatch(/^(ecdsa-with-SHA(256|384)|sha256WithRSAEncryption)$/);
    expect(c.every((x) => x.signature && !x.signature.startsWith("oid:"))).toBe(true);
  });

  it("calls today's chains classical: an ECDSA leaf key, a leaf signed with ECDSA", () => {
    const a = authVerdict(chain("p384-ca.pem"));
    expect(a.result).toBe("classical");
    expect(a.why).toMatch(/classical server authentication: the leaf key is EC P-\d+ .* signed the leaf with ecdsa-with-SHA\d+/);
    expect(authVerdict([]).result).toBe("unmeasured");
  });

  it("would call an ML-DSA leaf signed with ML-DSA post-quantum, and an MTC over a classical key still classical", () => {
    const leaf = (key: string, signature: string): ChainCert => ({ position: 0, subject: "CN=x", issuer: "CN=y", key, curve: null, bits: null, signature });
    expect(authVerdict([leaf("ml-dsa-65", "ML-DSA-65")]).result).toBe("post-quantum");
    expect(authVerdict([leaf("ml-dsa-65", "ecdsa-with-SHA384")]).result).toBe("classical");
    expect(authVerdict([leaf("ec", SIGNATURE_ALGORITHMS["1.3.6.1.5.5.7.6.67"]!.name)]).result).toBe("classical");
    expect(authVerdict([leaf("ml-dsa-44", SIGNATURE_ALGORITHMS["1.3.6.1.5.5.7.6.67"]!.name)]).result).toBe("mtc");
  });

  it("reads the signatureAlgorithm OID of a DER certificate, long lengths included, and refuses what is not one", () => {
    // SEQUENCE { SEQUENCE (300 bytes of TBS), SEQUENCE { OID 2.16.840.1.101.3.4.3.18 }, BIT STRING }
    const tbs = [0x30, 0x82, 0x01, 0x2c, ...new Array(300).fill(0)];
    const alg = [0x30, 0x0b, 0x06, 0x09, 0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x03, 0x12];
    const body = [...tbs, ...alg, 0x03, 0x01, 0x00];
    const der = new Uint8Array([0x30, 0x82, body.length >> 8, body.length & 0xff, ...body]);
    expect(signatureOid(der)).toBe("2.16.840.1.101.3.4.3.18");
    expect(SIGNATURE_ALGORITHMS[signatureOid(der)]).toEqual({ name: "ML-DSA-65", pq: true });
    expect(() => signatureOid(new Uint8Array([0x02, 0x01, 0x00]))).toThrow(/not a certificate/);
    expect(() => signatureOid(der.subarray(0, 50))).toThrow(/past its end/);
  });

  it("the recorded measurement (4 Dec 2026, docs/evidence/pq-tls-2026-12-04-auth.jsonl): hybrid key exchange, classical authentication, on both hosts", () => {
    const lines = readFileSync(new URL("../docs/evidence/pq-tls-2026-12-04-auth.jsonl", import.meta.url), "utf8").trim().split("\n")
      .map((l) => JSON.parse(l) as { host: string; result: string; chain: ChainCert[]; auth: { result: string; leafSignature: string }; trace: Record<string, string> });
    expect(lines.map((l) => l.host).sort()).toEqual(MEASURED_4_DEC);
    for (const l of lines) {
      expect(l.result).toBe("pq-hybrid");
      expect(l.auth.result).toBe("classical");
      expect(authVerdict(l.chain)).toMatchObject({ result: "classical", leafSignature: l.auth.leafSignature });
      expect(l.chain.every((c) => typeof c.signature === "string")).toBe(true);
      expect(l.trace.ip).toBeUndefined();
    }
    const partners = JSON.parse(readFileSync(new URL("../docs/evidence/pq-tls-partners-2026-12-04-auth.json", import.meta.url), "utf8")) as { results: { host: string; auth: { result: string } }[] };
    // Every partner host there was on 4 Dec; a host added later (its `since`) is not in that measurement and is not claimed.
    const measuredThen = PARTNERS.filter((p) => !("since" in p) || p.since <= "2026-12-04");
    expect(PARTNERS.filter((p) => "since" in p).map((p) => p.host)).toEqual(["gateway.ai.cloudflare.com"]);
    expect(partners.results.map((r) => r.host).sort()).toEqual(measuredThen.map((p) => p.host).sort());
    expect(partners.results.every((r) => r.auth.result === "classical")).toBe(true);
  });
});
