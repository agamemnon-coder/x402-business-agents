// Post-quantum authentication on Purser's own channels (src/crypto/pqCa.ts, src/crypto/pqChannelAuth.ts;
// docs/security/post-quantum.md, "Our own channels"). Real TLS 1.3 on 127.0.0.1 with ML-DSA-65 certificates from a
// private CA (Node 22.20+ / OpenSSL 3.5), the hybrid proof over the TLS exporter, and the request form for an end that
// sees no TLS session. The refusals: a wrong ML-DSA key, a classical-only peer, a replayed exporter proof, the kill
// switch; and the notary's own dial-out code agreeing with the module, byte for byte.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connect, createServer, type ConnectionOptions, type TlsOptions, type TLSSocket } from "node:tls";
import { afterEach, describe, expect, it } from "vitest";
import { CRYPTO_DISABLE_ENV } from "../src/config/cryptoAgility.js";
import { certDerFromPem, certMlDsaKey, certSignedBy, issueEndpoint, makeCa, pqMtlsClientOptions, pqMtlsServerOptions, pqTlsCertSupport, type PurserCa } from "../src/crypto/pqCa.js";
import {
  BindingReplayGuard, CHANNELS, ChannelHandshake, ChannelRefusal, exporterBinding, keySha256, MemoryNonceStore, PQ_CHANNEL_SCHEME, REQUEST_HEADER,
  signerFromSeed, signRequest, transcript, verifyRequest, type ChannelSigner,
} from "../src/crypto/pqChannelAuth.js";
import { Handshake as NotaryHandshake, keySha256 as notaryKeySha256, transcript as notaryTranscript } from "../notary/src/dialout.js";
import { startLinkClient, type LinkStatus } from "../notary/src/dialoutClient.js";
import { startLinkHub } from "../notary/src/dialoutHub.js";
import { handler } from "../notary/src/http.js";
import { loadOrCreateKeys, type NotaryKeys } from "../notary/src/keys.js";
import { NotaryStore } from "../notary/src/store.js";
import { main as pqCaCli } from "../scripts/pq-ca.js";
import { OWN_CHANNELS } from "../src/crypto/steward/policy.js";
import { readFileSync, statSync } from "node:fs";
import { ephemeralCert, LINK_CERT_FILE, LINK_KEY_FILE, linkCert } from "../notary/src/selfCert.js";

const seed = (n: number) => new Uint8Array(32).fill(n);
const dirs: string[] = [];
const closers: (() => Promise<void> | void)[] = [];
const tmp = () => { const d = mkdtempSync(join(tmpdir(), "purser-pqch-")); dirs.push(d); return d; };
afterEach(async () => {
  delete process.env[CRYPTO_DISABLE_ENV];
  for (const c of closers.splice(0).reverse()) await c();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const ca = makeCa(seed(1));
const otherCa = makeCa(seed(2), { commonName: "not Purser's CA" });
const hubCred = issueEndpoint(ca, { commonName: "n1-hub", use: "server", ip: ["127.0.0.1"], seed: seed(3) });
const notaryCred = issueEndpoint(ca, { commonName: "n2-notary", use: "client", seed: seed(4) });
const mat = (c: PurserCa, e: { certPem: string; keyPem: string }) => ({ caPem: c.certPem, certPem: e.certPem, keyPem: e.keyPem });

/** One TLS handshake on loopback: what each side saw, or the error. */
async function handshake(server: TlsOptions, client: ConnectionOptions): Promise<{ server?: TLSSocket; client?: TLSSocket; error?: string }> {
  return new Promise((resolve) => {
    let srvSock: TLSSocket | undefined;
    const srv = createServer(server, (s) => { srvSock = s; });
    srv.on("tlsClientError", (e) => { srv.close(); resolve({ error: `server: ${e.message}` }); });
    srv.listen(0, "127.0.0.1", () => {
      const port = (srv.address() as { port: number }).port;
      const c = connect({ host: "127.0.0.1", port, servername: "localhost", checkServerIdentity: () => undefined, ...client }, () => {
        setTimeout(() => { closers.push(() => { c.destroy(); srvSock?.destroy(); srv.close(); }); resolve({ client: c, server: srvSock! }); }, 30);
      });
      c.on("error", (e) => { srv.close(); resolve({ error: `client: ${e.message}` }); });
    });
  });
}

/** Both ends of the hybrid handshake in memory over one binding each; returns what each concluded. */
function run(a: ChannelHandshake, b: ChannelHandshake): { a: string; b: string } {
  const fromB = b.onHello(a.hello());
  const fromA = a.onHello(b.hello());
  return { a: a.onAuth(fromB).name, b: b.onAuth(fromA).name };
}

const hubSigner = signerFromSeed(seed(10)), notarySigner = signerFromSeed(seed(11)), stranger = signerFromSeed(seed(12));
const pin = (s: ChannelSigner, name: string) => (sha: string) => (sha === keySha256(s) ? name : undefined);
const hs = (role: "hub" | "notary", signer: ChannelSigner, binding: Uint8Array, peer: ChannelSigner, replay?: BindingReplayGuard) =>
  new ChannelHandshake({ channel: "notary-dial-out", role, signer, binding, pinned: pin(peer, role === "hub" ? "n2" : "n1"), ...(replay ? { replay } : {}) });

describe("the private CA: ML-DSA-65 certificates and mutual TLS", () => {
  it("this runtime authenticates TLS 1.3 with ML-DSA-65 certificates (OpenSSL 3.5)", () => {
    expect(pqTlsCertSupport()).toMatchObject({ ok: true });
  });

  it("issues ML-DSA-65 certificates the CA's key verifies and no other key does", () => {
    const der = certDerFromPem(hubCred.certPem);
    expect(certSignedBy(der, ca.key.publicKey)).toBe(true);
    expect(certSignedBy(der, otherCa.key.publicKey)).toBe(false);
    expect(Buffer.from(certMlDsaKey(der)!)).toEqual(Buffer.from(hubCred.publicKey));
    der[der.length - 10]! ^= 1;
    expect(certSignedBy(der, ca.key.publicKey)).toBe(false);
  });

  it("completes mutual TLS with ML-DSA-65 on both sides, X25519MLKEM768, and the same exporter at both ends", async () => {
    const r = await handshake(pqMtlsServerOptions(mat(ca, hubCred)), pqMtlsClientOptions(mat(ca, notaryCred)));
    expect(r.error).toBeUndefined();
    expect(r.client!.authorized).toBe(true);
    expect(r.server!.authorized).toBe(true);
    expect(r.client!.getProtocol()).toBe("TLSv1.3");
    expect((r.client!.getPeerCertificate() as { subject: { CN: string } }).subject.CN).toBe("n1-hub");
    expect((r.server!.getPeerCertificate() as { subject: { CN: string } }).subject.CN).toBe("n2-notary");
    expect(r.client!.getSharedSigalgs()[0]).toMatch(/ml-dsa-65/i);
    expect(Buffer.from(exporterBinding(r.client!, "notary-dial-out"))).toEqual(Buffer.from(exporterBinding(r.server!, "notary-dial-out")));
  });

  it("refuses a client whose ML-DSA-65 certificate another CA signed (a wrong ML-DSA key)", async () => {
    const rogue = issueEndpoint(otherCa, { commonName: "n2-notary", use: "client", seed: seed(5) });
    const r = await handshake(pqMtlsServerOptions(mat(ca, hubCred)), pqMtlsClientOptions({ caPem: ca.certPem, certPem: rogue.certPem, keyPem: rogue.keyPem }));
    expect(r.error).toBeDefined();
  });

  it("refuses a server whose ML-DSA-65 certificate another CA signed", async () => {
    const rogue = issueEndpoint(otherCa, { commonName: "n1-hub", use: "server", seed: seed(6) });
    const r = await handshake(pqMtlsServerOptions({ caPem: ca.certPem, certPem: rogue.certPem, keyPem: rogue.keyPem }), pqMtlsClientOptions(mat(ca, notaryCred)));
    expect(r.error).toMatch(/client: .*(certificate|verify)/i);
  });

  it("refuses a classical-only peer: a server with a classical (Ed25519) certificate, a client offering no ML-DSA", async () => {
    const classical = ephemeralCert("classical-hub");
    const r1 = await handshake({ ...pqMtlsServerOptions(mat(ca, hubCred)), cert: classical.cert, key: classical.key, sigalgs: undefined as unknown as string }, pqMtlsClientOptions(mat(ca, notaryCred)));
    expect(r1.error).toBeDefined();
    const r2 = await handshake(pqMtlsServerOptions(mat(ca, hubCred)), { ...pqMtlsClientOptions(mat(ca, notaryCred)), sigalgs: "ed25519:ecdsa_secp256r1_sha256:rsa_pss_rsae_sha256" });
    expect(r2.error).toBeDefined();
  });
});

describe("the hybrid proof over the TLS exporter", () => {
  const binding = new Uint8Array(32).fill(0xab);

  it("authenticates both ends over a real ML-DSA-65 mutual-TLS session", async () => {
    const r = await handshake(pqMtlsServerOptions(mat(ca, hubCred)), pqMtlsClientOptions(mat(ca, notaryCred)));
    const out = run(hs("hub", hubSigner, exporterBinding(r.server!, "notary-dial-out"), notarySigner), hs("notary", notarySigner, exporterBinding(r.client!, "notary-dial-out"), hubSigner));
    expect(out).toEqual({ a: "n2", b: "n1" });
  });

  it("refuses a wrong ML-DSA key: an unpinned peer, a swapped ML-DSA half, a signature by another ML-DSA key", () => {
    expect(() => hs("hub", hubSigner, binding, notarySigner).onHello(hs("notary", stranger, binding, hubSigner).hello())).toThrow(expect.objectContaining({ code: "wrong_peer_key" }));
    // The right Ed25519 key with another ML-DSA key: the pinned hash covers both halves.
    const swapped = { ...hs("notary", notarySigner, binding, hubSigner).hello(), ml_dsa_65: stranger.ml_dsa_65 };
    expect(() => hs("hub", hubSigner, binding, notarySigner).onHello(swapped)).toThrow(expect.objectContaining({ code: "wrong_peer_key" }));
    // Claims the pinned keys, but signs its ML-DSA leg with another key.
    const forger: ChannelSigner = { ...notarySigner, sign: (m, ctx) => ({ ed25519: notarySigner.sign(m, ctx).ed25519, ml_dsa_65: stranger.sign(m, ctx).ml_dsa_65 }) };
    const hub = hs("hub", hubSigner, binding, notarySigner), fake = hs("notary", forger, binding, hubSigner);
    const forged = fake.onHello(hub.hello());
    hub.onHello(fake.hello());
    expect(() => hub.onAuth(forged)).toThrow(expect.objectContaining({ code: "bad_signature" }));
  });

  it("refuses a classical-only peer: a hello with no ML-DSA key, an auth with Ed25519 alone", () => {
    const { ml_dsa_65: _, ...classicalHello } = hs("notary", notarySigner, binding, hubSigner).hello();
    expect(() => hs("hub", hubSigner, binding, notarySigner).onHello(classicalHello)).toThrow(expect.objectContaining({ code: "classical_peer" }));
    const hub = hs("hub", hubSigner, binding, notarySigner), n = hs("notary", notarySigner, binding, hubSigner);
    hub.onHello(n.hello());
    const { ml_dsa_65: __, ...edOnly } = n.onHello(hub.hello());
    expect(() => hub.onAuth(edOnly)).toThrow(expect.objectContaining({ code: "classical_peer" }));
  });

  it("refuses a replayed exporter proof: an auth recorded in one session fails in the next, and a session's binding is taken once", () => {
    // Session 1, recorded by a man in the middle.
    const hub1 = hs("hub", hubSigner, binding, notarySigner), n1 = hs("notary", notarySigner, binding, hubSigner);
    hub1.onHello(n1.hello());
    const recordedHello = n1.hello(), recordedAuth = n1.onHello(hub1.hello());
    expect(hub1.onAuth(recordedAuth).name).toBe("n2");
    // Session 2: another TLS session, another exporter; the recorded frames do not verify.
    const hub2 = hs("hub", hubSigner, new Uint8Array(32).fill(0xcd), notarySigner);
    hub2.onHello(recordedHello);
    expect(() => hub2.onAuth(recordedAuth)).toThrow(expect.objectContaining({ code: "bad_signature" }));
    // The same exporter twice (a duplicated session) is refused by the process's guard, even with fresh signatures.
    const guard = new BindingReplayGuard();
    run(hs("hub", hubSigner, binding, notarySigner, guard), hs("notary", notarySigner, binding, hubSigner));
    expect(() => run(hs("hub", hubSigner, binding, notarySigner, guard), hs("notary", notarySigner, binding, hubSigner))).toThrow(expect.objectContaining({ code: "replay" }));
    // A second auth in one session is refused too.
    expect(() => hub1.onAuth(recordedAuth)).toThrow(expect.objectContaining({ code: "unexpected_frame" }));
  });

  it("an end's signature cannot be reflected back as the other end's", () => {
    const hub = hs("hub", hubSigner, binding, notarySigner), n = hs("notary", notarySigner, binding, hubSigner);
    n.onHello(hub.hello());
    const hubOwnAuth = hub.onHello(n.hello());
    expect(() => hub.onAuth(hubOwnAuth)).toThrow(expect.objectContaining({ code: "bad_signature" }));
  });

  it("the kill switch fails closed: no handshake starts and none completes", () => {
    const hub = hs("hub", hubSigner, binding, notarySigner), n = hs("notary", notarySigner, binding, hubSigner);
    hub.onHello(n.hello());
    const auth = n.onHello(hub.hello());
    process.env[CRYPTO_DISABLE_ENV] = `pq-channel-auth:${PQ_CHANNEL_SCHEME}`;
    expect(() => hs("hub", hubSigner, binding, notarySigner)).toThrow(expect.objectContaining({ code: "switched_off" }));
    expect(() => hub.onAuth(auth)).toThrow(/crypto-agility switch/);
  });
});

describe("the notary's own dial-out code speaks the module's bytes", () => {
  const binding = new Uint8Array(32).fill(7);
  const notaryKeys = (): NotaryKeys => loadOrCreateKeys(tmp()).keys;

  it("the same transcript and key hash", () => {
    const a = keySha256(hubSigner), b = keySha256(notarySigner);
    expect(notaryKeySha256(hubSigner)).toBe(a);
    const n1 = new Uint8Array(32).fill(1), n2 = new Uint8Array(32).fill(2);
    for (const role of ["hub", "notary"] as const) expect(Buffer.from(transcript("notary-dial-out", role, binding, n1, n2, a, b))).toEqual(Buffer.from(notaryTranscript(role, binding, n1, n2, a, b)));
  });

  it("the module as N2 against the notary's hub handshake, and as the hub against the notary's N2", () => {
    const k = notaryKeys();
    // The notary's code as the hub, the module as N2.
    const hub = new NotaryHandshake({ role: "hub", keys: k, exporter: binding, pinned: (sha) => (sha === keySha256(notarySigner) ? "n2" : undefined) });
    const mine = new ChannelHandshake({ channel: "notary-dial-out", role: "notary", signer: notarySigner, binding, pinned: (sha) => (sha === notaryKeySha256({ ed25519: k.ed25519Public, ml_dsa_65: k.mlDsaPublic }) ? "n1" : undefined) });
    const authHub = hub.onHello(mine.hello());
    const authMine = mine.onHello(hub.hello());
    expect(hub.onAuth(authMine).name).toBe("n2");
    expect(mine.onAuth(authHub).name).toBe("n1");
    // The module as the hub, the notary's code as N2.
    const k2 = notaryKeys();
    const n2 = new NotaryHandshake({ role: "notary", keys: k2, exporter: binding, pinned: (sha) => (sha === keySha256(hubSigner) ? "hub" : undefined) });
    const myHub = new ChannelHandshake({ channel: "notary-dial-out", role: "hub", signer: hubSigner, binding, pinned: (sha) => (sha === notaryKeySha256({ ed25519: k2.ed25519Public, ml_dsa_65: k2.mlDsaPublic }) ? "n2" : undefined) });
    const a1 = n2.onHello(myHub.hello());
    const a2 = myHub.onHello(n2.hello());
    expect(myHub.onAuth(a1).name).toBe("n2");
    expect(n2.onAuth(a2).name).toBe("hub");
  });

  it("N2 dials a hub that serves an ML-DSA-65 certificate from the private CA, and authenticates", async () => {
    const dir = tmp();
    writeFileSync(join(dir, LINK_CERT_FILE), hubCred.certPem + ca.certPem); // the hub's certificate, then its CA
    writeFileSync(join(dir, LINK_KEY_FILE), hubCred.keyPem, { mode: 0o600 });
    const hk = notaryKeys(), nk = notaryKeys();
    const sha = (k: NotaryKeys) => notaryKeySha256({ ed25519: k.ed25519Public, ml_dsa_65: k.mlDsaPublic });
    const h = await startLinkHub({ keys: hk, listen: { host: "127.0.0.1", port: 0 }, peers: { n2: sha(nk) }, log: () => undefined, tls: linkCert(dir) });
    closers.push(() => h.close());
    expect(h.cert()).toBe(hubCred.certPem + ca.certPem);
    const seen: LinkStatus[] = [];
    const handle = handler({ keys: nk, store: new NotaryStore(tmp()), now: () => new Date(), enrolDelayMs: 0 }, { log: () => undefined });
    const c = startLinkClient({ keys: nk, hub: { host: "127.0.0.1", port: h.port(), keySha256: sha(hk), cert: h.cert() }, log: () => undefined, handle, backoff: { minMs: 50, maxMs: 200 }, onStatus: (s) => seen.push(s) });
    closers.push(() => c.stop());
    const end = Date.now() + 10_000;
    while (c.status().state !== "authenticated" && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
    expect({ state: c.status().state, error: c.status().last_error }).toEqual({ state: "authenticated", error: undefined });
  }, 15_000);
});

describe("the request form (an end that sees no TLS session: Purser Cloud's Worker)", () => {
  const runner = signerFromSeed(seed(20));
  const request = { method: "POST", path: "/v1/sync", body: JSON.stringify({ vendors: [] }) };
  const verify = (header: string | undefined, o: Partial<Parameters<typeof verifyRequest>[0]> = {}) =>
    verifyRequest({ channel: "cloud-sync", role: "runner", header, request, pinned: runner, nonces: new MemoryNonceStore(), ...o });

  it("accepts the pinned runner's request once", async () => {
    const nonces = new MemoryNonceStore();
    const h = signRequest({ channel: "cloud-sync", role: "runner", signer: runner, request });
    await expect(verify(h, { nonces })).resolves.toBe(keySha256(runner));
    await expect(verify(h, { nonces })).rejects.toMatchObject({ code: "replay" });
  });

  it("refuses a wrong ML-DSA key, a changed body, another role, a stale time", async () => {
    await expect(verify(signRequest({ channel: "cloud-sync", role: "runner", signer: stranger, request }))).rejects.toMatchObject({ code: "wrong_peer_key" });
    const forger: ChannelSigner = { ...runner, sign: (m, ctx) => ({ ed25519: runner.sign(m, ctx).ed25519, ml_dsa_65: stranger.sign(m, ctx).ml_dsa_65 }) };
    await expect(verify(signRequest({ channel: "cloud-sync", role: "runner", signer: forger, request }))).rejects.toMatchObject({ code: "bad_signature" });
    await expect(verify(signRequest({ channel: "cloud-sync", role: "runner", signer: runner, request: { ...request, body: "{\"vendors\":[1]}" } }))).rejects.toMatchObject({ code: "bad_signature" });
    await expect(verify(signRequest({ channel: "cloud-sync", role: "cloud", signer: runner, request }))).rejects.toMatchObject({ code: "wrong_role" });
    await expect(verify(signRequest({ channel: "cloud-sync", role: "runner", signer: runner, request, now: new Date(Date.now() - 600_000) }))).rejects.toMatchObject({ code: "stale" });
  });

  it("refuses a classical-only peer: no proof, or a proof with Ed25519 alone", async () => {
    await expect(verify(undefined)).rejects.toMatchObject({ code: "classical_peer" });
    const p = JSON.parse(Buffer.from(signRequest({ channel: "cloud-sync", role: "runner", signer: runner, request }), "base64url").toString("utf8")) as Record<string, unknown>;
    delete p.ml_dsa_65;
    await expect(verify(Buffer.from(JSON.stringify(p)).toString("base64url"))).rejects.toMatchObject({ code: "classical_peer" });
  });

  it("binds to the TLS session when this end has one: another session's proof is refused", async () => {
    const b1 = new Uint8Array(32).fill(1), b2 = new Uint8Array(32).fill(2);
    const h = signRequest({ channel: "cloud-sync", role: "runner", signer: runner, request, binding: b1 });
    await expect(verify(h, { binding: b1 })).resolves.toBeDefined();
    await expect(verify(signRequest({ channel: "cloud-sync", role: "runner", signer: runner, request, binding: b1 }), { binding: b2 })).rejects.toMatchObject({ code: "bad_binding" });
    await expect(verify(signRequest({ channel: "cloud-sync", role: "runner", signer: runner, request }), { binding: b2 })).rejects.toMatchObject({ code: "bad_binding" });
  });

  it("the kill switch fails closed: nothing is signed and nothing verifies", async () => {
    const h = signRequest({ channel: "cloud-sync", role: "runner", signer: runner, request });
    process.env[CRYPTO_DISABLE_ENV] = `pq-channel-auth:${PQ_CHANNEL_SCHEME}`;
    expect(() => signRequest({ channel: "cloud-sync", role: "runner", signer: runner, request })).toThrow(ChannelRefusal);
    await expect(verify(h)).rejects.toMatchObject({ code: "switched_off" });
  });

  it("names its header and its channels", () => {
    expect(REQUEST_HEADER).toBe("x-purser-pq-channel");
    expect(CHANNELS["notary-dial-out"].context).toBe("purser.notary/dial-out/v1");
  });
});

describe("npm run pq-ca", () => {
  it("makes the CA and issues a hub certificate (then the CA's) and a 0600 key; never overwrites", () => {
    const dir = tmp();
    expect(pqCaCli(["init", "--dir", dir])).toMatch(/CA made/);
    expect(statSync(join(dir, "ca.seed")).mode & 0o777).toBe(0o600);
    const out = join(dir, "n1-hub");
    pqCaCli(["issue", "--dir", dir, "--name", "n1-hub", "--use", "server", "--ip", "10.77.0.1", "--out", out]);
    const pem = readFileSync(`${out}.pem`, "utf8");
    expect(pem.match(/BEGIN CERTIFICATE/g)).toHaveLength(2);
    expect(statSync(`${out}.key`).mode & 0o777).toBe(0o600);
    const caKey = certMlDsaKey(certDerFromPem(readFileSync(join(dir, "ca.pem"), "utf8")))!;
    expect(certSignedBy(certDerFromPem(pem), caKey)).toBe(true);
    expect(() => pqCaCli(["init", "--dir", dir])).toThrow(/refusing to overwrite/);
  });
});

describe("the Crypto Steward's own-channel rule (src/crypto/steward/policy.ts OWN_CHANNELS)", () => {
  it("only the runner's sync with Purser Cloud is still classical, and the recorded report says so", () => {
    expect(OWN_CHANNELS.filter((c) => c.auth === "classical").map((c) => c.id)).toEqual(["cloud-sync"]);
    const rec = JSON.parse(readFileSync(join(process.cwd(), "docs/evidence/crypto-steward.json"), "utf8")) as { findings: { id: string; severity: string }[] };
    expect(rec.findings.filter((f) => f.id.startsWith("own-channel-classical-auth:"))).toEqual([expect.objectContaining({ id: "own-channel-classical-auth:cloud-sync", severity: "medium" })]);
  });
});
