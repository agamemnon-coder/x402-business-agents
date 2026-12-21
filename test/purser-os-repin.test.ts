// Re-pin the base by robot (appliance/workstation/src/basePin.ts, scripts/repin-base.ts; ROADMAP.md #763). A fake
// quay.io answers; no network. Refusals first: bytes that do not hash to their digest, an older image (a rollback), the
// same version under another digest, a token from another host, a single-architecture tag, an image that is not bootc
// or not Fedora 45, a Containerfile naming another base. Then the pin, the diff and the pull request's body, and the
// committed record against the Containerfile.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BASE_LINE_RE, BasePin, checkAdvance, compareVersions, diffPackages, parseRpmList, pinRecord, prBody, registry, RepinError, resolveBase, rewriteContainerfile, type Fetch, type FetchAnswer } from "../appliance/workstation/src/basePin.js";

const WS = join(import.meta.dirname, "..", "appliance", "workstation");
const enc = (o: unknown) => Buffer.from(JSON.stringify(o));
const dig = (b: Uint8Array) => `sha256:${createHash("sha256").update(b).digest("hex")}`;
const PKGS = Array.from({ length: 120 }, (_, i) => `pkg${String(i).padStart(3, "0")}`);

interface Opts { version?: string; bootc?: string; arches?: string[]; tamper?: "manifest" | "config"; single?: boolean; realm?: string; extraPkg?: string; kernel?: string }
function fakeQuay(o: Opts = {}) {
  const cfg = enc({ architecture: "amd64", os: "linux", config: { Labels: { "containers.bootc": o.bootc ?? "1", "org.opencontainers.image.version": o.version ?? "45.20261228.0", "ostree.linux": o.kernel ?? "7.3.10-300.fc45.x86_64", "ostree.commit": "a".repeat(64) } },
    history: [{ created_by: "kernel-core-7.3.10-300.fc45.x86_64" }, { created_by: "openssl-libs-1:3.5.4-2.fc45.x86_64" }, { created_by: `${PKGS.length} components` }] });
  const layers = [{ digest: `sha256:${"1".repeat(64)}`, annotations: { "ostree.components": "kernel-core" } }, { digest: `sha256:${"2".repeat(64)}`, annotations: { "ostree.components": "openssl-libs" } },
    { digest: `sha256:${"3".repeat(64)}`, annotations: { "ostree.components": [...PKGS, ...(o.extraPkg ? [o.extraPkg] : [])].join(",") } }];
  const manifest = enc({ schemaVersion: 2, mediaType: "application/vnd.oci.image.manifest.v1+json", config: { digest: dig(cfg), size: cfg.length }, layers });
  const index = o.single ? manifest : enc({ schemaVersion: 2, mediaType: "application/vnd.oci.image.index.v1+json", manifests: (o.arches ?? ["arm64", "amd64"]).map((a, i) => ({ mediaType: "application/vnd.oci.image.manifest.v1+json", digest: a === "amd64" ? dig(manifest) : `sha256:${String(i).repeat(64)}`, size: 100, platform: { architecture: a, os: "linux" } })) });
  const served = new Map<string, Buffer>([["manifests/45", index], [`manifests/${dig(manifest)}`, o.tamper === "manifest" ? Buffer.concat([manifest, Buffer.from(" ")]) : manifest], [`blobs/${dig(cfg)}`, o.tamper === "config" ? Buffer.concat([cfg, Buffer.from(" ")]) : cfg]]);
  const calls: { url: string; auth: string | null }[] = [];
  const answer = (status: number, body: Uint8Array = new Uint8Array(), headers: Record<string, string> = {}): FetchAnswer =>
    ({ status, headers: { get: (n) => headers[n.toLowerCase()] ?? null }, arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) as ArrayBuffer });
  const f: Fetch = async (url, init) => {
    const auth = init?.headers?.Authorization ?? null;
    calls.push({ url, auth });
    if (url.startsWith("https://quay.io/v2/auth?")) return answer(200, enc({ token: "anon-token-123" }));
    const m = /^https:\/\/quay\.io\/v2\/fedora\/fedora-silverblue\/(.+)$/.exec(url);
    if (!m) return answer(404);
    if (auth !== "Bearer anon-token-123") return answer(401, new Uint8Array(), { "www-authenticate": o.realm ?? 'Bearer realm="https://quay.io/v2/auth",service="quay.io"' });
    const b = served.get(m[1]!);
    return b ? answer(200, b) : answer(404);
  };
  return { f, calls, indexDigest: dig(index) };
}
const record = (over: Partial<BasePin> = {}): BasePin => BasePin.parse({ image: "quay.io/fedora/fedora-silverblue:45", digest: `sha256:${"9".repeat(64)}`, amd64: `sha256:${"8".repeat(64)}`, pinnedAt: "2026-12-21", version: "45.20261221.0", linux: "7.3.9-300.fc45.x86_64", ostreeCommit: null, packages: ["kernel-core", "openssl-libs", ...PKGS.slice(1), "gone-pkg"], versions: { "kernel-core": "7.3.9-300.fc45.x86_64", "openssl-libs": "1:3.5.4-2.fc45.x86_64" }, ...over });

describe("re-pin the base: refusals", () => {
  it("refuses a manifest or config whose bytes do not hash to the digest asked for", async () => {
    await expect(resolveBase(fakeQuay({ tamper: "manifest" }).f)).rejects.toThrow(/do not hash to the digest/);
    await expect(resolveBase(fakeQuay({ tamper: "config" }).f)).rejects.toThrow(/do not hash to the digest/);
  });
  it("refuses an older image than the recorded pin (a rollback) and the same version under another digest", async () => {
    const older = await resolveBase(fakeQuay({ version: "45.20261210.0" }).f);
    expect(() => checkAdvance(record(), older)).toThrow(/older than the pinned 45\.20261221\.0.*rollback/);
    const same = await resolveBase(fakeQuay({ version: "45.20261221.0" }).f);
    expect(() => checkAdvance(record(), same)).toThrow(/same version must not change/);
    expect(() => checkAdvance(record({ digest: same.digest }), same)).not.toThrow();
  });
  it("asks for a token only from quay.io, anonymously, and refuses a realm elsewhere", async () => {
    await expect(resolveBase(fakeQuay({ realm: 'Bearer realm="https://evil.example/auth",service="quay.io"' }).f)).rejects.toThrow(/somewhere other than quay\.io/);
    const q = fakeQuay();
    await resolveBase(q.f);
    expect(q.calls.every((c) => c.url.startsWith("https://quay.io/"))).toBe(true);
    expect(q.calls.filter((c) => c.url.includes("/v2/auth")).every((c) => c.auth === null)).toBe(true);
  });
  it("refuses a single-architecture tag, no or two amd64 manifests, a non-bootc image and another Fedora release", async () => {
    await expect(resolveBase(fakeQuay({ single: true }).f)).rejects.toThrow(/not an OCI index/);
    await expect(resolveBase(fakeQuay({ arches: ["arm64"] }).f)).rejects.toThrow(/0 linux\/amd64/);
    await expect(resolveBase(fakeQuay({ arches: ["amd64", "amd64"] }).f)).rejects.toThrow(/2 linux\/amd64/);
    await expect(resolveBase(fakeQuay({ bootc: "0" }).f)).rejects.toThrow(/not say it is a bootc image/);
    await expect(resolveBase(fakeQuay({ version: "46.20270501.0" }).f)).rejects.toThrow(/not Fedora 45/);
  });
  it("rewrites only a Containerfile that names fedora-silverblue:45 by digest", () => {
    expect(() => rewriteContainerfile("ARG BASE=quay.io/evil/image:45@sha256:" + "0".repeat(64) + "\n", `sha256:${"1".repeat(64)}`, "2026-12-28")).toThrow(RepinError);
    expect(() => rewriteContainerfile("ARG BASE=quay.io/fedora/fedora-silverblue:45\n", `sha256:${"1".repeat(64)}`, "2026-12-28")).toThrow(RepinError);
    expect(() => rewriteContainerfile(readFileSync(join(WS, "Containerfile"), "utf8"), "sha256:nothex", "2026-12-28")).toThrow();
  });
  it("refuses an rpm list that is not rpm -qa's shape", () => {
    expect(() => parseRpmList("bash 5.3\n")).toThrow(/not an rpm -qa line/);
    expect(() => parseRpmList("bash\t0:5.3-1.fc45.x86_64\n")).toThrow(/fewer than 100/);
    expect(() => parseRpmList("$(rm -rf /)\t0:1-1.fc45.x86_64\n")).toThrow(/not an rpm -qa line/);
  });
  it("says a pruned digest is gone, not served", async () => {
    const q = fakeQuay();
    expect(await registry(q.f).has(`sha256:${"7".repeat(64)}`)).toBe(false);
  });
});

describe("re-pin the base: the pin, the diff, the body", () => {
  it("resolves the index digest, the amd64 manifest, the version, the kernel and every package", async () => {
    const q = fakeQuay({ extraPkg: "new-pkg" });
    const r = await resolveBase(q.f);
    expect(r.digest).toBe(q.indexDigest);
    expect(r.version).toBe("45.20261228.0");
    expect(r.linux).toBe("7.3.10-300.fc45.x86_64");
    expect(r.packages).toContain("new-pkg");
    expect(r.versions).toEqual({ "kernel-core": "7.3.10-300.fc45.x86_64", "openssl-libs": "1:3.5.4-2.fc45.x86_64" });
    const diff = diffPackages(record(), r);
    expect(diff.added).toEqual(["new-pkg", "pkg000"]);
    expect(diff.removed).toEqual(["gone-pkg"]);
    expect(diff.changed).toEqual([{ name: "kernel-core", from: "7.3.9-300.fc45.x86_64", to: "7.3.10-300.fc45.x86_64" }]);
    const next = pinRecord(r, "2026-12-28", null);
    const body = prBody(record(), next, diff);
    expect(body).toMatch(/45\.20261221\.0 \| 45\.20261228\.0/);
    expect(body).toMatch(/`kernel-core` 7\.3\.9-300\.fc45\.x86_64 → 7\.3\.10-300\.fc45\.x86_64/);
    expect(body).toMatch(/Removed \(1\): `gone-pkg`/);
    expect(body).toMatch(/A person merges; the robot never does/);
  });
  it("takes every version from an rpm -qa list when given (epoch 0 dropped, gpg-pubkey left out)", async () => {
    const r = await resolveBase(fakeQuay().f);
    const text = ["gpg-pubkey\t0:abc-def.none", "kernel-core\t0:7.3.10-300.fc45.x86_64", "openssl-libs\t1:3.5.4-2.fc45.x86_64", ...PKGS.map((p) => `${p}\t0:1.0-1.fc45.noarch`)].join("\n");
    const rec = pinRecord(r, "2026-12-28", parseRpmList(`${text}\n`));
    expect(rec.versions["kernel-core"]).toBe("7.3.10-300.fc45.x86_64");
    expect(rec.versions["openssl-libs"]).toBe("1:3.5.4-2.fc45.x86_64");
    expect(rec.versions["gpg-pubkey"]).toBeUndefined();
    expect(Object.keys(rec.versions)).toHaveLength(PKGS.length + 2);
  });
  it("rewrites the ARG BASE line and the date, nothing else", () => {
    const cf = readFileSync(join(WS, "Containerfile"), "utf8");
    const out = rewriteContainerfile(cf, `sha256:${"ab".repeat(32)}`, "2026-12-28");
    expect(BASE_LINE_RE.exec(out)?.[1]).toBe("ab".repeat(32));
    expect(out).toMatch(/^# Re-pinned 28 Dec 2026 by scripts\/repin-base\.ts/m);
    const changed = out.split("\n").filter((l, i) => l !== cf.split("\n")[i]);
    expect(changed.length).toBeLessThanOrEqual(3);
    expect(out.split("\n")).toHaveLength(cf.split("\n").length);
  });
  it("orders image versions by date, then build", () => {
    expect(compareVersions("45.20261221.0", "45.20261228.0")).toBeLessThan(0);
    expect(compareVersions("45.20261221.2", "45.20261221.10")).toBeLessThan(0);
    expect(compareVersions("45.20261221.0", "45.20261221.0")).toBe(0);
  });
  it("the committed record names the Containerfile's digest", () => {
    const rec = BasePin.parse(JSON.parse(readFileSync(join(WS, "base-pin.json"), "utf8")));
    expect(`sha256:${BASE_LINE_RE.exec(readFileSync(join(WS, "Containerfile"), "utf8"))?.[1]}`).toBe(rec.digest);
    expect(rec.packages.length).toBeGreaterThan(1000);
  });
});
