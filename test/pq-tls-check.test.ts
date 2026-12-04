// The post-quantum TLS check (scripts/pq-tls-check.ts; nightly in .github/workflows/pq-tls.yml): what it reads from
// Cloudflare's trace and from the handshake, and the verdict it gives. Only a handshake that offered nothing but
// X25519MLKEM768, with the host's certificate verified against Node's own root store, and a trace that names the same
// group, counts as post-quantum. Through an HTTPS proxy's CONNECT tunnel that is still the host's own handshake (a byte
// pipe: the certificate proves it); a proxy that re-terminates TLS cannot show a publicly trusted certificate for the
// host, measures nothing about it, and is never read as a pass. No network here.
import { TLS_RULES } from "../src/crypto/steward/policy.js";
import { describe, expect, it } from "vitest";
import { CLASSICAL_GROUPS, PARTNERS, PQ_GROUP, parseTrace, partnerVerdict, refusal, verdict, type Handshake, type HostProbe } from "../scripts/pq-tls-check.js";

const TRACE = "fl=1\nh=purser-try.max-31b.workers.dev\nip=1.2.3.4\nts=1796060503.000\nvisit_scheme=https\nhttp=http/1.1\ntls=TLSv1.3\nkex=X25519MLKEM768\n";
const probe = (o: Partial<HostProbe>): HostProbe => ({ host: "purser-try.max-31b.workers.dev", direct: true, verified: true, issuer: "Let's Encrypt / YE2", handshake: "ok", protocol: "TLSv1.3", trace: parseTrace(TRACE), error: null, ...o });

describe("the post-quantum TLS check", () => {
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
    expect(PARTNERS.map((p) => p.host)).toEqual(["api.sandbox.airwallex.com", "files.sandbox.airwallex.com", "api.anthropic.com", "x402-testnet.metalntwx.com", "testnet.metalntwx.com", "rekor.sigstore.dev", "rpc-testnet.metalntwx.com"]);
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
