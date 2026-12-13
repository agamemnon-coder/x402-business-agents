// ops/go-live/status.ts: which layers are on, from configuration and public endpoints only. Offline (no network: a
// fetch that throws), with fakes for the endpoints and recorded DNS/HTTPS answers for the domain. It never reads a
// secret: the only environment variable it reads is PURSER_NOTARY_GENESIS, which is not one.
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { applianceComponents, goLiveStatus, parseStatusArgs, PUBLIC_VALUES_FILE, render, type Fetch, type Layer } from "../ops/go-live/status.js";
import { fixtureNet } from "../src/domainCheck/checks.js";
import * as release from "../scripts/pq-release-sign.js";

const ROOT = process.cwd();
const NOW = new Date("2026-12-04T12:00:00Z");
const made: string[] = [];
afterEach(() => { for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true }); });

/** A checkout with only what the status reads: the public values and the appliance's component list. */
function root(values?: Record<string, unknown>): string {
  const r = mkdtempSync(join(tmpdir(), "golive-status-"));
  made.push(r);
  mkdirSync(join(r, "ops/go-live"), { recursive: true });
  const base = JSON.parse(readFileSync(join(ROOT, PUBLIC_VALUES_FILE), "utf8")) as Record<string, unknown>;
  writeFileSync(join(r, PUBLIC_VALUES_FILE), JSON.stringify({ ...base, ...values }));
  cpSync(join(ROOT, "appliance/scripts/check-components.sh"), join(r, "appliance/scripts/check-components.sh"));
  return r;
}

const noNetwork: Fetch = () => { throw new Error("the network was used"); };
const byId = (ls: Layer[]) => Object.fromEntries(ls.map((l) => [l.id, l]));
const KEY_N1 = "0123456789abcdef", KEY_N2 = "fedcba9876543210";
const pinned = { notaries: { N1: { url: "https://notary1.pay.example", key_id: KEY_N1 }, N2: { url: "https://notary2.pay.example", key_id: KEY_N2 }, N3: { key_id: "00112233aabbccdd" } } };

describe("go-live status", () => {
  it("nothing set up: every owner layer is off or staged, and --offline uses no network", async () => {
    const l = byId(await goLiveStatus({ root: root(), offline: true, env: {}, fetch: noNetwork }));
    expect(l["release-signing"]!.state).toBe("off");
    expect(l["code-transparency"]!.state).toBe("staged");
    for (const n of ["notary-N1", "notary-N2", "notary-N3", "notary-genesis", "appliance-image", "secure-boot"]) expect(l[n]!.state, n).toBe("off");
    for (const n of ["payee-cooling", "second-channel", "secure-time"]) expect(l[n]!.state, n).toBe("off");
  });

  it("this checkout's own state, offline (after step 1: the release and code transparency keys committed)", async () => {
    const ls = await goLiveStatus({ root: ROOT, offline: true, env: {}, fetch: noNetwork });
    const l = byId(ls);
    // 13 Dec 2026 (go-live step 1, before v2.0.0): both public keys are committed.
    expect(l["release-signing"]!.state).toBe("on");
    expect(l["code-transparency"]!.state).toBe("on");
    // Every component of appliance/CONTRACT.md is in this checkout: what is left is the owner's key and the first lock.
    expect(l["appliance-image"]!.detail).not.toMatch(/node-linux\/install\.sh|CONTRACT\.md/);
    expect(l["appliance-image"]!.detail).toMatch(/packages\.lock/);
    expect(applianceComponents(ROOT)).toContain("node-linux/install.sh");
    expect(render(ls)).toMatch(/^ON +Code transparency/m);
  });

  it("committed public keys, pinned notaries and the genesis pin: on, or staged where only the network can tell", async () => {
    const r = root(pinned);
    mkdirSync(join(r, "docs/security"), { recursive: true });
    writeFileSync(join(r, release.PUBLIC_KEY_PATH), release.formatPublicKey(release.generateKeyPair(new Uint8Array(72).fill(7)).publicKey));
    mkdirSync(join(r, "docs/transparency/code"), { recursive: true });
    writeFileSync(join(r, "docs/transparency/code/purser-code-transparency.pub.json"), "{}");
    const l = byId(await goLiveStatus({ root: r, offline: true, env: { PURSER_NOTARY_GENESIS: "a".repeat(64) }, fetch: noNetwork }));
    expect(l["release-signing"]!.state).toBe("on");
    expect(l["code-transparency"]!.state).toBe("on");
    expect(l["notary-N1"]!.state).toBe("staged");
    expect(l["notary-N3"]!.state).toBe("on");
    expect(l["notary-genesis"]!.state).toBe("on");
    expect(byId(await goLiveStatus({ root: r, offline: true, env: { PURSER_NOTARY_GENESIS: "not-a-hash" } }))["notary-genesis"]!.state).toBe("wrong");
  });

  it("online with fakes: a notary with the pinned key is on, one with another key is wrong, one down is off; release and manifests read", async () => {
    const r = root(pinned);
    mkdirSync(join(r, "docs/security"), { recursive: true });
    writeFileSync(join(r, release.PUBLIC_KEY_PATH), release.formatPublicKey(release.generateKeyPair(new Uint8Array(72).fill(9)).publicKey));
    mkdirSync(join(r, "docs/transparency/code"), { recursive: true });
    writeFileSync(join(r, "docs/transparency/code/purser-code-transparency.pub.json"), "{}");
    const asked: string[] = [];
    const answer = (status: number, body: unknown) => Promise.resolve({ ok: status === 200, status, json: () => Promise.resolve(body) });
    const fake: Fetch = (url) => {
      asked.push(url);
      if (url === "https://notary1.pay.example/healthz") return answer(200, { ok: true, key_id: KEY_N1, scheme: "ed25519+ml-dsa-65" });
      if (url === "https://notary2.pay.example/healthz") return answer(200, { ok: true, key_id: "1111111111111111" });
      if (url.endsWith("/releases/latest")) return answer(200, { tag_name: "v9.9.9", assets: [{ name: "SHA256SUMS" }] });
      if (url.endsWith("/.well-known/purser-code-manifest.json")) return answer(404, {});
      return Promise.reject(new Error("down"));
    };
    const l = byId(await goLiveStatus({ root: r, offline: false, env: {}, fetch: fake }));
    expect(l["notary-N1"]!.state).toBe("on");
    expect(l["notary-N2"]!.state).toBe("wrong");
    expect(l["release-signing"]!.state).toBe("staged");
    expect(l["release-signing"]!.detail).toMatch(/v9\.9\.9/);
    expect(l["code-transparency"]!.state).toBe("staged");
    // Only GETs of public URLs; nothing else was asked.
    expect(asked.every((u) => u.startsWith("https://"))).toBe(true);
    const down: Fetch = (url) => (url.includes("notary") ? Promise.reject(new Error("timeout")) : answer(404, {}));
    expect(byId(await goLiveStatus({ root: r, offline: false, env: {}, fetch: down }))["notary-N1"]!.state).toBe("off");
  });

  it("public-values.json is data: a malformed file counts as nothing pinned", async () => {
    const r = root();
    writeFileSync(join(r, PUBLIC_VALUES_FILE), JSON.stringify({ schema: "purser.go-live-public-values/v1", repo: "a/b", notaries: { N1: { url: "http://plain.example", key_id: KEY_N1 }, N2: { url: null, key_id: null }, N3: { key_id: null } } }));
    expect(byId(await goLiveStatus({ root: r, offline: true, env: {} }))["notary-N1"]!.state).toBe("off");
  });

  it("the domain, from recorded DNS and HTTPS answers: every record and the Workers' headers", async () => {
    const good = JSON.parse(readFileSync(join(ROOT, "test/fixtures/domain/good.json"), "utf8")) as { http: Record<string, { headers: Record<string, string> }> };
    good.http["https://pay.example/"]!.headers["content-security-policy"] = "default-src 'self'; frame-ancestors 'none'";
    good.http["https://pay.example/"]!.headers["permissions-policy"] = "publickey-credentials-get=(self), camera=(), microphone=(), geolocation=(), payment=(), usb=()";
    good.http["https://app.pay.example/"] = { status: 200, headers: { "strict-transport-security": "max-age=31536000" } } as never;
    const ls = await goLiveStatus({ root: root(), offline: true, env: {}, domain: { name: "pay.example", hosts: ["app.pay.example"], noMail: false, dkimSelectors: ["s1"], net: fixtureNet(good), now: NOW } });
    const l = byId(ls);
    for (const id of ["dnssec", "caa", "mta-sts", "tls-rpt", "dmarc", "spf", "dkim", "hsts", "security-txt"]) expect(l[`domain-${id}`]!.state, id).toBe("on");
    expect(l["domain-null-mx"]!.state).toBe("n/a");
    expect(l["domain-headers-pay.example"]!.state).toBe("on");
    const app = l["domain-headers-app.pay.example"]!;
    expect(app.state).toBe("off");
    expect(app.detail).toMatch(/no Content-Security-Policy/);
    expect(app.detail).toMatch(/no Permissions-Policy/);
    expect(app.detail).toMatch(/includeSubDomains/);

    const bad = JSON.parse(readFileSync(join(ROOT, "test/fixtures/domain/bad.json"), "utf8")) as unknown;
    const b = byId(await goLiveStatus({ root: root(), offline: true, env: {}, domain: { name: "pay.example", hosts: [], noMail: false, dkimSelectors: ["s1"], net: fixtureNet(bad), now: NOW } }));
    expect(["domain-dnssec", "domain-caa", "domain-dmarc"].some((id) => b[id]!.state === "off")).toBe(true);
    // Without a network or a recording, the domain is not checked at all.
    expect(byId(await goLiveStatus({ root: root(), offline: true, env: {}, domain: { name: "pay.example", hosts: [], noMail: true, dkimSelectors: [], net: null } })).domain!.state).toBe("staged");
  });

  it("the command line: refuses unknown arguments; reads no secret from the environment", () => {
    expect(() => parseStatusArgs(["--domian", "x"])).toThrow(/unknown argument/);
    expect(() => parseStatusArgs(["--host", "a.example"])).toThrow(/go with --domain/);
    expect(parseStatusArgs(["--offline", "--domain", "pay.example", "--no-mail", "--host", "app.pay.example"])).toMatchObject({ offline: true, domain: "pay.example", noMail: true, hosts: ["app.pay.example"] });
    // The source reads one variable from the environment, and it is not a secret.
    const src = readFileSync(join(ROOT, "ops/go-live/status.ts"), "utf8");
    expect([...src.matchAll(/process\.env\.([A-Z_]+)/g)].map((m) => m[1])).toEqual(["PURSER_NOTARY_GENESIS"]);
    const r = spawnSync(process.execPath, ["--import", "tsx", "ops/go-live/status.ts", "--offline", "--json", "--domain", "pay.example", "--domain-fixture", "test/fixtures/domain/good.json"], {
      encoding: "utf8", env: { ...process.env, PURSER_CODE_TRANSPARENCY_KEY: "SECRET-SENTINEL-VALUE", PQ_RELEASE_SIGNING_KEY: "SECRET-SENTINEL-VALUE" },
    });
    expect(r.status, r.stderr).toBe(0);
    expect(`${r.stdout}${r.stderr}`).not.toContain("SECRET-SENTINEL-VALUE");
    expect((JSON.parse(r.stdout) as Layer[]).some((x) => x.id === "domain-caa")).toBe(true);
  }, 60_000);
});
