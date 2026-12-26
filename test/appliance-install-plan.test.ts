// The appliance's install path, where it can be checked without the ThinkPad: no loop device, no root-only step, no
// network. Disks are sparse image files; systemd-repart plans on them with --dry-run (it writes no partition data).
//   1. install.sh's partition plan (lib.sh install_definitions): every new partition has a fixed size, so the free space
//      stays free for the encrypted state partition the first boot makes (mkosi.extra/usr/lib/repart.d), in dual-boot
//      (Windows untouched) and dedicated mode; too little free space is refused before anything is written.
//   2. sign-release.sh and verify-release.sh with the paths KEYS.md and INSTALL.md give (relative ones included):
//      a release verifies; one changed byte, another key, a DEV build and a key inside a git tree are refused.
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const ROOT = process.cwd();
// Whether a tool is on PATH, looked up without a shell.
const has = (cmd: string) => (process.env.PATH ?? "").split(":").some((d) => d && existsSync(join(d, cmd)));
const made: string[] = [];
const temp = (p: string) => { const d = mkdtempSync(join(tmpdir(), p)); made.push(d); return d; };
afterEach(() => { for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true }); });

const GiB = 1024 ** 3;
// No shell command is built (CodeQL js/shell-command-constructed-from-input): every program runs with its arguments as
// an array, and a function of lib.sh through test/support/appliance-lib-call.sh, which sources it and calls the function.
const exec = (file: string, args: string[], cwd = ROOT) => spawnSync(file, args, { cwd, encoding: "utf8", env: process.env });
const libCall = (fn: string, ...args: string[]) => exec(join(ROOT, "test/support/appliance-lib-call.sh"), [fn, ...args]);

interface Planned { type: string; label: string; raw_size: number; activity: string }
function plan(disk: string, defs: string, empty: string): Planned[] {
  const r = spawnSync("systemd-repart", ["--dry-run=yes", "--json=short", `--empty=${empty}`, `--definitions=${defs}`, disk], { encoding: "utf8" });
  expect(r.status, r.stderr).toBe(0);
  return JSON.parse(r.stdout) as Planned[];
}

function write(disk: string, defs: string, empty: string): void {
  const r = spawnSync("systemd-repart", ["--dry-run=no", `--empty=${empty}`, `--definitions=${defs}`, ...(empty === "create" ? ["--size=64G"] : []), disk], { encoding: "utf8" });
  expect(r.status, r.stderr).toBe(0);
}

/** A copy of a definitions folder without CopyBlocks=, Format= and Encrypt=: the same layout, no data written. */
function layoutOnly(defs: string, into: string): string {
  mkdirSync(into, { recursive: true });
  for (const f of readdirSync(defs)) writeFileSync(join(into, f), readFileSync(join(defs, f), "utf8").split("\n").filter((l) => !/^(CopyBlocks|Format|Encrypt|FactoryReset|MakeDirectories)=/.test(l)).join("\n"));
  return into;
}

/** The release's split partitions, as sparse files of the build's sizes (the signature partition is 16 KiB). */
function work(dir: string): string {
  const w = join(dir, "work");
  mkdirSync(w);
  for (const [f, size] of [["esp.raw", GiB], ["usr-x86-64-verity-sig.raw", 16384], ["usr-x86-64-verity.raw", 64 * 1024 ** 2], ["usr-x86-64.raw", 2 * GiB]] as const) {
    writeFileSync(join(w, f), "");
    truncateSync(join(w, f), size);
  }
  return w;
}

function windowsDisk(dir: string, cGiB: number): string {
  const disk = join(dir, "disk.raw");
  writeFileSync(disk, "");
  truncateSync(disk, 64 * GiB);
  const win = join(dir, "windows.d");
  mkdirSync(win);
  // ESP, MSR, C: (basic data), recovery: Windows's own layout; what is left after them is the space C: gave up.
  const parts: [string, string][] = [["esp", "260M"], ["e3c9e316-0b5c-4db8-817d-f92df00215ae", "16M"], ["ebd0a0a2-b9e5-4433-87c0-68b6b72699c7", `${cGiB}G`], ["de94bba4-06d1-4d40-a16a-bfd50179d6ac", "1G"]];
  parts.forEach(([t, s], i) => writeFileSync(join(win, `${i}.conf`), `[Partition]\nType=${t}\nSizeMinBytes=${s}\nSizeMaxBytes=${s}\n`));
  write(disk, win, "force");
  return disk;
}


describe.skipIf(!has("systemd-repart"))("appliance install plan (systemd-repart on image files)", () => {
  it("dual-boot: Windows untouched, the new partitions at their sizes, and room left for the 16 GB state partition", () => {
    const dir = temp("appliance-plan-");
    const disk = windowsDisk(dir, 30);
    const w = work(dir);
    const defs = join(dir, "defs");
    expect(libCall("install_definitions", defs, "dual-boot", "purser-appliance_9", w).status).toBe(0);
    const p = plan(disk, defs, "refuse");
    const sig = p.filter((x) => x.type.startsWith("usr-x86-64-verity-sig"));
    expect(sig.map((x) => x.raw_size)).toEqual([16384, 16384]);
    // Windows's ESP, MSR, C: and recovery: unchanged, same size.
    const esp = p.filter((x) => x.type === "esp");
    expect(esp.find((x) => x.activity === "unchanged")?.raw_size).toBe(260 * 1024 ** 2);
    for (const t of ["e3c9e316-0b5c-4db8-817d-f92df00215ae", "ebd0a0a2-b9e5-4433-87c0-68b6b72699c7", "de94bba4-06d1-4d40-a16a-bfd50179d6ac"]) expect(p.find((x) => x.type === t)?.activity).toBe("unchanged");
    expect(libCall("state_partition_fits", defs, disk, "refuse").status).toBe(0);

    // The first boot, on the installed layout: the state partition takes what is left, at least its 16 GB.
    write(disk, layoutOnly(defs, join(dir, "layout")), "refuse");
    const runtime = layoutOnly(join(ROOT, "appliance/mkosi.extra/usr/lib/repart.d"), join(dir, "runtime"));
    const first = plan(disk, runtime, "refuse");
    const root = first.find((x) => x.type.startsWith("root"));
    expect(root?.activity).toBe("create");
    expect(root!.raw_size).toBeGreaterThanOrEqual(16 * GiB);
    for (const t of ["ebd0a0a2-b9e5-4433-87c0-68b6b72699c7", "esp"]) expect(first.filter((x) => x.type === t).every((x) => x.activity === "unchanged")).toBe(true);
  }, 60_000);

  it("refuses a disk whose free space cannot also hold the state partition (Windows shrunk too little)", () => {
    const dir = temp("appliance-plan-");
    const disk = windowsDisk(dir, 40); // leaves about 22.7 GiB: the appliance's 13.5 GiB fit, its 16 GiB state does not
    const w = work(dir);
    const defs = join(dir, "defs");
    libCall("install_definitions", defs, "dual-boot", "purser-appliance_9", w);
    expect(plan(disk, defs, "refuse").length).toBeGreaterThan(0);
    expect(libCall("state_partition_fits", defs, disk, "refuse").status).toBe(1);
  }, 60_000);

  it("dedicated: the whole disk, the state partition gets the rest", () => {
    const dir = temp("appliance-plan-");
    const disk = join(dir, "disk.raw");
    writeFileSync(disk, "");
    truncateSync(disk, 64 * GiB);
    const w = work(dir);
    const defs = join(dir, "defs");
    libCall("install_definitions", defs, "dedicated", "purser-appliance_9", w);
    expect(existsSync(join(defs, "00-windows-esp.conf"))).toBe(false);
    expect(plan(disk, defs, "force").filter((x) => x.type.startsWith("usr-x86-64-verity-sig")).map((x) => x.raw_size)).toEqual([16384, 16384]);
    write(disk, layoutOnly(defs, join(dir, "layout")), "force");
    const root = plan(disk, layoutOnly(join(ROOT, "appliance/mkosi.extra/usr/lib/repart.d"), join(dir, "runtime")), "refuse").find((x) => x.type.startsWith("root"));
    expect(root!.raw_size).toBeGreaterThan(40 * GiB);
  }, 60_000);
});

/** A stand-in checkout: the appliance scripts, the signing tool, the repository's node_modules, its own pins. */
function checkout(): string {
  const repo = temp("appliance-repo-");
  cpSync(join(ROOT, "appliance/scripts"), join(repo, "appliance/scripts"), { recursive: true });
  mkdirSync(join(repo, "appliance/pins"), { recursive: true });
  mkdirSync(join(repo, "scripts"));
  copyFileSync(join(ROOT, "scripts/appliance-pq-sign.ts"), join(repo, "scripts/appliance-pq-sign.ts"));
  writeFileSync(join(repo, "package.json"), JSON.stringify({ type: "module" }));
  symlinkSync(realpathSync(join(ROOT, "node_modules")), join(repo, "node_modules"));
  return repo;
}

function keygen(repo: string, keysDir: string, pub: string): void {
  const r = spawnSync(process.execPath, ["scripts/appliance-pq-sign.ts", "keygen", "--out", join(keysDir, "appliance-release.secret"), "--pub", pub], { cwd: repo, encoding: "utf8" });
  expect(r.status, r.stderr).toBe(0);
}

function release(dir: string, o: { commit?: string; without?: string; sbomFor?: string } = {}): string {
  const out = join(dir, "mkosi.output");
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "purser-appliance_1.2.image.json"), JSON.stringify({ schema: "purser.appliance-image/v1", version: "1.2", source_commit: o.commit ?? "0123456789abcdef0123456789abcdef01234567", placeholders: false }));
  writeFileSync(join(out, "purser-appliance_1.2.esp.raw"), "esp partition stand-in\n");
  // The whole of a release, as build.sh lists it (P06-044): the image, its UKI, its bill of materials, its cryptography.
  writeFileSync(join(out, "purser-appliance_1.2.raw.zst"), "disk image stand-in\n");
  writeFileSync(join(out, "purser-appliance_1.2.efi"), "UKI stand-in\n");
  writeFileSync(join(out, "purser-appliance_1.2.cdx.json"), JSON.stringify({ bomFormat: "CycloneDX", metadata: { component: { version: o.sbomFor ?? "purser-appliance_1.2" } }, components: [{ name: "kernel-core" }] }));
  writeFileSync(join(out, "purser-appliance_1.2.cbom.json"), "{}\n");
  const sums = exec("sha256sum", readdirSync(out).filter((f) => f !== o.without).sort(), out);
  expect(sums.status).toBe(0);
  writeFileSync(join(out, "SHA256SUMS"), sums.stdout);
  return out;
}

describe.skipIf(!has("jq") || !has("sha256sum"))("appliance release signing and the stick check (sign-release.sh, verify-release.sh)", () => {
  it("signs with the documented relative paths, and the stick check passes; nothing secret is printed", () => {
    const repo = checkout();
    const keys = temp("appliance-keys-");
    keygen(repo, keys, join(repo, "appliance/pins/appliance-release-key.pub"));
    const stick = temp("appliance-stick-");
    release(stick);
    // KEYS.md part 6: run from the ceremony's folder, the key file named relative to it.
    const s = exec(join(repo, "appliance/scripts/sign-release.sh"), [join(stick, "mkosi.output"), "appliance-release.secret"], keys);
    expect(s.status, s.stderr).toBe(0);
    const secret = readFileSync(join(keys, "appliance-release.secret"), "utf8").trim().split(/\s+/)[2]!;
    expect(`${s.stdout}${s.stderr}`).not.toContain(secret);
    // INSTALL.md: the stick checked where it sits, the release named relative to the stick's root.
    const v = exec(join(repo, "appliance/scripts/verify-release.sh"), ["mkosi.output"], stick);
    expect(v.status, v.stderr).toBe(0);
    expect(v.stdout).toMatch(/^release ok: purser-appliance_1\.2 /);
  }, 60_000);

  it("refuses one changed byte, another key's signature, a DEV build, and a key file inside a git working tree", () => {
    const repo = checkout();
    const keys = temp("appliance-keys-");
    keygen(repo, keys, join(repo, "appliance/pins/appliance-release-key.pub"));
    const stick = temp("appliance-stick-");
    const out = release(stick);
    expect(exec(join(repo, "appliance/scripts/sign-release.sh"), [out, join(keys, "appliance-release.secret")]).status).toBe(0);

    writeFileSync(join(out, "purser-appliance_1.2.esp.raw"), "esp partition stand-iN\n");
    const changed = exec(join(repo, "appliance/scripts/verify-release.sh"), [out]);
    expect(changed.status).toBe(1);
    expect(changed.stderr).toMatch(/does not match SHA256SUMS/);

    // Signed by another key than the committed one.
    const other = temp("appliance-other-");
    keygen(repo, other, join(other, "other.pub"));
    const stick2 = temp("appliance-stick-");
    const out2 = release(stick2);
    const wrong = exec(join(repo, "appliance/scripts/sign-release.sh"), [out2, join(other, "appliance-release.secret")]);
    expect(wrong.status).not.toBe(0);
    expect(existsSync(join(out2, "SHA256SUMS.slh-dsa.sig"))).toBe(false);

    // A DEV build is never signed.
    const stick3 = temp("appliance-stick-");
    const out3 = release(stick3, { commit: "0123456789abcdef0123456789abcdef01234567-DEV" });
    const dev = exec(join(repo, "appliance/scripts/sign-release.sh"), [out3, join(keys, "appliance-release.secret")]);
    expect(dev.status).toBe(1);
    expect(dev.stderr).toMatch(/DEV, dirty or placeholder/);

    // A release that leaves its image, UKI, bill of materials or cryptography out of what is signed, or names another
    // image's bill, is never signed (P06-044).
    for (const [o, why] of [[{ without: "purser-appliance_1.2.raw.zst" }, /does not list the disk image/], [{ without: "purser-appliance_1.2.efi" }, /does not list the UKI/], [{ without: "purser-appliance_1.2.cdx.json" }, /does not list the bill of materials/],
      [{ without: "purser-appliance_1.2.cbom.json" }, /does not list the keys and algorithms/], [{ sbomFor: "purser-appliance_1.1" }, /not the bill of materials of purser-appliance_1\.2/]] as const) {
      const part = release(temp("appliance-stick-"), o);
      const r = exec(join(repo, "appliance/scripts/sign-release.sh"), [part, join(keys, "appliance-release.secret")]);
      expect(r.status).toBe(1);
      expect(r.stderr).toMatch(why);
      expect(existsSync(join(part, "SHA256SUMS.slh-dsa.sig"))).toBe(false);
    }

    // A key file inside a git working tree is refused before it is read.
    const tree = temp("appliance-tree-");
    expect(spawnSync("git", ["init", "-q", tree]).status).toBe(0);
    copyFileSync(join(keys, "appliance-release.secret"), join(tree, "appliance-release.secret"));
    chmodSync(join(tree, "appliance-release.secret"), 0o600);
    const inTree = exec(join(repo, "appliance/scripts/sign-release.sh"), [out3, join(tree, "appliance-release.secret")]);
    expect(inTree.status).toBe(1);
    expect(inTree.stderr).toMatch(/inside a git working tree/);
  }, 120_000);
});
