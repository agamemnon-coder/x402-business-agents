// A whole update, end to end: a release signed by the release script itself (appliance/scripts/sign-release.sh), staged
// and checked by the image's own programs, with the keys the build installs. Everything in a temporary folder with
// throwaway keys; no disk, no root step (systemd-sysupdate is not run). Every way it can be wrong is refused by name.
// Only OpenSSL is stood in for (3.5 or later has SLH-DSA; the image's own is checked in the image build).
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseSecretKey } from "../scripts/appliance-pq-sign.js";
import { signTimestamp, type Timestamp } from "../appliance/hardening/src/tuf.js";
import type { HybridKeys, PublicHybrid } from "../appliance/shell/src/admin.js";
import { keyPath, RELEASE_FILES, signedFiles } from "../appliance/shell/src/releaseFiles.js";
import { checkRelease, KEYS } from "../appliance/shell/src/updates.js";

const ROOT = join(import.meta.dirname, ".."), V = "2026.12.24.1", EFI = `purser-appliance_${V}.efi`;
const tmp = mkdtempSync(join(tmpdir(), "purser-update-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const repo = join(tmp, "repo"), keys = join(tmp, "keys"), inputs = join(tmp, "inputs"), image = join(tmp, "image"), rel = join(tmp, "release");
const LIB = join(image, "usr/lib/purser"), EXE = join(image, "usr/libexec/purser");
const read = (...p: string[]) => readFileSync(join(...p), "utf8");
const sh = (cmd: string, args: string[], env: Record<string, string> = {}) => { const r = spawnSync(cmd, args, { encoding: "utf8", env: { ...process.env, ...env } }); return { status: r.status, stdout: r.stdout, stderr: r.stderr }; };
const must = (cmd: string, args: string[]) => { const r = sh(cmd, args); if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")}: ${r.stderr}${r.stdout}`); return r; };
const tsx = join(ROOT, "node_modules/.bin/tsx");
const signRelease = (...o: string[]) => sh(join(repo, "appliance/scripts/sign-release.sh"), [rel, join(keys, "release.secret"), ...o]);
const HSS = () => ["--hss", join(keys, "hss.secret"), join(keys, "hss.state"), join(keys, "counter/hss.counter")];
const installKeys = (from = inputs, to = image) => sh(join(ROOT, "appliance/scripts/install-release-keys.sh"), [from, to]);

/** purser-update's two steps on a copy of the release after `change`: stage it, then verify the staged copy. */
function update(change: (dir: string) => void = () => undefined, env: Record<string, string> = {}) {
  const dir = mkdtempSync(join(tmp, "stick-")), stage = mkdtempSync(join(tmp, "stage-"));
  cpSync(rel, dir, { recursive: true });
  change(dir);
  rmSync(join(image, "var"), { recursive: true, force: true });
  return onImage(dir, stage, env);
}
function onImage(dir: string, stage: string, env: Record<string, string> = {}) {
  const e = { PATH: `${join(tmp, "bin")}:${process.env.PATH}`, PURSER_RELEASE_KEY: image + keyPath("slh-dsa-pem"), PURSER_HSS_KEY: image + keyPath("hss"), PURSER_HSS_VERIFY: join(EXE, "purser-hss-verify"), PURSER_UPDATE_FRESHNESS: join(EXE, "purser-update-freshness"), PURSER_OS_RELEASE: join(tmp, "os-release"), PURSER_VERSION_FLOOR: join(tmp, "floor"), PURSER_UPDATE_CONF: join(tmp, "update.conf"), PURSER_ATTEST_KEYS: join(tmp, "none"), ...env };
  const s = sh(join(EXE, "purser-update-stage"), [dir, stage], e);
  return s.status === 0 ? { at: "verify", stage, ...sh(join(EXE, "purser-update-verify"), [stage], e) } : { at: "stage", stage, ...s };
}
const flip = (f: string) => (dir: string) => { const b = readFileSync(join(dir, f)); const at = Math.floor(b.length / 2); b[at] = b[at] === 65 ? 66 : 65; writeFileSync(join(dir, f), b); };
/** The release's own timestamp, signed again by its real keys with something changed. */
const restamp = (over: Partial<Timestamp["signed"]>, o: { slh?: string; hybrid?: string } = {}) => (dir: string) => {
  const signed = { ...(JSON.parse(read(dir, "timestamp.json")) as Timestamp).signed, ...over };
  writeFileSync(join(dir, "timestamp.json"), JSON.stringify(signTimestamp(signed, parseSecretKey(read(keys, o.slh ?? "release.secret")), JSON.parse(read(keys, o.hybrid ?? "timestamp.secret")) as HybridKeys)));
};
const day = (n: number) => `${new Date(Date.now() + n * 86400_000).toISOString().slice(0, 19)}Z`;

beforeAll(async () => {
  for (const d of [join(repo, "appliance/pins"), join(repo, "scripts"), join(keys, "counter"), inputs, LIB, EXE, rel, join(tmp, "bin")]) mkdirSync(d, { recursive: true });
  cpSync(join(ROOT, "appliance/scripts"), join(repo, "appliance/scripts"), { recursive: true });
  cpSync(join(ROOT, "appliance/hardening"), join(repo, "appliance/hardening"), { recursive: true });
  for (const f of ["appliance-pq-sign.ts", "lms-sign.ts"]) cpSync(join(ROOT, "scripts", f), join(repo, "scripts", f));
  for (const f of ["src", "node_modules", "package.json", "tsconfig.json", "appliance/shell", "appliance/mkosi.extra"]) symlinkSync(join(ROOT, f), join(repo, f));
  // The owner's key ceremony (appliance/KEYS.md, part 2), with throwaway keys; the public halves are the pins.
  const pins = join(repo, "appliance/pins"), hardening = join(ROOT, "appliance/hardening/bin/purser-hardening.ts"), pq = join(ROOT, "scripts/appliance-pq-sign.ts");
  must(process.execPath, [pq, "keygen", "--out", join(keys, "release.secret"), "--pub", join(pins, "appliance-release-key.pub")]);
  must(process.execPath, [pq, "keygen", "--out", join(keys, "other.secret"), "--pub", join(keys, "other.pub")]);
  must(tsx, [join(ROOT, "scripts/lms-sign.ts"), "keygen", "--secret", join(keys, "hss.secret"), "--pub", join(pins, "appliance-hss-key.pub"), "--state", join(keys, "hss.state"), "--counter", join(keys, "counter/hss.counter")]);
  must(tsx, [hardening, "timestamp-keygen", "--secret-out", join(keys, "timestamp.secret"), "--public-out", join(pins, "appliance-timestamp-keys.json")]);
  must(tsx, [hardening, "timestamp-keygen", "--secret-out", join(keys, "other-timestamp.secret"), "--public-out", join(keys, "other-timestamp.json")]);
  // What build.sh hands the image, then the image build's own key step.
  for (const f of ["appliance-release-key.pub", "appliance-hss-key.pub"]) cpSync(join(pins, f), join(inputs, f));
  writeFileSync(join(inputs, "appliance-release-key.pem"), must(process.execPath, [pq, "spki", "--key", join(pins, "appliance-release-key.pub")]).stdout);
  cpSync(join(ROOT, "appliance/mkosi.extra/usr/lib/purser/release-files.json"), join(LIB, "release-files.json"));
  cpSync(join(pins, "appliance-timestamp-keys.json"), join(LIB, "appliance-timestamp-keys.json"));
  cpSync(join(ROOT, "appliance/pins/sigstore.json"), join(LIB, "sigstore.json"));
  for (const f of ["purser-update-stage", "purser-update-verify"]) cpSync(join(ROOT, "appliance/mkosi.extra/usr/libexec/purser", f), join(EXE, f));
  // The two programs the image bundles, run as the image runs them (node --jitless): the hardening one by its own script.
  const program = (name: string, cjs: string, args: string) => writeFileSync(join(EXE, name), `#!/bin/sh\nexec "${process.execPath}" --jitless "${cjs}" ${args}\n`, { mode: 0o755 });
  const out = await build({ entryPoints: [join(ROOT, "appliance/shell/bin/purser-hss-verify.ts")], bundle: true, platform: "node", target: "node22", format: "cjs", write: false, logLevel: "silent" });
  writeFileSync(join(tmp, "hss.cjs"), out.outputFiles[0]!.text);
  program("purser-hss-verify", join(tmp, "hss.cjs"), '"$@"');
  mkdirSync(join(repo, "appliance/.inputs/shell/ui"), { recursive: true });
  must(join(repo, "appliance/hardening/scripts/prepare.sh"), [keys, "0"]);
  expect(readFileSync(join(repo, "appliance/.inputs/hardening/appliance-timestamp-keys.json"))).toEqual(readFileSync(join(pins, "appliance-timestamp-keys.json")));
  program("purser-update-freshness", join(repo, "appliance/.inputs/hardening/purser-hardening.cjs"), `freshness "$@" --root "${image}"`);
  writeFileSync(join(tmp, "bin/shim.mjs"), `import { readFileSync } from "node:fs";
import { slh_dsa_sha2_192s as slh } from ${JSON.stringify(join(ROOT, "node_modules/@noble/post-quantum/slh-dsa.js"))};
const a = process.argv.slice(2), opt = (n) => a[a.indexOf(n) + 1];
const der = (f) => Buffer.from(readFileSync(f, "utf8").replace(/-----[^-]+-----/g, "").replace(/\\s+/g, ""), "base64");
if (a[0] === "pkey") { process.stdout.write(der(opt("-in"))); process.exit(0); }
process.exit(a[0] === "pkeyutl" && a.includes("-verify") && slh.verify(readFileSync(opt("-sigfile")), readFileSync(opt("-in")), der(opt("-inkey")).subarray(-48), { context: new TextEncoder().encode(opt("-pkeyopt").replace(/^context-string:/, "")) }) ? 0 : 1);
`);
  writeFileSync(join(tmp, "bin/openssl"), `#!/bin/sh\nexec "${process.execPath}" "${join(tmp, "bin/shim.mjs")}" "$@"\n`, { mode: 0o755 });
  writeFileSync(join(tmp, "os-release"), "IMAGE_VERSION=2026.12.18.1\n");
  // The build's output, then the release script.
  writeFileSync(join(rel, `purser-appliance_${V}.image.json`), JSON.stringify({ schema: "purser.appliance-image/v1", version: V, channel: "stable", source_commit: "0123456789abcdef0123456789abcdef01234567", placeholders: false }));
  writeFileSync(join(rel, EFI), "a stand-in for the signed kernel image\n");
  writeFileSync(join(rel, "SHA256SUMS"), readdirSync(rel).sort().map((f) => `${createHash("sha256").update(readFileSync(join(rel, f))).digest("hex")}  ${f}\n`).join(""));
  const r = signRelease(...HSS(), "--timestamp", join(keys, "timestamp.secret"), "7");
  if (r.status !== 0) throw new Error(r.stderr + r.stdout);
}, 600_000);

describe("an update, from the release script to the staging copy", { timeout: 600_000 }, () => {
  it("the build puts every listed key in the image, and stops without one, with another kind, or with two release keys", () => {
    expect(installKeys()).toMatchObject({ status: 0 });
    const build2 = (change: (inp: string, img: string) => void) => { const d = mkdtempSync(join(tmp, "build-")); const inp = join(d, "in"), img = join(d, "img"); cpSync(inputs, inp, { recursive: true }); cpSync(LIB, join(img, "usr/lib/purser"), { recursive: true }); for (const f of readdirSync(inp)) rmSync(join(img, "usr/lib/purser", f), { force: true }); change(inp, img); return installKeys(inp, img); };
    expect(build2(() => undefined).status).toBe(0);
    expect(build2((i) => rmSync(join(i, "appliance-release-key.pub"))).stderr).toMatch(/REFUSED: the image has no \/usr\/lib\/purser\/appliance-release-key\.pub/);
    expect(build2((_, m) => rmSync(m + keyPath("timestamp"))).stderr).toMatch(/has no \/usr\/lib\/purser\/appliance-timestamp-keys\.json/);
    expect(build2((i) => writeFileSync(join(i, "appliance-hss-key.pub"), "abcdef\n")).stderr).toMatch(/appliance-hss-key\.pub is not of the kind/);
    expect(build2((i) => cpSync(join(keys, "other.pub"), join(i, "appliance-release-key.pub"))).stderr).toMatch(/are different keys/);
    expect(build2((i) => rmSync(join(i, "appliance-hss-key.pub"))).status).toBe(0); // none pinned: allowed, as KEYS.md says
  });

  it("a complete release is accepted, and its timestamp becomes the oldest this machine takes", () => {
    const r = update();
    expect(r, r.stderr).toMatchObject({ at: "verify", status: 0, stdout: `${V}\n` });
    for (const f of RELEASE_FILES.release) expect(existsSync(join(r.stage, f.name)), f.name).toBe(true);
    for (const w of [/ok {4}SLH-DSA/, /ok {4}HSS\/LMS/, /ok {4}every file/, /ok {4}timestamp v7/]) expect(r.stderr).toMatch(w);
    expect(JSON.parse(read(image, "var/lib/purser/update/timestamp.trusted.json"))).toMatchObject({ version: 7 });
    // Now a timestamp with a lower version, signed by the right keys: refused.
    const dir = mkdtempSync(join(tmp, "stick-")); cpSync(rel, dir, { recursive: true }); restamp({ version: 6 })(dir);
    expect(onImage(dir, mkdtempSync(join(tmp, "stage-")))).toMatchObject({ at: "stage", status: 1, stdout: "", stderr: expect.stringMatching(/version 6 is older than 7/) as string });
  });

  it("a missing file is refused and named, before anything is checked", () => {
    for (const f of ["SHA256SUMS", "SHA256SUMS.slh-dsa.sig", "timestamp.json", "SHA256SUMS.hss.sig", EFI]) {
      const r = update((d) => rmSync(join(d, f)));
      expect(r, f).toMatchObject({ at: "stage", status: 1 });
      expect(r.stderr).toContain(`REFUSED: ${f} is missing from the release`);
    }
    expect(update(undefined, { PURSER_ATTEST_KEYS: tmp }).stderr).toMatch(/\*\.purser-attestation is missing/);
    expect(update((d) => writeFileSync(join(d, "SHA256SUMS"), `${read(d, "SHA256SUMS")}${"a".repeat(64)}  ../evil\n`)).stderr).toMatch(/only plain file names/);
  });

  it("the check itself refuses a staging copy without its timestamp, and an image without the freshness program", () => {
    const { stage } = update();
    rmSync(join(stage, "timestamp.json"));
    const env = { PATH: `${join(tmp, "bin")}:${process.env.PATH}`, PURSER_RELEASE_KEY: image + keyPath("slh-dsa-pem"), PURSER_HSS_KEY: image + keyPath("hss"), PURSER_HSS_VERIFY: join(EXE, "purser-hss-verify"), PURSER_OS_RELEASE: join(tmp, "os-release"), PURSER_VERSION_FLOOR: join(tmp, "floor") };
    expect(sh(join(EXE, "purser-update-verify"), [stage], { ...env, PURSER_UPDATE_FRESHNESS: join(EXE, "purser-update-freshness") })).toMatchObject({ status: 1, stderr: expect.stringMatching(/the release has no timestamp\.json/) as string });
    expect(sh(join(EXE, "purser-update-verify"), [stage], { ...env, PURSER_UPDATE_FRESHNESS: join(tmp, "nothing-here") })).toMatchObject({ status: 1, stderr: expect.stringMatching(/this image has no freshness check/) as string });
  });

  it("an expired timestamp, one valid too long, and one by another key are refused", () => {
    expect(update(restamp({ expires: day(-1) })).stderr).toMatch(/timestamp expired/);
    expect(update(restamp({ expires: day(60) })).stderr).toMatch(/more than 31 days away/);
    expect(update(restamp({}, { slh: "other.secret" })).stderr).toMatch(/another key than this image's release key/);
    expect(update(restamp({}, { hybrid: "other-timestamp.secret" })).status).toBe(1);
  });

  it("a damaged record of the last timestamp is refused, never read as none; and no link in another user's folder is followed", () => {
    const f = join(image, "var/lib/purser/update/timestamp.trusted.json"), dir = mkdtempSync(join(tmp, "stick-")); cpSync(rel, dir, { recursive: true }); update();
    for (const t of ["", "{", '{"version":"7"}']) { writeFileSync(f, t); expect(onImage(dir, mkdtempSync(join(tmp, "stage-"))), t).toMatchObject({ status: 1, stderr: expect.stringMatching(/record of the last timestamp is damaged/) as string }); }
    rmSync(f); const victim = join(tmp, "victim"), part = join(image, "var/lib/purser/update-check/freshness.json.part"); writeFileSync(victim, "mine"); mkdirSync(join(part, ".."), { recursive: true }); symlinkSync(victim, part);
    expect(onImage(dir, mkdtempSync(join(tmp, "stage-"))).status).toBe(0); expect(readFileSync(victim, "utf8")).toBe("mine");
  });

  it("a stick nobody signed never gets its large files into memory", () => {
    const r = update(flip("SHA256SUMS.slh-dsa.sig")); expect(r).toMatchObject({ at: "stage", status: 1 }); expect(r.stderr).toMatch(/the image itself was not copied/); expect(existsSync(join(r.stage, EFI))).toBe(false);
    const big = update((d) => writeFileSync(join(d, "SHA256SUMS.hss.sig"), Buffer.alloc((16 << 20) + 1))); expect(big.stderr).toMatch(/larger than any signed file/);
  });

  it("one changed byte, in any file, is refused", () => {
    for (const f of readdirSync(rel)) { const r = update(flip(f)); expect(r.status, f).toBe(1); expect(r.stdout, f).not.toMatch(/^2026/m); expect(r.stderr, f).toMatch(/REFUSED/); }
  });

  it("an image with another release key, or without its timestamp key, refuses the release", () => {
    writeFileSync(join(tmp, "other.pem"), must(process.execPath, [join(ROOT, "scripts/appliance-pq-sign.ts"), "spki", "--key", join(keys, "other.pub")]).stdout);
    expect(update(undefined, { PURSER_RELEASE_KEY: join(tmp, "other.pem") }).stderr).toMatch(/does not verify with this image's release key/);
    const k = image + keyPath("timestamp"), was = readFileSync(k);
    rmSync(k);
    try { expect(update().stderr).toMatch(/REFUSED: a key in this image could not be read/); } finally { writeFileSync(k, was); }
  });

  it("the Updates centre reads the same files with the same keys: all its signature checks hold, and a missing one is named", () => {
    const files = Object.fromEntries(readdirSync(rel).map((f) => [f, readFileSync(join(rel, f))]));
    const keysHere = { slhPub: read(image, KEYS.slh), hssPub: read(image, KEYS.hss), timestampKeys: JSON.parse(read(image, KEYS.timestamp)) as PublicHybrid[], trusted: null, trust: null };
    const c = Object.fromEntries(checkRelease(files, { version: V, current: "2026.12.18.1", floor: "", channel: "stable", prerelease: false, keys: keysHere, now: new Date() }).map((x) => [x.id, x.ok]));
    expect(c).toEqual({ sums: true, slh_dsa: true, hss: true, fresh: true, attestation: false, rollback: true }); // GitHub's own attestation is made at publishing
    expect(signedFiles([...Object.keys(files), "v1.purser-attestation", "other.txt"], true)).toEqual([...RELEASE_FILES.release.map((f) => f.name), "v1.purser-attestation"]);
    expect(() => signedFiles(["SHA256SUMS", "SHA256SUMS.slh-dsa.sig"], false)).toThrow(/no timestamp\.json/);
    expect(() => signedFiles(["SHA256SUMS", "SHA256SUMS.slh-dsa.sig", "timestamp.json"], true)).toThrow(/no SHA256SUMS\.hss\.sig/);
  });

  it("the release script refuses another timestamp key, and says so when a release is not complete", () => {
    rmSync(join(rel, "SHA256SUMS.hss.sig"));
    const wrong = signRelease(...HSS(), "--timestamp", join(keys, "other-timestamp.secret"), "8");
    expect(wrong.status).not.toBe(0);
    expect(wrong.stderr).toMatch(/the timestamp key is not the one in/);
    rmSync(join(rel, "SHA256SUMS.hss.sig")); rmSync(join(rel, "timestamp.json"));
    const none = signRelease(...HSS());
    expect(none.status, none.stderr).toBe(0);
    expect(none.stderr).toMatch(/NOT COMPLETE: every appliance refuses this release/);
    // A timestamp left from another release does not make this one complete.
    writeFileSync(join(rel, "timestamp.json"), JSON.stringify({ signed: { meta: { SHA256SUMS: { sha256: "0".repeat(64) } } } })); rmSync(join(rel, "SHA256SUMS.hss.sig"));
    expect(signRelease(...HSS()).stderr).toMatch(/NOT COMPLETE/);
  });

  it("purser-update stages with purser-update-stage, then verifies, then writes; the build calls the key step", () => {
    const u = read(ROOT, "appliance/mkosi.extra/usr/libexec/purser/purser-update"), at = (s: string) => { const i = u.indexOf(s); expect(i, s).toBeGreaterThan(0); return i; };
    expect(at('purser-update-stage "$src" "$stage" || die')).toBeLessThan(at('purser-update-verify "$stage"'));
    expect(at('purser-update-verify "$stage"')).toBeLessThan(at("systemd-sysupdate --definitions"));
    expect(read(ROOT, "appliance/mkosi.postinst.chroot")).toContain('install-release-keys.sh" "$inputs" ""');
    expect(read(ROOT, "appliance/scripts/build.sh")).toContain('cp "$release_pub" "$INPUTS_DIR/appliance-release-key.pub"');
  });
});
