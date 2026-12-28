// P02-023: the runner's one outbound TLS policy (src/lib/tlsPolicy.ts, src/lib/outboundPolicy.ts), with real
// connections on this machine. Breaks if a call goes out over a certificate that ended, names another host or comes from
// an unknown CA, or over TLS 1.1; if anything is sent after a module switches the checks off while the runner runs; or if
// a pinned certificate is missing from the register, or nobody is told before it ends. A child process makes the calls,
// so its trust store and its switches are its own.
import { spawn } from "node:child_process";
import { createHash, X509Certificate } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { enforceOutboundPolicy } from "../src/lib/outboundPolicy.js";
import { anchorsEnding, tlsSwitchedOff, TRUST_ANCHORS } from "../src/lib/tlsPolicy.js";
import { runnerStartGate, tlsTrustCheck, type GateDeps } from "../src/ops/startGate.js";
import { ecKey, makeCert, type Made } from "./support/x509.js";

const dir = mkdtempSync(join(tmpdir(), "purser-tls-"));
const servers: Server[] = [];
const got: string[] = [];
const urls: Record<string, string> = {};
const DAY = 86_400_000;
const caOf = (cn: string) => makeCert({ subject: { O: "Purser test", CN: cn }, key: ecKey(), ca: true, keyUsage: 0x06 });
const leafOf = (ca: Made, name: string, o: { ended?: boolean } = {}) =>
  makeCert({ subject: { CN: name }, key: ecKey(), issuer: ca, dns: [name], notBefore: new Date(Date.now() - 30 * DAY), notAfter: new Date(Date.now() + (o.ended ? -1 : 30) * DAY) });

beforeAll(async () => {
  const ca = caOf("Test CA"), stranger = caOf("Unknown CA");
  writeFileSync(join(dir, "ca.pem"), ca.pem);
  const serve = async (id: string, c: Made, extra: object = {}) => {
    const s = createServer({ cert: c.pem, key: c.key.export({ type: "pkcs8", format: "pem" }) as string, ...extra }, (req, res) => { got.push(`${id} ${req.headers.authorization ?? ""}`); res.end("paid"); });
    s.on("tlsClientError", () => undefined);
    await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
    servers.push(s);
    urls[id] = `https://localhost:${(s.address() as { port: number }).port}/`;
  };
  await serve("good", leafOf(ca, "localhost"));
  await serve("ended", leafOf(ca, "localhost", { ended: true }));
  await serve("other_name", leafOf(ca, "bank.example"));
  await serve("unknown_ca", leafOf(stranger, "localhost"));
  await serve("tls11", leafOf(ca, "localhost"), { minVersion: "TLSv1", maxVersion: "TLSv1.1", ciphers: "DEFAULT:@SECLEVEL=0" });
  writeFileSync(join(dir, "call.mts"), `
    import tls from "node:tls";
    import { instrumentFetch } from ${JSON.stringify(join(process.cwd(), "src/lib/tlsFailures.ts"))};
    import { enforceOutboundPolicy } from ${JSON.stringify(join(process.cwd(), "src/lib/outboundPolicy.ts"))};
    const log: unknown[] = [];
    instrumentFetch((event, f) => log.push([event, f.reason]));
    enforceOutboundPolicy((event, f) => log.push([event, f.rule]));
    const urls = JSON.parse(process.argv[2]!) as Record<string, string>;
    const out: Record<string, string> = {};
    const call = async (id: string, url: string) => { try { out[id] = await (await fetch(url, { method: "POST", headers: { authorization: "Bearer key" }, body: "{}" })).text(); } catch (e) { out[id] = "refused"; } };
    for (const [id, url] of Object.entries(urls)) await call(id, url);
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0"; // as a library could, while the runner runs
    await call("switched_off", urls.good!);
    await call("switched_off_ended", urls.ended!);
    delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
    tls.DEFAULT_MIN_VERSION = "TLSv1";
    await call("lowered", urls.good!);
    tls.DEFAULT_MIN_VERSION = "TLSv1.2";
    await call("back", urls.good!);
    console.log(JSON.stringify({ out, log }));
  `);
}, 60_000);
afterAll(() => { for (const s of servers) s.close(); rmSync(dir, { recursive: true, force: true }); });

describe("real connections", () => {
  it("a certificate that ended, another name, an unknown CA and TLS 1.1 are refused before the key leaves; the good one passes", async () => {
    const env: NodeJS.ProcessEnv = { ...process.env, NODE_EXTRA_CA_CERTS: join(dir, "ca.pem") };
    for (const k of ["NODE_OPTIONS", "NODE_TLS_REJECT_UNAUTHORIZED", "HTTPS_PROXY", "https_proxy", "NODE_USE_ENV_PROXY"]) delete env[k];
    const { stdout, stderr } = await new Promise<{ stdout: string; stderr: string }>((resolve) => {
      const p = spawn(process.execPath, ["--import", "tsx", join(dir, "call.mts"), JSON.stringify(urls)], { env, cwd: process.cwd() });
      let stdout = "", stderr = "";
      p.stdout.on("data", (d: Buffer) => (stdout += d.toString())); p.stderr.on("data", (d: Buffer) => (stderr += d.toString()));
      p.on("close", () => resolve({ stdout, stderr }));
    });
    expect(stdout, stderr).not.toBe("");
    const r = JSON.parse(stdout.trim().split("\n").at(-1)!) as { out: Record<string, string>; log: [string, string][] };
    expect(r.out).toEqual({ good: "paid", ended: "refused", other_name: "refused", unknown_ca: "refused", tls11: "refused", switched_off: "refused", switched_off_ended: "refused", lowered: "refused", back: "paid" });
    // What the owner's log says of each, and that no server but the good one ever saw the key.
    const reasons = r.log.map(([, why]) => why).join("\n");
    for (const why of ["CERT_HAS_EXPIRED", "ERR_TLS_CERT_ALTNAME_INVALID", "UNABLE_TO_VERIFY_LEAF_SIGNATURE", "certificate checks are switched off", "TLS below 1.2"]) expect(reasons).toContain(why);
    expect(got).toEqual(["good Bearer key", "good Bearer key"]);
  }, 60_000);
});

describe("the switches, asked before every call", () => {
  const node = (env: Record<string, string>, min = "TLSv1.2") => tlsSwitchedOff({ env, tls: { DEFAULT_MIN_VERSION: min, DEFAULT_MAX_VERSION: "TLSv1.3" } });
  it("anything but unset or 1 is off; below 1.2 is off; the usual state is not", () => {
    for (const v of ["0", "", "false", "2"]) expect(node({ NODE_TLS_REJECT_UNAUTHORIZED: v }), v).toMatch(/switched off/);
    for (const v of ["TLSv1", "TLSv1.1"]) expect(node({}, v), v).toMatch(/below 1\.2/);
    expect(node({})).toBeNull();
    expect(node({ NODE_TLS_REJECT_UNAUTHORIZED: "1" }, "TLSv1.3")).toBeNull();
    expect(tlsSwitchedOff({ env: {}, tls: null })).toBeNull(); // not Node: nothing to read
  });
  it("switched off between two hops of a redirect: the second is not made", async () => {
    let off: string | null = null;
    const calls: string[] = [];
    const g = { fetch: (async (u: Parameters<typeof fetch>[0]) => { calls.push(String(u)); off = "off now"; return new Response(null, { status: 302, headers: { location: "https://b.example/" } }); }) as typeof fetch };
    enforceOutboundPolicy(() => undefined, g, () => off);
    await expect(g.fetch("https://a.example/")).rejects.toThrow(/off now/);
    expect(calls).toEqual(["https://a.example/"]);
  });
  it("the start gate refuses the running process's switch and a cipher list at security level 0", () => {
    const deps: GateDeps = { platform: "linux", cwd: "/x", readFile: () => null, exec: () => null, realpath: () => null };
    const gate = (o: { tlsOff?: string | null; now?: Date }) => runnerStartGate({ PURSER_SECRET_STORE: "env" }, deps, { root: "/x", ledger: ":memory:", ...o });
    expect(gate({ tlsOff: "this process allows TLS below 1.2" }).refusals).toEqual(["this process allows TLS below 1.2"]);
    expect(gate({ tlsOff: null }).refusals).toEqual([]);
    for (const sep of ["=", " "]) expect(tlsTrustCheck({ NODE_OPTIONS: `--tls-cipher-list${sep}DEFAULT@SECLEVEL=0` }).refusals.join(), sep).toMatch(/security level 0/);
    expect(gate({ now: new Date("2028-12-01T00:00:00Z") }).warnings.join()).toMatch(/GlobalSign Root CA - R3.*ends on 2029-03-18/);
    expect(gate({ now: new Date("2027-01-01T00:00:00Z") }).warnings).toEqual([]);
  });
});

describe("the certificates this repository pins", () => {
  const pinnedIn = (f: string) => [...readFileSync(f, "utf8").replaceAll("\\n", "\n").matchAll(/-----BEGIN CERTIFICATE-----\n[A-Za-z0-9+/=\n]+-----END CERTIFICATE-----/g)].map((m) => new X509Certificate(m[0]));
  it("each is in the register with its real hash and end, and nothing in the register is gone", () => {
    const files = execFileSync("git", ["grep", "-lI", "BEGIN CERTIFICATE", "--", ".", ":!test", ":!docs"], { encoding: "utf8" }).trim().split("\n");
    const found = files.flatMap((f) => pinnedIn(f).map((c) => ({ file: f, sha256: createHash("sha256").update(c.raw).digest("hex"), ends: new Date(c.validTo).toISOString().slice(0, 10) })));
    const key = (x: { file: string; sha256: string; ends: string }) => `${x.file} ${x.sha256} ${x.ends}`;
    expect(TRUST_ANCHORS.map(key).sort()).toEqual(found.map(key).sort());
  });
  it("is said before one ends, and after", () => {
    expect(anchorsEnding(new Date("2029-03-01T00:00:00Z"), 30)).toEqual([expect.stringMatching(/ends on 2029-03-18 .*no key stops for it/)]);
    expect(anchorsEnding(new Date("2029-04-01T00:00:00Z"), 30)[0]).toMatch(/ended on 2029-03-18/);
    expect(anchorsEnding(new Date("2027-01-01T00:00:00Z"), 183)).toEqual([]);
  });
});
