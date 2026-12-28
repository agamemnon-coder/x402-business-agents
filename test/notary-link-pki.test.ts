// P04-010 and P04-012: the notary link under Purser's private CA (scripts/pq-ca.ts, notary/src/linkPki.ts), rehearsed
// whole over real TLS on 127.0.0.1. Breaks if a revoked hub certificate, a stale, older, missing or forged revocation
// list, or another CA's certificate is taken; if a renewal needs a restart of N1 or a visit to N2; or if a root rollover
// ever leaves N2 without its link, or leaves the old root trusted after the overlap.
import { chownSync, copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSecureContext } from "node:tls";
import { X509Certificate } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { startLinkClient, type LinkClientOptions } from "../notary/src/dialoutClient.js";
import { startLinkHub, type LinkHub } from "../notary/src/dialoutHub.js";
import { keySha256 } from "../notary/src/dialout.js";
import { handler } from "../notary/src/http.js";
import { loadOrCreateKeys, type NotaryKeys } from "../notary/src/keys.js";
import { CrlMemory, hubCertRefusal, parseRoots, pemBlocks } from "../notary/src/linkPki.js";
import { parseLinkConf } from "../notary/src/n2.js";
import { linkCert, linkTls } from "../notary/src/selfCert.js";
import { NotaryStore } from "../notary/src/store.js";
import { main as pqCa } from "../scripts/pq-ca.js";
import { certDerFromPem, certInfo, chainRefusal, crlRefusal, issueCrl, issueEndpoint, makeCa, pqTlsCertSupport } from "../src/crypto/pqCa.js";

const DAY = 86_400_000;
const T0 = new Date(Math.floor(Date.now() / 1000) * 1000);
const day = (n: number) => new Date(T0.getTime() + n * DAY);
const dirs: string[] = [];
const closers: (() => Promise<void> | void)[] = [];
const tmp = () => { const d = mkdtempSync(join(tmpdir(), "purser-link-pki-")); dirs.push(d); return d; };
afterEach(async () => { for (const c of closers.splice(0).reverse()) await c(); for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const until = async (ok: () => boolean, what: string, ms = 15_000) => { const end = Date.now() + ms; while (!ok()) { if (Date.now() > end) throw new Error(`not in time: ${what}`); await new Promise((r) => setTimeout(r, 20)); } };
const keys = () => loadOrCreateKeys(tmp()).keys;
const sha = (k: NotaryKeys) => keySha256({ ed25519: k.ed25519Public, ml_dsa_65: k.mlDsaPublic });

/** A CA folder with N1's hub issued from it, as the owner sets it up on day 0. */
function pki(days = 90) {
  const ca = tmp(), hub = tmp();
  pqCa(["init", "--dir", ca], T0);
  pqCa(["issue", "--dir", ca, "--name", "n1-hub", "--use", "server", "--days", String(days), "--hub-dir", hub], T0);
  const leaf = () => certDerFromPem(readFileSync(join(hub, "link-tls-cert.pem"), "utf8"));
  const lists = () => pemBlocks(readFileSync(join(hub, "link-tls-crl.pem"), "utf8"), "X509 CRL");
  const cross = () => pemBlocks(readFileSync(join(hub, "link-tls-cert.pem"), "utf8"), "CERTIFICATE").slice(1);
  const roots = () => readFileSync(join(ca, "roots.pem"), "utf8");
  return { ca, hub, leaf, lists, cross, roots, run: (cmd: string, now: Date, ...a: string[]) => pqCa([cmd, "--dir", ca, ...a], now) };
}

describe("what N2 asks of the hub's certificate", () => {
  const p = (() => { const x = pki(); const out = { leaf: x.leaf(), lists: x.lists(), roots: parseRoots(x.roots()) }; return out; })();
  const ask = (o: { leaf?: Buffer; crls?: Buffer[]; roots?: Buffer[]; name?: string; memory?: CrlMemory; now?: Date } = {}) =>
    hubCertRefusal(o.leaf ?? p.leaf, { crls: o.crls ?? p.lists, cross: [] }, { roots: o.roots ?? p.roots, name: o.name ?? "n1-hub", memory: o.memory ?? new CrlMemory() }, o.now ?? day(1));
  const refused = (o: Parameters<typeof ask>[0]) => { const v = ask(o); return v.ok ? "accepted" : v.reason; };

  it("takes the CA's certificate for the hub with a current list; says when both end", () => {
    const v = ask();
    expect(v).toMatchObject({ ok: true, crlUntil: T0.getTime() + 7 * DAY, notAfter: T0.getTime() + 90 * DAY });
  });
  it("refuses no list, a stale one, a forged one, a changed one, and one older than the last seen", () => {
    expect(refused({ crls: [] })).toMatch(/no current revocation list .*none was handed over/);
    expect(refused({ now: day(8) })).toMatch(/went stale/);
    const other = makeCa(new Uint8Array(32).fill(5), { now: T0 });
    expect(refused({ crls: [issueCrl(other, [], { now: T0, number: 99 })] })).toMatch(/no current revocation list/);
    const changed = Buffer.from(p.lists[0]!); changed[90]! ^= 1;
    expect(refused({ crls: [changed] })).toMatch(/no current revocation list/);
    const memory = new CrlMemory();
    const mine = makeCa(new Uint8Array(32).fill(6), { now: T0 }), e = certDerFromPem(issueEndpoint(mine, { commonName: "n1-hub", now: T0 }).certPem), roots = [certDerFromPem(mine.certPem)];
    const list = (n: number, d: number, days = 7) => issueCrl(mine, [], { now: day(d), number: n, days });
    expect(ask({ leaf: e, roots, crls: [list(8, 1, 1)], memory, now: day(1) })).toMatchObject({ ok: true });
    expect(refused({ leaf: e, roots, crls: [list(7, 0)], memory, now: day(3) })).toMatch(/older than list 8/);
    expect(ask({ leaf: e, roots, crls: [], memory, now: new Date(day(1).getTime() + 3_600_000) })).toMatchObject({ ok: true }); // the kept list still counts
  });
  it("refuses a revoked certificate, another CA's, another name, a CA posing as the hub, an ended one", () => {
    const x = pki();
    const before = x.leaf();
    x.run("revoke", day(1), "--name", "n1-hub");
    const roots = parseRoots(x.roots());
    expect(refused({ leaf: before, crls: x.lists(), roots })).toMatch(/was revoked/);
    expect(ask({ leaf: x.leaf(), crls: x.lists(), roots })).toMatchObject({ ok: true });
    // The new list decides even when the hub also hands over the old one, from before the revocation.
    expect(refused({ leaf: before, crls: [...x.lists(), issueCrlOf(x.ca, 1)], roots })).toMatch(/was revoked/);
    expect(refused({ roots })).toMatch(/does not lead to a root/);
    expect(refused({ name: "n3-hub" })).toMatch(/names "n1-hub", not the hub n3-hub/);
    expect(refused({ leaf: p.roots[0]! })).toMatch(/not an endpoint/);
    expect(refused({ now: day(91) })).toMatch(/outside its validity/);
    expect(refused({ leaf: Buffer.from("00", "hex") })).toMatch(/cannot be read/);
  });
  it("Purser's own checks (src/crypto/pqCa.ts) say the same of the same bytes", () => {
    const ca = makeCa(new Uint8Array(32).fill(7), { now: T0 }), other = makeCa(new Uint8Array(32).fill(8), { now: T0 });
    const e = certDerFromPem(issueEndpoint(ca, { commonName: "n1-hub", now: T0, days: 30 }).certPem);
    const clean = issueCrl(ca, [], { now: T0, number: 2 }), named = issueCrl(ca, [{ serial: certInfo(e).serial, at: T0 }], { now: T0, number: 2 });
    for (const [crl, root, at] of [[clean, ca, 1], [named, ca, 1], [clean, ca, 9], [clean, other, 1], [clean, ca, 40]] as const) {
      const ours = chainRefusal(e, { anchors: [root.key.publicKey], now: day(at) }) ?? crlRefusal(e, crl, root.key.publicKey, day(at));
      expect(ask({ leaf: e, crls: [crl], roots: [certDerFromPem(root.certPem)], now: day(at) }).ok, `${at}`).toBe(ours === null);
    }
  });
  it("the record of lists survives a restart, and a damaged one is a refusal, never an empty memory", () => {
    const f = join(tmp(), "link-crls.json");
    expect(ask({ memory: new CrlMemory(f) })).toMatchObject({ ok: true });
    expect(statSync(f).mode & 0o777).toBe(0o600);
    expect(ask({ crls: [], memory: new CrlMemory(f) })).toMatchObject({ ok: true });
    writeFileSync(f, "{");
    expect(() => new CrlMemory(f)).toThrow(/find out what changed it/);
  });
});
/** A list numbered `n` by the CA in the folder, naming nothing: the hub's old list, replayed. */
function issueCrlOf(dir: string, n: number): Buffer {
  return issueCrl(makeCa(new Uint8Array(Buffer.from(readFileSync(join(dir, "ca.seed"), "utf8").trim(), "hex")), { now: T0 }), [], { now: day(1), number: n });
}

describe("notary-link.conf with the CA", () => {
  const base = `HUB_ADDRESS=203.0.113.10\nHUB_PORT=7443\nHUB_KEY_SHA256=${"ab".repeat(32)}\n`;
  it("pins the CA's roots by file; one source only, a real root, an absolute path", () => {
    const x = pki(), f = join(x.ca, "roots.pem");
    expect(parseLinkConf(`${base}HUB_CA_FILE=${f}\n`)).toMatchObject({ caFile: f, hubName: "n1-hub", port: 7443 });
    expect(() => parseLinkConf(`${base}HUB_CA_FILE=${f}\nHUB_CERT_FILE=${f}\n`)).toThrow(/keep one/);
    expect(() => parseLinkConf(`${base}HUB_CA_FILE=roots.pem\n`)).toThrow(/absolute/);
    expect(() => parseLinkConf(`${base}HUB_CA_FILE=${join(x.hub, "link-tls-key.pem")}\n`)).toThrow(/one to three root/);
    const leafOnly = join(x.ca, "leaf.pem"); writeFileSync(leafOnly, issueEndpoint(makeCa(new Uint8Array(32).fill(1)), { commonName: "n1-hub" }).certPem);
    expect(() => parseLinkConf(`${base}HUB_CA_FILE=${leafOnly}\n`)).toThrow(/not a CA root/);
    expect(() => parseLinkConf(`${base}HUB_NAME=n1-hub\nHUB_CERT=${"A".repeat(120)}\n`)).toThrow(/goes with HUB_CA_FILE/);
  });
});

describe.runIf(pqTlsCertSupport().ok)("the link itself, over TLS", () => {
  type World = { h: LinkHub; dial: (o?: { rootsFile?: string; memory?: CrlMemory; clock?: () => Date; recheckMs?: number }) => ReturnType<typeof startLinkClient>; log: { event: string; reason?: string }[] };
  async function world(hubDir: string, rootsFile: string, clock: () => Date = () => new Date()): Promise<World> {
    const kHub = keys(), kN2 = keys(), log: World["log"] = [];
    const h = await startLinkHub({ keys: kHub, listen: { host: "127.0.0.1", port: 0 }, peers: { n2: sha(kN2) }, log: (e) => log.push(e as never), now: clock, tlsSource: () => linkTls(hubDir), reloadMs: 40 });
    closers.push(() => h.close());
    const dial = (o: Parameters<World["dial"]>[0] = {}) => {
      const now = o!.clock ?? clock;
      const opts: LinkClientOptions = {
        keys: kN2, log: () => undefined, now, handle: handler({ keys: kN2, store: new NotaryStore(tmp()), now, enrolDelayMs: 0 }, { log: () => undefined }), backoff: { minMs: 30, maxMs: 120 },
        hub: { host: "127.0.0.1", port: h.port(), keySha256: sha(kHub), ca: { pem: () => readFileSync(o!.rootsFile ?? rootsFile, "utf8"), name: "n1-hub", memory: o!.memory ?? new CrlMemory(), ...(o!.recheckMs ? { recheckMs: o!.recheckMs } : {}) } },
      };
      const c = startLinkClient(opts);
      closers.push(() => c.stop());
      return c;
    };
    return { h, dial, log };
  }
  const up = (c: ReturnType<typeof startLinkClient>) => until(() => c.status().state === "authenticated", `the link (${c.status().last_error})`);

  it("a renewed certificate is served without a restart and needs nothing on N2; half a pair is not taken", async () => {
    const x = pki(), w = await world(x.hub, join(x.ca, "roots.pem"));
    const c = w.dial();
    await up(c);
    await until(() => w.h.connected("n2"), "the hub's side of the link");
    expect((await w.h.relay("n2", "GET", "/healthz", null, "t")).status).toBe(200);
    const first = c.status().cert_ends!, was = w.h.cert();
    expect(first).toBe(certInfo(x.leaf()).notAfter.toISOString());
    // Another key beside this certificate: the hub keeps serving the old pair and says so.
    const key = readFileSync(join(x.hub, "link-tls-key.pem"), "utf8");
    writeFileSync(join(x.hub, "link-tls-key.pem"), issueEndpoint(makeCa(new Uint8Array(32).fill(3)), { commonName: "x" }).keyPem);
    await until(() => w.log.some((e) => e.event === "link.certificate_not_taken"), "the mismatch to be said");
    expect(w.h.cert()).toBe(was);
    writeFileSync(join(x.hub, "link-tls-key.pem"), key);
    // A new pair (here by revoking the old one; by age: "npm run pq-ca, day by day" below).
    x.run("revoke", new Date(), "--name", "n1-hub");
    await until(() => w.h.cert() !== was, "the new pair to be served");
    await c.stop();
    const again = w.dial();
    await up(again);
    expect(w.log.map((e) => e.event)).toContain("link.certificate_renewed");
  }, 60_000);

  it("a revoked certificate, no list, another CA's roots: N2 opens no link; an open one ends at the next look", async () => {
    const x = pki(), rootsFile = join(x.ca, "roots.pem"), stolen = tmp();
    for (const f of ["link-tls-cert.pem", "link-tls-key.pem", "link-tls-crl.pem"]) copyFileSync(join(x.hub, f), join(stolen, f));
    // The hub that still serves the revoked pair, with the new list (it cannot make another).
    const w = await world(stolen, rootsFile);
    const open = w.dial({ recheckMs: 60 });
    await up(open);
    x.run("revoke", new Date(), "--name", "n1-hub");
    copyFileSync(join(x.hub, "link-tls-crl.pem"), join(stolen, "link-tls-crl.pem"));
    await until(() => /was revoked/.test(open.status().last_error ?? ""), "the open link to end");
    expect(open.status().state).not.toBe("authenticated");
    // It hides the list: nothing current, so no link either. And the notary that saw the new list is not fooled by the old one.
    rmSync(join(stolen, "link-tls-crl.pem"));
    const none = w.dial();
    await until(() => /none was handed over/.test(none.status().last_error ?? ""), "a refusal without a list");
    const elsewhere = pki(), foreign = w.dial({ rootsFile: join(elsewhere.ca, "roots.pem") });
    await until(() => /^tls: /.test(foreign.status().last_error ?? ""), "TLS to refuse another CA");
    for (const c of [none, foreign]) expect(c.status().served).toBe(0);
  }, 60_000);

  it("a hub from before (no lists handed over): the CA mode refuses it, the pinned certificate still links", async () => {
    const dir = tmp(), kHub = keys(), kN2 = keys(), self = linkCert(dir);
    const h = await startLinkHub({ keys: kHub, listen: { host: "127.0.0.1", port: 0 }, peers: { n2: sha(kN2) }, log: () => undefined, tls: self });
    closers.push(() => h.close());
    const c = startLinkClient({ keys: kN2, log: () => undefined, handle: handler({ keys: kN2, store: new NotaryStore(tmp()), now: () => new Date(), enrolDelayMs: 0 }, { log: () => undefined }), hub: { host: "127.0.0.1", port: h.port(), keySha256: sha(kHub), cert: h.cert() } });
    closers.push(() => c.stop());
    await up(c);
    expect(c.status().cert_ends).toBeUndefined();
  }, 30_000);

  it("the rehearsal of a root rollover: N2 on the old root alone links to the new one, then holds both, then the new alone", async () => {
    const x = pki(), rootsAtN2 = join(tmp(), "notary-link-ca.pem");
    copyFileSync(join(x.ca, "roots.pem"), rootsAtN2);
    const oldRoot = readFileSync(rootsAtN2, "utf8");
    const w = await world(x.hub, rootsAtN2);
    const memory = new CrlMemory(join(tmp(), "link-crls.json"));
    const link = async () => { const c = w.dial({ memory }); await up(c); await c.stop(); };
    await link();
    // 1. The new root; N1's hub picks up its new certificate, with the cross-certificate; N2 was not touched.
    const before = w.h.cert();
    expect(x.run("rollover", new Date(), "--overlap-days", "30")).toMatch(/both roots/);
    await until(() => w.h.cert() !== before, "the hub to serve the new root's certificate");
    expect(certInfo(x.leaf()).issuer).toMatch(/\(gen 2\)$/);
    await link();
    // 2. Both roots at N2.
    copyFileSync(join(x.ca, "roots.pem"), rootsAtN2);
    expect(parseRoots(readFileSync(rootsAtN2, "utf8"))).toHaveLength(2);
    await link();
    // 3. The overlap ends: the daily renew drops the cross-certificate and the old seed, roots.pem holds the new root alone.
    const late = new Date(Date.now() + 31 * DAY);
    expect(x.run("renew", late)).toMatch(/overlap is over/);
    expect(existsSync(join(x.ca, "ca-old.seed"))).toBe(false);
    copyFileSync(join(x.ca, "roots.pem"), rootsAtN2);
    // TLS itself reads this machine's clock, 31 days earlier: what is asked at the later day is asked of the check.
    const v = (roots: string) => hubCertRefusal(x.leaf(), { crls: x.lists(), cross: x.cross() }, { roots: parseRoots(roots), name: "n1-hub", memory: new CrlMemory() }, late);
    expect(v(readFileSync(rootsAtN2, "utf8"))).toMatchObject({ ok: true });
    expect(v(oldRoot)).toMatchObject({ ok: false, reason: expect.stringMatching(/does not lead to a root/) as string });
  }, 90_000);

  it("a compromised root is dropped by N2 at once: the file without it ends the link", async () => {
    const x = pki(), f = join(tmp(), "ca.pem");
    copyFileSync(join(x.ca, "roots.pem"), f);
    const w = await world(x.hub, f), c = w.dial({ recheckMs: 60 });
    await up(c);
    copyFileSync(join(pki().ca, "roots.pem"), f);
    await until(() => /does not lead to a root/.test(c.status().last_error ?? "") || /^tls: /.test(c.status().last_error ?? ""), "the link to end");
    expect(c.status().state).not.toBe("authenticated");
  }, 60_000);

  it("OpenSSL itself takes the cross-certificate below the old root (its path length allows it)", () => {
    const x = pki();
    x.run("rollover", T0);
    const [byOld] = x.cross();
    const c = new X509Certificate(byOld!), old = new X509Certificate(readFileSync(join(x.ca, "ca-old.pem"), "utf8"));
    expect(c.checkIssued(old)).toBe(true);
  });
});

describe("npm run pq-ca, day by day", () => {
  it("renew signs a new list every day and a new certificate after two thirds of its life; never before", () => {
    const x = pki(90);
    const was = x.leaf(), key = readFileSync(join(x.hub, "link-tls-key.pem"), "utf8");
    expect(x.run("renew", day(59))).toMatch(/^revocation list no 3 signed/);
    expect(x.leaf().equals(was)).toBe(true);
    expect(x.run("renew", day(61))).toMatch(/renewed n1-hub/);
    expect(x.leaf().equals(was)).toBe(false);
    expect(readFileSync(join(x.hub, "link-tls-key.pem"), "utf8")).not.toBe(key);
    expect(statSync(join(x.hub, "link-tls-key.pem")).mode & 0o777).toBe(0o600);
    expect(certInfo(x.leaf()).notAfter.getTime()).toBe(day(151).getTime());
    expect(pqCa(["status", "--dir", x.ca])).toMatch(/n1-hub \(server\), ends/);
  });
  it("a certificate issued by the old root and revoked in the overlap is on the old root's list; a second rollover waits", () => {
    const x = pki();
    x.run("rollover", day(1));
    expect(() => x.run("rollover", day(2))).toThrow(/under way/);
    x.run("revoke", day(3), "--name", "n1-hub");
    expect(x.lists()).toHaveLength(2);
    expect(x.run("renew", day(70))).toMatch(/overlap is over/);
    expect(x.lists()).toHaveLength(1);
    x.run("rollover", day(71));
    expect(certInfo(x.leaf()).issuer).toMatch(/\(gen 3\)$/);
  });
  // Second pair of eyes, 25 Dec 2026: what a theft, a crash or a missing folder does to it.
  it("revoke lists every certificate of the name that has not ended: one renewed since its key was stolen, and one the old root signed", () => {
    const x = pki(), stolen = [x.leaf()];
    x.run("renew", day(61));
    stolen.push(x.leaf());
    x.run("rollover", day(62));
    x.run("revoke", day(63), "--name", "n1-hub");
    const memory = () => new CrlMemory(), roots = parseRoots(x.roots());
    for (const leaf of stolen) expect(hubCertRefusal(leaf, { crls: x.lists(), cross: [] }, { roots, name: "n1-hub", memory: memory() }, day(64))).toMatchObject({ ok: false, reason: expect.stringMatching(/was revoked/) as string });
    expect(hubCertRefusal(x.leaf(), { crls: x.lists(), cross: x.cross() }, { roots, name: "n1-hub", memory: memory() }, day(64))).toMatchObject({ ok: true });
  });
  it("one folder that is gone stops only itself: the others are renewed, every list is signed, and the run says it", () => {
    const x = pki(), gone = tmp();
    x.run("issue", T0, "--name", "a-gone", "--use", "client", "--out", join(gone, "a"));
    const other = tmp();
    x.run("issue", T0, "--name", "n2", "--use", "client", "--out", join(other, "n2"));
    rmSync(gone, { recursive: true });
    expect(() => x.run("renew", day(61))).toThrow(/a-gone was not renewed/);
    expect(certInfo(certDerFromPem(readFileSync(join(other, "n2.pem"), "utf8"))).notAfter.getTime()).toBe(day(151).getTime());
    const p = parseRoots(x.roots());
    expect(hubCertRefusal(x.leaf(), { crls: x.lists(), cross: [] }, { roots: p, name: "n1-hub", memory: new CrlMemory() }, day(62))).toMatchObject({ ok: true });
    expect(() => x.run("revoke", day(62), "--name", "a-gone")).toThrow(/NOT DONE: no new certificate for a-gone/);
    expect(pemBlocks(readFileSync(join(x.ca, "crl.pem"), "utf8"), "X509 CRL")).toHaveLength(1);
  });
  it("two runs at once: the second is refused, so no revocation is written over; a lock a crash left is taken after ten minutes", () => {
    const x = pki(), lock = join(x.ca, "lock");
    expect(existsSync(lock)).toBe(false);
    writeFileSync(lock, "");
    expect(() => x.run("revoke", day(1), "--name", "n1-hub")).toThrow(/another pq-ca run/);
    utimesSync(lock, new Date(Date.now() - 3_600_000), new Date(Date.now() - 3_600_000));
    expect(x.run("renew", day(1))).toMatch(/revocation list no/);
    expect(existsSync(lock)).toBe(false);
  });
  it("a run that stopped half way: a key without its certificate, and a rollover before it was on record, are put right by the next renew", () => {
    const x = pki(), was = x.leaf();
    writeFileSync(join(x.hub, "link-tls-key.pem"), issueEndpoint(makeCa(new Uint8Array(32).fill(3)), { commonName: "x" }).keyPem);
    x.run("renew", day(1));
    expect(x.leaf().equals(was)).toBe(false);
    if (pqTlsCertSupport().ok) expect(() => createSecureContext({ cert: readFileSync(join(x.hub, "link-tls-cert.pem")), key: readFileSync(join(x.hub, "link-tls-key.pem")) })).not.toThrow();
    // The new root's seed was in place, the state was not written yet.
    copyFileSync(join(x.ca, "ca.seed"), join(x.ca, "ca-old.seed"));
    copyFileSync(join(x.ca, "ca.pem"), join(x.ca, "ca-old.pem"));
    writeFileSync(join(x.ca, "ca.seed"), "11".repeat(32));
    expect(x.run("renew", day(2))).toMatch(/revocation list no/);
    expect(readFileSync(join(x.ca, "ca.seed"), "utf8")).toBe(readFileSync(join(x.ca, "ca-old.seed"), "utf8"));
    // On record, but no certificate made under the new root yet: finished by renew, with both roots for the peers.
    const before = readFileSync(join(x.hub, "link-tls-cert.pem"));
    x.run("rollover", day(3));
    writeFileSync(join(x.hub, "link-tls-cert.pem"), before);
    copyFileSync(join(x.ca, "ca-old.pem"), join(x.ca, "roots.pem"));
    x.run("renew", day(4));
    expect(parseRoots(x.roots())).toHaveLength(2);
    expect(certInfo(x.leaf()).issuer).toMatch(/\(gen 2\)$/);
  });
  it.runIf(process.getuid?.() === 0)("a timer run as root leaves the hub's key to the folder's owner, who must read it", () => {
    const x = pki();
    chownSync(x.hub, 1234, 1234);
    x.run("renew", day(61));
    for (const f of ["link-tls-cert.pem", "link-tls-key.pem", "link-tls-crl.pem"]) expect(statSync(join(x.hub, f)).uid, f).toBe(1234);
    expect(statSync(join(x.hub, "link-tls-key.pem")).mode & 0o777).toBe(0o600);
  });
  it("refuses a seed that is not the certificate's, a second certificate of one name, and an odd life", () => {
    const x = pki();
    expect(() => x.run("issue", T0, "--name", "n1-hub", "--use", "server", "--out", join(x.ca, "b"))).toThrow(/already/);
    expect(() => x.run("issue", T0, "--name", "n4", "--use", "server", "--days", "4000", "--out", join(x.ca, "b"))).toThrow(/7 to 397/);
    writeFileSync(join(x.ca, "ca.seed"), "00".repeat(32));
    expect(() => x.run("renew", T0)).toThrow(/not the certificate of ca.seed/);
  });
});
