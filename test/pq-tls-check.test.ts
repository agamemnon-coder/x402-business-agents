// The post-quantum TLS check (scripts/pq-tls-check.ts; nightly in .github/workflows/pq-tls.yml): what it reads from
// Cloudflare's trace and from the handshake, and the verdict it gives. Only a handshake that offered nothing but
// X25519MLKEM768, with the host's certificate verified against Node's own root store, and a trace that names the same
// group, counts as post-quantum. Through an HTTPS proxy's CONNECT tunnel that is still the host's own handshake (a byte
// pipe: the certificate proves it); a proxy that re-terminates TLS cannot show a publicly trusted certificate for the
// host, measures nothing about it, and is never read as a pass. No network here.
import { describe, expect, it } from "vitest";
import { PQ_GROUP, parseTrace, verdict, type HostProbe } from "../scripts/pq-tls-check.js";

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
