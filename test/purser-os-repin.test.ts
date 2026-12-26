// The base's copy and its pin (appliance/workstation/src/basePin.ts, scripts/repin-base.ts, ROADMAP.md #763;
// .github/workflows/workstation-base-copy.yml). A fake quay.io and a fake ghcr.io answer; no network. Refusals first: bytes that do not hash to their digest, an older image (a rollback), the
// same version under another digest, a token from another host, a single-architecture tag, an image that is not bootc
// or not Fedora 45, a Containerfile naming another base. Then the pin, the diff and the pull request's body, and the
// committed record against the Containerfile.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";
import { BASE_LINE_RE, BasePin, checkAdvance, compareVersions, CopyMissing, diffPackages, parseRpmList, pinRecord, prBody, registry, RepinError, requireCopy, resolveBase, resolveCopy, rewriteContainerfile, type Fetch, type FetchAnswer } from "../appliance/workstation/src/basePin.js";

const WS = join(import.meta.dirname, "..", "appliance", "workstation");
const enc = (o: unknown) => Buffer.from(JSON.stringify(o));
const dig = (b: Uint8Array) => `sha256:${createHash("sha256").update(b).digest("hex")}`;
const PKGS = Array.from({ length: 120 }, (_, i) => `pkg${String(i).padStart(3, "0")}`);

interface Opts { version?: string; bootc?: string; arches?: string[]; tamper?: "manifest" | "config"; single?: boolean; realm?: string; copy?: "none" | "index"; extraPkg?: string; kernel?: string }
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
  // Our copy: ghcr.io, where the tag 45 is the linux/amd64 image itself. `copy: "none"` is a package that is not there.
  const copyServed = new Map<string, Buffer>([["manifests/45", o.copy === "index" ? index : manifest], [`manifests/${dig(manifest)}`, served.get(`manifests/${dig(manifest)}`)!], [`blobs/${dig(cfg)}`, served.get(`blobs/${dig(cfg)}`)!]]);
  const ghcr: Fetch = async (url, init) => {
    const auth = init?.headers?.Authorization ?? null;
    calls.push({ url, auth });
    if (url.startsWith("https://ghcr.io/token?")) return o.copy === "none" ? answer(403, enc({ errors: [{ code: "DENIED" }] })) : answer(200, enc({ token: "ghcr-anon-123" }));
    const m = /^https:\/\/ghcr\.io\/v2\/agamemnon-coder\/fedora-silverblue\/(.+)$/.exec(url);
    if (!m) return answer(404);
    if (auth !== "Bearer ghcr-anon-123") return answer(401, new Uint8Array(), { "www-authenticate": o.realm ?? 'Bearer realm="https://ghcr.io/token",service="ghcr.io",scope="repository:agamemnon-coder/fedora-silverblue:pull"' });
    const b = copyServed.get(m[1]!);
    return b ? answer(200, b) : answer(404, enc({ errors: [{ code: "MANIFEST_UNKNOWN" }] }));
  };
  return { f, ghcr, calls, indexDigest: dig(index), imageDigest: dig(manifest) };
}
const record = (over: Partial<BasePin> = {}): BasePin => BasePin.parse({ image: "ghcr.io/agamemnon-coder/fedora-silverblue:45", copiedFrom: "quay.io/fedora/fedora-silverblue:45", digest: `sha256:${"9".repeat(64)}`, pinnedAt: "2026-12-21", version: "45.20261221.0", linux: "7.3.9-300.fc45.x86_64", ostreeCommit: null, packages: ["kernel-core", "openssl-libs", ...PKGS.slice(1), "gone-pkg"], versions: { "kernel-core": "7.3.9-300.fc45.x86_64", "openssl-libs": "1:3.5.4-2.fc45.x86_64" }, ...over });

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
    expect(() => checkAdvance(record({ digest: same.amd64 }), same)).not.toThrow();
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
    expect(() => rewriteContainerfile("ARG BASE=ghcr.io/agamemnon-coder/fedora-silverblue:45\n", `sha256:${"1".repeat(64)}`, "2026-12-28")).toThrow(RepinError);
    expect(() => rewriteContainerfile("ARG BASE=quay.io/fedora/fedora-silverblue:45@sha256:" + "0".repeat(64) + "\n", `sha256:${"1".repeat(64)}`, "2026-12-28")).toThrow(RepinError);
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

describe("our own copy of the base", () => {
  it("says plainly, with the steps, when the copy is not there or not public; that is not a refusal of bad bytes", async () => {
    const none = fakeQuay({ copy: "none" });
    await expect(resolveCopy(none.ghcr)).rejects.toThrow(CopyMissing);
    await expect(requireCopy(none.ghcr, none.imageDigest)).rejects.toThrow(/does not exist, or is not public[\s\S]*workstation-base-copy\.yml[\s\S]*make the package fedora-silverblue public[\s\S]*repin-base\.ts --write/);
    const other = fakeQuay();
    await expect(requireCopy(other.ghcr, `sha256:${"7".repeat(64)}`)).rejects.toThrow(/has no manifests\/sha256:7777/);
    await expect(requireCopy(other.ghcr, other.imageDigest)).resolves.toBeUndefined();
    const bad = await requireCopy(fakeQuay({ tamper: "manifest" }).ghcr, other.imageDigest).catch((e: unknown) => e);
    expect(bad).toBeInstanceOf(RepinError);
    expect(bad).not.toBeInstanceOf(CopyMissing);
  });
  it("refuses a copy that is not the image itself, whose config was changed, or a token from elsewhere", async () => {
    await expect(resolveCopy(fakeQuay({ copy: "index" }).ghcr)).rejects.toThrow(/image manifest's shape/);
    await expect(resolveCopy(fakeQuay({ tamper: "config" }).ghcr)).rejects.toThrow(/do not hash to the digest/);
    await expect(resolveCopy(fakeQuay({ realm: 'Bearer realm="https://quay.io/v2/auth",service="ghcr.io"' }).ghcr)).rejects.toThrow(/somewhere other than ghcr\.io/);
  });
  it("is the very image Fedora served: the same digest is planned, copied and pinned", async () => {
    const q = fakeQuay();
    const fedora = await resolveBase(q.f), copy = await resolveCopy(q.ghcr);
    expect(copy.amd64).toBe(fedora.amd64);
    expect(copy.amd64).toBe(q.imageDigest);
    expect(pinRecord(copy, "2026-12-28", null)).toEqual(pinRecord(fedora, "2026-12-28", null));
    expect(pinRecord(copy, "2026-12-28", null).digest).toBe(q.imageDigest);
    expect(q.calls.filter((c) => c.url.startsWith("https://ghcr.io/token")).every((c) => c.auth === null)).toBe(true);
  });
});

describe("the workflows: the owner makes the copy, the build uses it only when it is signed", () => {
  const ROOT = join(WS, "..", "..");
  type Step = { name?: string; id?: string; uses?: string; run?: string; if?: string; with?: Record<string, unknown>; env?: Record<string, string> };
  type Wf = { on: Record<string, unknown>; permissions: unknown; jobs: Record<string, { needs?: string; permissions: Record<string, string>; steps: Step[] }> };
  const wf = (f: string) => parseYaml(readFileSync(join(ROOT, ".github/workflows", f), "utf8")) as Wf;
  const copy = wf("workstation-base-copy.yml"), image = wf("workstation-image.yml");
  const step = (j: { steps: Step[] }, name: RegExp) => j.steps.find((s) => name.test(s.name ?? ""))!;

  it("the copy starts by hand only, and refuses another branch and another person", () => {
    expect(Object.keys(copy.on)).toEqual(["workflow_dispatch"]);
    expect(copy.permissions).toEqual({});
    const gate = step(copy.jobs.plan!, /Started by the owner/).run!;
    const sh = (env: Record<string, string>) => spawnSync("bash", ["-e", "-c", gate], { env: { PATH: process.env.PATH!, OWNER: "own", ...env } }).status;
    expect(sh({ GITHUB_REF: "refs/heads/main", WHO: "own" })).toBe(0);
    expect(sh({ GITHUB_REF: "refs/heads/other", WHO: "own" })).toBe(1);
    expect(sh({ GITHUB_REF: "refs/heads/main", WHO: "someone" })).toBe(1);
  });
  it("the job that can write runs none of the repository's code, and every job blocks egress", () => {
    expect(copy.jobs.plan!.permissions).toEqual({ contents: "read" });
    expect(copy.jobs.copy!.permissions).toEqual({ packages: "write", "id-token": "write", attestations: "write" });
    expect(copy.jobs.copy!.needs).toBe("plan");
    // Its last step only writes the next steps for the owner, a command's text among them.
    expect(JSON.stringify(copy.jobs.copy!.steps.filter((s) => s.name !== "What is next"))).not.toMatch(/checkout@|npm |npx |tsx/);
    for (const j of Object.values(copy.jobs)) {
      expect(j.steps[0]!.with!["egress-policy"]).toBe("block");
      for (const s of j.steps) if (s.uses) expect(s.uses).toMatch(/^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/);
    }
    const attest = copy.jobs.copy!.steps.find((s) => s.uses?.startsWith("actions/attest@"))!;
    expect(attest.with).toEqual({ "subject-name": "ghcr.io/agamemnon-coder/fedora-silverblue", "subject-digest": "${{ needs.plan.outputs.digest }}", "push-to-registry": true });
  });

  /** Runs the copy step with a fake skopeo: registries are files, `fail` makes it break in one way. */
  const runCopy = (o: { there?: string; upstream?: string; fail?: "inspect" | "copy" | "swap" }) => {
    const dir = mkdtempSync(join(tmpdir(), "base-copy-"));
    try {
      const upstream = o.upstream ?? "the image";
      const digest = `sha256:${createHash("sha256").update("the image").digest("hex")}`;
      writeFileSync(join(dir, "up"), upstream);
      if (o.there !== undefined) writeFileSync(join(dir, "tag-45.20261228.0"), o.there);
      writeFileSync(join(dir, "skopeo"), `#!/bin/bash
D=${dir}
case "$1" in
inspect) t="\${3##*:}"; ${o.fail === "inspect" ? 'echo "dial tcp: i/o timeout" >&2; exit 1' : `[ -f "$D/tag-$t" ] || { echo "manifest unknown" >&2; exit 1; }; cat "$D/tag-$t"`} ;;
copy) [ "$2" = --preserve-digests ] || exit 9; echo "$3 $4" >> "$D/log"; ${o.fail === "copy" ? "exit 1" : `cp "$D/up" "$D/tag-\${4##*:}"`} ;;
esac
`);
      writeFileSync(join(dir, "sleep"), "#!/bin/bash\n");
      chmodSync(join(dir, "skopeo"), 0o755); chmodSync(join(dir, "sleep"), 0o755);
      const r = spawnSync("bash", ["-e", "-c", step(copy.jobs.copy!, /Copy the image byte for byte/).run!], { encoding: "utf8", env: { PATH: `${dir}:${process.env.PATH}`, RUNNER_TEMP: dir, COPY: "ghcr.io/x/y", VERSION: "45.20261228.0", DIGEST: digest } });
      let log = ""; try { log = readFileSync(join(dir, "log"), "utf8"); } catch { /* nothing was copied */ }
      return { status: r.status, out: r.stdout, log, digest };
    } finally { rmSync(dir, { recursive: true, force: true }); }
  };
  it("copies by digest to the version and to 45, and reads both back", () => {
    const r = runCopy({});
    expect(r.status).toBe(0);
    expect(r.log.trim().split("\n")).toEqual(["45.20261228.0", "45"].map((t) => `docker://quay.io/fedora/fedora-silverblue@${r.digest} docker://ghcr.io/x/y:${t}`));
    expect(runCopy({ there: "the image" }).status).toBe(0);
  });
  it("refuses a version that is here with other bytes, an unclear answer, bytes that changed on the way, a copy that keeps failing", () => {
    const other = runCopy({ there: "another image" });
    expect([other.status, other.log]).toEqual([1, ""]);
    expect(other.out).toMatch(/under the same version: refused/);
    const unclear = runCopy({ fail: "inspect" });
    expect([unclear.status, unclear.log]).toEqual([1, ""]);
    expect(runCopy({ upstream: "changed" }).out).toMatch(/does not hold sha256:/);
    expect(runCopy({ fail: "copy" }).out).toMatch(/could not be copied/);
  });

  it("the image build looks for the copy, checks who signed it, then pulls; it never reaches quay.io", () => {
    const b = image.jobs.build!, at = (re: RegExp) => b.steps.findIndex((s) => re.test(s.name ?? ""));
    expect(b.steps[at(/copy is there/)]!.run).toBe("npx tsx appliance/workstation/scripts/repin-base.ts --require-copy");
    const sig = b.steps[at(/copy is signed/)]!.run!;
    for (const x of ["--bundle-from-oci", '--signer-workflow "$REPO/.github/workflows/workstation-base-copy.yml"', "--source-ref refs/heads/main", "--deny-self-hosted-runners", "oci://ghcr.io/agamemnon-coder/fedora-silverblue@$base"]) expect(sig).toContain(x);
    expect(at(/copy is there/)).toBeLessThan(at(/copy is signed/));
    expect(at(/copy is signed/)).toBeLessThan(at(/Pull the pinned base/));
    expect(at(/Pull the pinned base/)).toBeLessThan(at(/Build the image/));
    for (const i of [at(/copy is there/), at(/copy is signed/)]) expect(b.steps[i]!.if).toBeUndefined();
    expect(String(b.steps[0]!.with!["allowed-endpoints"])).not.toMatch(/quay|amazonaws/);
  });
  it("the signature step stops the build when gh refuses, or when the pin is not our copy", () => {
    const run = step(image.jobs.build!, /copy is signed/).run!;
    const go = (ghExit: number, base = readFileSync(join(WS, "Containerfile"), "utf8")) => {
      const dir = mkdtempSync(join(tmpdir(), "base-sig-"));
      try {
        spawnSync("mkdir", ["-p", join(dir, "appliance/workstation")]);
        writeFileSync(join(dir, "appliance/workstation/Containerfile"), base);
        writeFileSync(join(dir, "gh"), `#!/bin/bash\necho "$*" > ${dir}/args\nexit ${ghExit}\n`); chmodSync(join(dir, "gh"), 0o755);
        const r = spawnSync("bash", ["-e", "-c", run], { cwd: dir, encoding: "utf8", env: { PATH: `${dir}:${process.env.PATH}`, REPO: "o/r" } });
        return { status: r.status, out: r.stdout };
      } finally { rmSync(dir, { recursive: true, force: true }); }
    };
    expect(go(0).status).toBe(0);
    expect(go(1)).toEqual({ status: 1, out: expect.stringMatching(/not signed by workstation-base-copy\.yml/) });
    expect(go(0, "ARG BASE=quay.io/fedora/fedora-silverblue:45@sha256:" + "0".repeat(64) + "\n")).toEqual({ status: 1, out: expect.stringMatching(/does not pin our copy/) });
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
