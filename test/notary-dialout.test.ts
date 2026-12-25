// The notary link (notary/src/dialout.ts, dialoutClient.ts, dialoutHub.ts): N2 dials out to the hub in N1's process and answers
// over that one connection, so nothing on the ThinkPad listens. Real TLS 1.3 on 127.0.0.1, no other network. Covers
// the refusals: a wrong peer key (both directions), a classical-only TLS peer, a replayed handshake and a replayed
// request id, frames before the handshake; and that a reconnect after a drop works and that N2 binds no socket.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connect, createServer, type TLSSocket } from "node:tls";
import { afterEach, describe, expect, it } from "vitest";
import { handler, notaryServer, type Answer } from "../notary/src/http.js";
import { loadOrCreateKeys, type NotaryKeys } from "../notary/src/keys.js";
import { EXPORTER_LABEL, frame, FrameReader, Handshake, keySha256, LinkRefusal, RequestIds, resSchema, TLS_OPTIONS, transcript, signTranscript, transcriptVerifies } from "../notary/src/dialout.js";
import { startLinkClient, type LinkStatus } from "../notary/src/dialoutClient.js";
import { parsePeers, startLinkHub, type LinkHub } from "../notary/src/dialoutHub.js";
import { parseLinkConf } from "../notary/src/n2.js";
import { NotaryStore } from "../notary/src/store.js";
import { certDer, certSha256, ephemeralCert, linkCert, LINK_CERT_FILE, LINK_KEY_FILE } from "../notary/src/selfCert.js";

const ROOT = process.cwd();
const dirs: string[] = [];
const closers: (() => Promise<void> | void)[] = [];
const tmp = () => { const d = mkdtempSync(join(tmpdir(), "purser-link-")); dirs.push(d); return d; };
afterEach(async () => {
  for (const c of closers.splice(0).reverse()) await c();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const quiet = () => undefined;
const keys = (): NotaryKeys => loadOrCreateKeys(tmp()).keys;
const sha = (k: NotaryKeys) => keySha256({ ed25519: k.ed25519Public, ml_dsa_65: k.mlDsaPublic });
const until = async (cond: () => boolean, ms = 10_000) => {
  const end = Date.now() + ms;
  while (!cond()) { if (Date.now() > end) throw new Error("timed out"); await new Promise((r) => setTimeout(r, 20)); }
};

/** TLS options that trust only this certificate, and check the one presented is exactly it (as N2's client does). */
const pinnedTo = (pem: string) => ({ rejectUnauthorized: true, ca: [pem], checkServerIdentity: (_h: string, c: { raw?: Buffer }) => (c.raw && certSha256(c.raw) === certSha256(certDer(pem)) ? undefined : new Error("not the pinned certificate")) });

/** N2: its own key pair and store, the real handler, dialing the hub. */
function n2(k: NotaryKeys, hubPort: number, hubKey: string, hubCert: string, o: { minMs?: number } = {}) {
  const dir = tmp();
  const handle = handler({ keys: k, store: new NotaryStore(dir), now: () => new Date(), enrolDelayMs: 0 }, { log: quiet });
  const seen: LinkStatus[] = [];
  const served: string[] = [];
  const c = startLinkClient({
    keys: k, hub: { host: "127.0.0.1", port: hubPort, keySha256: hubKey, cert: hubCert }, log: quiet,
    handle: (m, p, b, cl) => { served.push(`${m} ${p}`); return handle(m, p, b, cl); },
    backoff: { minMs: o.minMs ?? 50, maxMs: 200 }, onStatus: (s) => seen.push(s),
  });
  closers.push(() => c.stop());
  return { c, seen, served };
}

async function hub(k: NotaryKeys, peers: Record<string, string>): Promise<LinkHub> {
  const h = await startLinkHub({ keys: k, listen: { host: "127.0.0.1", port: 0 }, peers, log: quiet, tls: linkCert(tmp()) });
  closers.push(() => h.close());
  return h;
}

describe("notary link: the happy path", () => {
  it("N2 dials, both ends authenticate, and N1's HTTP server relays /peer/n2/... to N2's own handler", async () => {
    const [kHub, kN2] = [keys(), keys()];
    const h = await hub(kHub, { n2: sha(kN2) });
    const { c } = n2(kN2, h.port(), sha(kHub), h.cert());
    await until(() => h.connected("n2") && c.status().state === "authenticated");

    // Through N1's HTTP face, as Purser's runner and the go-live status check call it.
    const server = notaryServer({ keys: kHub, store: new NotaryStore(tmp()), now: () => new Date(), enrolDelayMs: 0 }, { log: quiet, trustProxy: false, relay: h.relay });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    closers.push(() => new Promise<void>((r) => server.close(() => r())));
    const port = (server.address() as { port: number }).port;
    const call = (method: string, path: string, body?: string) => new Promise<Answer>((resolve, reject) => {
      const req = request({ host: "127.0.0.1", port, method, path, headers: body ? { "content-type": "application/json" } : {} }, (res) => {
        let t = "";
        res.on("data", (d: Buffer) => (t += d.toString()));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, body: JSON.parse(t) as Record<string, unknown> }));
      });
      req.on("error", reject);
      req.end(body);
    });
    const health = await call("GET", "/peer/n2/healthz");
    expect(health).toEqual({ status: 200, body: { ok: true, key_id: kN2.keyId, scheme: "ed25519+ml-dsa-65", role: "owner" } }); // healthz names the role since partner-notaries
    expect((await call("GET", "/healthz")).body.key_id).toBe(kHub.keyId); // N1's own route is unchanged
    const keysAnswer = await call("GET", "/peer/n2/v1/keys");
    expect(keysAnswer.body.ml_dsa_65).toBe(kN2.mlDsaPublic);
    // A POST reaches N2's decision code, which refuses this one itself (no enrolment): the answer is N2's.
    const refused = await call("POST", "/peer/n2/v1/notarize", JSON.stringify({ company: "x" }));
    expect(refused.status).toBeGreaterThanOrEqual(400);
    expect(refused.body.ok).toBe(false);
    // Unknown peer, unknown route: nothing relayed.
    expect((await call("GET", "/peer/n9/healthz")).status).toBe(404);
    expect((await call("GET", "/peer/n2/v1/secret")).status).toBe(404);
  }, 30_000);
});

describe("notary link: messages too large for a frame", () => {
  it("a request that does not fit a frame is answered 413 and holds no place: 40 of them leave the link free", async () => {
    const [kHub, kN2] = [keys(), keys()];
    const h = await hub(kHub, { n2: sha(kN2) });
    n2(kN2, h.port(), sha(kHub), h.cert());
    await until(() => h.connected("n2"));
    const big = "\u0001".repeat(200_000); // six bytes each once escaped
    for (let i = 0; i < 40; i++) expect((await h.relay("n2", "POST", "/v1/notarize", big, "t")).status).toBe(413);
    expect((await h.relay("n2", "GET", "/healthz", null, "t")).status).toBe(200);
  }, 30_000);

  it.each<[string, number]>([["evidence", 400_000], ["little evidence", 10]])("%s (%i characters of two bytes and more): the notary answers and its process stays up", async (_n, size) => {
    const [kHub, kN2] = [keys(), keys()];
    const got: unknown[] = [], rejections: unknown[] = [];
    const before = process.listeners("unhandledRejection");
    process.removeAllListeners("unhandledRejection");
    const record = (e: unknown) => { rejections.push(e); };
    process.on("unhandledRejection", record);
    closers.push(() => { process.off("unhandledRejection", record); for (const l of before) process.on("unhandledRejection", l); });
    const h = await startLinkHub({
      keys: kHub, listen: { host: "127.0.0.1", port: 0 }, peers: { n2: sha(kN2) }, log: quiet, tls: linkCert(tmp()),
      attestation: { required: () => true, check: (_p, evidence) => { got.push(evidence); return evidence ? { ok: true } : { ok: false, reason: "no evidence" }; }, mayCoSign: () => ({ ok: true }) },
    });
    closers.push(() => h.close());
    const c = startLinkClient({
      keys: kN2, hub: { host: "127.0.0.1", port: h.port(), keySha256: sha(kHub), cert: h.cert() }, log: quiet,
      handle: () => ({ status: 200, body: { ok: true } }), backoff: { minMs: 2_000, maxMs: 2_000 }, attest: () => Promise.resolve({ list: "\u20ac".repeat(size) }),
    });
    closers.push(() => c.stop());
    await until(() => got.length > 0 || rejections.length > 0);
    expect(rejections).toEqual([]);
    expect(got[0]).toEqual(size > 1_000 ? null : { list: "\u20ac".repeat(size) }); // too large: no evidence, and the hub decides
  }, 30_000);

  it("an answer's status is a final one (200 to 599)", () => {
    const res = (status: number) => resSchema.safeParse({ t: "res", id: 1, status, body: {} }).success;
    expect([100, 101, 199, 600].some(res)).toBe(false);
    expect([200, 202, 403, 503].every(res)).toBe(true);
  });
});

describe("notary link: refusals", () => {
  it("N2 refuses a hub whose key is not the pinned one, and answers nothing there", async () => {
    const [kHub, kOther, kN2] = [keys(), keys(), keys()];
    const h = await hub(kOther, { n2: sha(kN2) });
    const { seen, served } = n2(kN2, h.port(), sha(kHub), h.cert());
    await until(() => seen.some((s) => /wrong_peer_key/.test(s.last_error ?? "")));
    expect(seen.some((s) => s.state === "authenticated")).toBe(false);
    expect(h.connected("n2")).toBe(false);
    expect(served).toEqual([]);
    expect((await h.relay("n2", "GET", "/healthz", null, "t")).status).toBe(503);
  }, 30_000);

  // Code review of 4 Dec (code scanning on #555): N2 no longer turns certificate validation off. It trusts only the
  // hub's pinned certificate, so a man in the middle with any other certificate is refused at TLS, before any frame.
  it("N2 refuses a hub that presents another TLS certificate than the pinned one, even with the right hub key", async () => {
    const [kHub, kN2] = [keys(), keys()];
    const h = await hub(kHub, { n2: sha(kN2) });
    const other = ephemeralCert("purser-notary-link-hub").cert;
    expect(certSha256(certDer(other))).not.toBe(certSha256(certDer(h.cert())));
    const { seen, served } = n2(kN2, h.port(), sha(kHub), other);
    await until(() => seen.filter((s) => s.state === "down").length >= 2);
    expect(seen.some((s) => s.state === "authenticated")).toBe(false);
    expect(seen.some((s) => /^tls: /.test(s.last_error ?? ""))).toBe(true);
    expect(h.connected("n2")).toBe(false);
    expect(served).toEqual([]);
    // And a client pinned to the hub's own certificate gets through TLS (the hybrid handshake then decides).
    const ok = await new Promise<string>((resolve) => {
      const t = connect({ host: "127.0.0.1", port: h.port(), ...TLS_OPTIONS, ...pinnedTo(h.cert()) });
      t.on("secureConnect", () => { t.destroy(); resolve("tls ok"); });
      t.on("error", (e) => resolve(e.message));
    });
    expect(ok).toBe("tls ok");
    const refused = await new Promise<string>((resolve) => {
      const t = connect({ host: "127.0.0.1", port: h.port(), ...TLS_OPTIONS, ...pinnedTo(other) });
      t.on("secureConnect", () => { t.destroy(); resolve("tls ok"); });
      t.on("error", (e) => resolve(e.message));
    });
    expect(refused).not.toBe("tls ok");
  }, 30_000);

  it("the hub keeps its TLS certificate across starts (what N2 pins), and never half a pair", () => {
    const d = tmp();
    const a = linkCert(d), b = linkCert(d);
    expect(b).toEqual(a);
    expect(statSync(join(d, LINK_KEY_FILE)).mode & 0o777).toBe(0o600);
    rmSync(join(d, LINK_KEY_FILE));
    expect(() => linkCert(d)).toThrow(/only one of/);
    rmSync(join(d, LINK_CERT_FILE));
    expect(certSha256(certDer(linkCert(d).cert))).not.toBe(certSha256(certDer(a.cert)));
  });

  it("the hub refuses a notary that is not one of its pinned peers", async () => {
    const [kHub, kN2, kStranger] = [keys(), keys(), keys()];
    const h = await hub(kHub, { n2: sha(kN2) });
    const { seen } = n2(kStranger, h.port(), sha(kHub), h.cert());
    await until(() => seen.filter((s) => s.state === "down").length >= 2);
    expect(h.connected("n2")).toBe(false);
    expect(seen.some((s) => s.state === "authenticated")).toBe(false);
  }, 30_000);

  it("a TLS peer that offers only classical X25519 cannot even finish the TLS handshake with the hub", async () => {
    const [kHub, kN2] = [keys(), keys()];
    const h = await hub(kHub, { n2: sha(kN2) });
    const err = await new Promise<string>((resolve) => {
      const s = connect({ host: "127.0.0.1", port: h.port(), minVersion: "TLSv1.3", ecdhCurve: "X25519", ...pinnedTo(h.cert()) });
      s.on("secureConnect", () => { s.destroy(); resolve("connected"); });
      s.on("error", (e: NodeJS.ErrnoException) => resolve(e.code ?? e.message));
    });
    expect(err).not.toBe("connected");
  }, 30_000);

  it("a handshake replayed into another session is refused (the signature binds this TLS session and these nonces)", () => {
    const [kHub, kN2] = [keys(), keys()];
    const exporter1 = Buffer.alloc(32, 1), exporter2 = Buffer.alloc(32, 2);
    const pinHub = (s: string) => (s === sha(kHub) ? "hub" : undefined);
    const pinN2 = (s: string) => (s === sha(kN2) ? "n2" : undefined);
    // Session 1, recorded by an eavesdropper.
    const hub1 = new Handshake({ role: "hub", keys: kHub, exporter: exporter1, pinned: pinN2 });
    const n21 = new Handshake({ role: "notary", keys: kN2, exporter: exporter1, pinned: pinHub });
    const n2Hello = n21.hello();
    const hubAuth1 = hub1.onHello(n2Hello);
    const n2Auth1 = n21.onHello(hub1.hello());
    expect(hub1.onAuth(n2Auth1).name).toBe("n2");
    expect(n21.onAuth(hubAuth1).name).toBe("hub");
    // Session 2: same recorded hello and auth, new exporter and a new hub nonce.
    const hub2 = new Handshake({ role: "hub", keys: kHub, exporter: exporter2, pinned: pinN2 });
    hub2.onHello(n2Hello);
    expect(() => hub2.onAuth(n2Auth1)).toThrow(LinkRefusal);
    // Same exporter (impossible in TLS, but): the hub's fresh nonce alone defeats the replay.
    const hub3 = new Handshake({ role: "hub", keys: kHub, exporter: exporter1, pinned: pinN2 });
    hub3.onHello(n2Hello);
    expect(() => hub3.onAuth(n2Auth1)).toThrow(/does not verify/);
    // An end's own signature reflected back as the other role's does not verify either.
    const n23 = new Handshake({ role: "notary", keys: kN2, exporter: exporter1, pinned: (s) => (s === sha(kN2) ? "self" : undefined) });
    expect(() => n23.onHello({ ...n2Hello })).toThrow(/wrong_role|a notary too/);
  });

  it("each half of the hybrid signature is required: Ed25519 alone or ML-DSA-65 alone does not authenticate", () => {
    const [a, b] = [keys(), keys()];
    const m = transcript("hub", Buffer.alloc(32, 3), Buffer.alloc(32, 4), Buffer.alloc(32, 5), sha(a), sha(b));
    const good = signTranscript(a, m);
    const pub = { ed25519: a.ed25519Public, ml_dsa_65: a.mlDsaPublic };
    expect(transcriptVerifies(good, m, pub)).toBe(true);
    const other = signTranscript(b, m);
    expect(transcriptVerifies({ ...good, ml_dsa_65: other.ml_dsa_65 }, m, pub)).toBe(false);
    expect(transcriptVerifies({ ...good, ed25519: other.ed25519 }, m, pub)).toBe(false);
  });

  it("a replayed or older request id is refused", () => {
    const ids = new RequestIds();
    ids.accept(1);
    ids.accept(2);
    expect(() => ids.accept(2)).toThrow(/replay|not after/);
    expect(() => ids.accept(1)).toThrow(LinkRefusal);
    ids.accept(7);
  });

  /** A hub under the test's control: authenticates with the real handshake (or not), then sends what it is told. */
  async function rawHub(kHub: NotaryKeys, kN2: NotaryKeys, script: (s: TLSSocket, frames: unknown[], authenticate: () => Promise<void>) => Promise<void>) {
    const { key, cert } = ephemeralCert();
    const got: unknown[] = [];
    let done!: () => void;
    const finished = new Promise<void>((r) => (done = r));
    const server = createServer({ key, cert, ...TLS_OPTIONS }, (s) => {
      const reader = new FrameReader();
      const hs = new Handshake({ role: "hub", keys: kHub, exporter: s.exportKeyingMaterial(32, EXPORTER_LABEL, Buffer.alloc(0)), pinned: (x) => (x === sha(kN2) ? "n2" : undefined) });
      let waiters: (() => void)[] = [];
      s.on("data", (c: Buffer) => { for (const f of reader.push(c)) { got.push(f); for (const w of waiters) w(); waiters = []; } });
      const next = () => new Promise<void>((r) => waiters.push(r));
      const authenticate = async () => {
        s.write(frame(hs.hello()));
        while (got.length < 1) await next();
        s.write(frame(hs.onHello(got[0])));
        while (got.length < 2) await next();
        hs.onAuth(got[1]);
      };
      s.on("close", () => done());
      void script(s, got, authenticate);
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    closers.push(() => new Promise<void>((r) => server.close(() => r())));
    return { port: (server.address() as { port: number }).port, got, finished, cert };
  }

  it("N2 answers nothing that came before the handshake: a request sent instead of a hello ends the connection", async () => {
    const [kHub, kN2] = [keys(), keys()];
    const raw = await rawHub(kHub, kN2, async (s) => { s.write(frame({ t: "req", id: 1, method: "GET", path: "/healthz", body: null, client: "x" })); });
    const { served, seen } = n2(kN2, raw.port, sha(kHub), raw.cert, { minMs: 60_000 });
    await raw.finished;
    expect(served).toEqual([]);
    expect(raw.got.some((f) => (f as { t?: string }).t === "res")).toBe(false);
    await until(() => seen.some((s) => /bad_frame/.test(s.last_error ?? "")));
  }, 30_000);

  it("after the handshake, a request id sent twice gets one answer, then the link is closed", async () => {
    const [kHub, kN2] = [keys(), keys()];
    const raw = await rawHub(kHub, kN2, async (s, _got, authenticate) => {
      await authenticate();
      const req = frame({ t: "req", id: 1, method: "GET", path: "/healthz", body: null, client: "x" });
      s.write(req);
      s.write(req);
    });
    const { served, seen } = n2(kN2, raw.port, sha(kHub), raw.cert, { minMs: 60_000 });
    await raw.finished;
    expect(served).toEqual(["GET /healthz"]);
    expect(raw.got.filter((f) => (f as { t?: string }).t === "res")).toHaveLength(1);
    await until(() => seen.some((s) => /replay/.test(s.last_error ?? "")));
  }, 30_000);

  it("a frame that is not one of the protocol's shapes ends the link without an answer", async () => {
    const [kHub, kN2] = [keys(), keys()];
    const raw = await rawHub(kHub, kN2, async (s, _got, authenticate) => {
      await authenticate();
      s.write(frame({ t: "req", id: 1, method: "GET", path: "/../../etc/shadow", body: null, client: "x" }));
    });
    const { served } = n2(kN2, raw.port, sha(kHub), raw.cert, { minMs: 60_000 });
    await raw.finished;
    expect(served).toEqual([]);
  }, 30_000);
});

describe("notary link: a drop and a reconnect", () => {
  it("after the hub drops the connection, N2 dials again and requests are answered on the new link", async () => {
    const [kHub, kN2] = [keys(), keys()];
    // A hub whose live connection the test can cut: the same hub, its socket destroyed through a second authenticated
    // link from the same key replacing it is not what a drop is, so close and restart the hub on the same port.
    const tls = linkCert(tmp()); // the hub keeps its certificate across restarts, as N1 does (main.ts)
    const first = await startLinkHub({ keys: kHub, listen: { host: "127.0.0.1", port: 0 }, peers: { n2: sha(kN2) }, log: quiet, tls });
    const port = first.port();
    const { c, seen } = n2(kN2, port, sha(kHub), first.cert());
    await until(() => first.connected("n2"));
    expect((await first.relay("n2", "GET", "/healthz", null, "t")).body.key_id).toBe(kN2.keyId);
    await first.close();
    await until(() => c.status().state !== "authenticated");
    const second = await startLinkHub({ keys: kHub, listen: { host: "127.0.0.1", port }, peers: { n2: sha(kN2) }, log: quiet, tls });
    closers.push(() => second.close());
    await until(() => second.connected("n2"));
    expect((await second.relay("n2", "GET", "/healthz", null, "t")).body.key_id).toBe(kN2.keyId);
    expect(seen.filter((s) => s.state === "authenticated").length).toBeGreaterThanOrEqual(2);
  }, 30_000);
});

describe("N2's process and configuration", () => {
  it("reads notary-link.conf as data: an IP literal, a port, a 64-hex key hash, nothing else", () => {
    const cert = ephemeralCert().cert, b64 = certDer(cert).toString("base64");
    const good = "# N1\nHUB_ADDRESS=203.0.113.10\nHUB_PORT=7443\nHUB_KEY_SHA256=" + "ab".repeat(32) + "\nHUB_CERT=" + b64 + "\n";
    expect(parseLinkConf(good)).toEqual({ host: "203.0.113.10", port: 7443, keySha256: "ab".repeat(32), cert });
    // The hub's TLS certificate is required (pinned: the link never connects with certificate validation off).
    expect(() => parseLinkConf(good.replace(/HUB_CERT=.*\n/, ""))).toThrow(/HUB_CERT must be/);
    expect(() => parseLinkConf(good.replace(b64, b64.slice(0, 60)))).toThrow(/HUB_CERT/);
    expect(() => parseLinkConf(good.replace(b64, "A".repeat(200)))).toThrow(/not a certificate/);
    expect(parseLinkConf(good.replace("203.0.113.10", "2001:db8::1")).host).toBe("2001:db8::1");
    expect(() => parseLinkConf(good.replace("203.0.113.10", "notary1.example"))).toThrow(/IPv4 or IPv6/);
    expect(() => parseLinkConf(`${good}HUB_ADDRESS=198.51.100.1\n`)).toThrow(/twice/);
    expect(() => parseLinkConf(`${good}NODE_OPTIONS=--inspect\n`)).toThrow(/unknown/);
    expect(() => parseLinkConf(good.replace("ab".repeat(32), "ab".repeat(8)))).toThrow(/64 lowercase hex/);
    expect(() => parsePeers("n2=" + "0".repeat(63))).toThrow();
    expect(parsePeers(`n2=${"0".repeat(64)}`)).toEqual({ n2: "0".repeat(64) });
  });

  it.skipIf(!existsSync("/proc/net/tcp"))("the running N2 serves over its link and has no listening socket", async () => {
    const [kHub] = [keys()];
    const keysDir = tmp(), dataDir = tmp();
    const made = spawnSync(process.execPath, ["--import", "tsx", join(ROOT, "notary/src/n2.ts"), "keys", keysDir], { encoding: "utf8" });
    expect(made.status, made.stderr).toBe(0);
    const pub = { ...(JSON.parse(made.stdout) as { key_id: string }), key_sha256: /^key_sha256 ([0-9a-f]{64})/m.exec(made.stderr)![1]! };
    expect(Object.keys(JSON.parse(made.stdout) as object).sort()).toEqual(["ed25519", "key_id", "ml_dsa_65", "scheme"]); // as N1's cli.js keys
    expect(pub.key_sha256.slice(0, 16)).toBe(pub.key_id);
    // Made once: a second "keys" into the same folder is refused.
    expect(spawnSync(process.execPath, ["--import", "tsx", join(ROOT, "notary/src/n2.ts"), "keys", keysDir], { encoding: "utf8" }).status).toBe(1);
    const h = await hub(kHub, { n2: pub.key_sha256 });
    const conf = join(tmp(), "notary-link.conf");
    writeFileSync(conf, `HUB_ADDRESS=127.0.0.1\nHUB_PORT=${h.port()}\nHUB_KEY_SHA256=${sha(kHub)}\nHUB_CERT=${certDer(h.cert()).toString("base64")}\n`);
    const child = spawn(process.execPath, ["--import", "tsx", join(ROOT, "notary/src/n2.ts"), "run"], { env: { ...process.env, NOTARY_KEYS_DIR: keysDir, NOTARY_DATA_DIR: dataDir, NOTARY_DIALOUT_CONF: conf }, stdio: "ignore" });
    closers.push(() => { child.kill("SIGKILL"); });
    await until(() => h.connected("n2"), 20_000);
    expect((await h.relay("n2", "GET", "/healthz", null, "t")).body.key_id).toBe(pub.key_id);
    // Every socket the process holds, against every listening TCP socket on the machine (state 0A).
    const listening = new Set(["/proc/net/tcp", "/proc/net/tcp6"].filter(existsSync).flatMap((f) => readFileSync(f, "utf8").split("\n").slice(1).map((l) => l.trim().split(/\s+/)).filter((c) => c[3] === "0A").map((c) => c[9]!)));
    const mine = readdirSync(`/proc/${child.pid}/fd`).map((fd) => { try { return readlinkSync(`/proc/${child.pid}/fd/${fd}`); } catch { return ""; } }).map((l) => /^socket:\[(\d+)\]$/.exec(l)?.[1]).filter((x): x is string => !!x);
    expect(mine.length).toBeGreaterThan(0); // its link
    expect(mine.filter((i) => listening.has(i))).toEqual([]);
  }, 40_000);

  it("the running N2 refuses to start without a key pair (it never makes an unsealed one)", () => {
    const r = spawnSync(process.execPath, ["--import", "tsx", join(ROOT, "notary/src/n2.ts"), "run"], { encoding: "utf8", env: { ...process.env, NOTARY_KEYS_DIR: tmp(), NOTARY_DATA_DIR: tmp() } });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/no key pair/);
  }, 20_000);
});
