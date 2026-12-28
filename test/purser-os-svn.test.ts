// P07-008: anti-rollback state outside the mutable disk. Each release carries a security version (SECURITY_VERSION in
// os-release and the initrd, from appliance/security-version). Once a version is blessed, the TPM remembers it in an NV
// index of type "bits", which the TPM only ORs: it never goes down, and the wipe of the disk does not reach it. An image
// whose security version is below it is not blessed, not installed, and, in the initrd, does not get the disk opened,
// also when it was blessed long ago. Refusals first, on tpm2-tools played by shell scripts; then the same on a software
// TPM (swtpm, when it is installed), where the first version of this script (a counter index) failed on its first run.
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const SVN = "appliance/mkosi.extra/usr/libexec/purser/purser-svn";
const has = (c: string) => spawnSync("sh", ["-c", `command -v ${c}`]).status === 0;

/** `held`: the versions blessed so far (undefined: no index; []: defined, never written). */
function machine(o: { held?: number[]; svn?: string | null; setFails?: boolean; setLost?: boolean; readFails?: boolean; tpmDown?: boolean } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "svn-"));
  const bin = join(dir, "bin"), nv = join(dir, "nv"), calls = join(dir, "calls");
  mkdirSync(bin);
  writeFileSync(calls, "");
  if (o.held) writeFileSync(nv, o.held.length ? o.held.reduce((b, v) => b | (1n << BigInt(v - 1)), 0n).toString() : "");
  const tool = (name: string, body: string) => { writeFileSync(join(bin, name), `#!/bin/bash\necho "${name} $*" >> ${calls}\n${body}\n`); chmodSync(join(bin, name), 0o755); };
  tool("tpm2_nvreadpublic", o.tpmDown ? "exit 1" : `[ -z "$1" ] && exit 0; [ -f ${nv} ] || exit 1; [ -s ${nv} ] && echo "friendly: ownerwrite|written" || echo "friendly: ownerwrite"`);
  tool("tpm2_nvdefine", `: > ${nv}`);
  tool("tpm2_nvsetbits", o.setFails ? "exit 1" : o.setLost ? "exit 0" : `echo $(( $(cat ${nv} | grep . || echo 0) | $4 )) > ${nv}`);
  tool("tpm2_nvread", o.readFails ? "exit 1" : `[ -s ${nv} ] || { echo "used before being initialized" >&2; exit 1; }; h=$(printf '%016x' $(cat ${nv})); for i in 0 2 4 6 8 10 12 14; do printf "\\\\x\${h:$i:2}"; done`);
  tool("plymouth", "exit 0");
  const os = join(dir, "os-release"), file = join(dir, "security-version");
  writeFileSync(os, `IMAGE_VERSION=2026.12.11.1\n${o.svn === null ? "" : `SECURITY_VERSION=${o.svn ?? "3"}\n`}`);
  if (o.svn !== null) writeFileSync(file, `${o.svn ?? "3"}\n`);
  const run = (...a: string[]) => spawnSync("bash", [SVN, ...a], { env: { PATH: `${bin}:/usr/bin:/bin`, PURSER_OS_RELEASE: os, PURSER_SVN_FILE: file, PURSER_SVN_GATE_SECONDS: "0" }, encoding: "utf8" });
  const versions = () => { const b = BigInt(readFileSync(nv, "utf8").trim() || "0"); return Array.from({ length: 64 }, (_, i) => i + 1).filter((v) => (BigInt.asUintN(64, b) >> BigInt(v - 1)) & 1n); };
  return { run, versions, calls: () => readFileSync(calls, "utf8") };
}

describe("the security version in the TPM (P07-008)", () => {
  it("raise: defines a bits index once and remembers the blessed image's security version; an older image changes nothing", () => {
    const m = machine({ svn: "3" });
    const r = m.run("raise");
    expect(r.status, r.stderr).toBe(0);
    expect(m.calls()).toMatch(/tpm2_nvdefine -C o -s 8 -a [^\n]*nt=bits[^\n]* 0x1500102/);
    expect(m.versions()).toEqual([3]);
    expect(m.run("raise").status).toBe(0);
    expect(m.calls().match(/tpm2_nvdefine/g)).toHaveLength(1);
    const higher = machine({ held: [2, 5], svn: "3" });
    expect(higher.run("raise").status).toBe(0);
    expect(higher.versions()).toEqual([2, 5]);
    expect(higher.calls()).not.toMatch(/nvsetbits/);
  });

  it("check: an image at or above it passes; one below it fails, with no disk file involved", () => {
    expect(machine({ held: [3], svn: "3" }).run("check").status).toBe(0);
    expect(machine({ held: [2], svn: "3" }).run("check").status).toBe(0);
    expect(machine({ svn: "3" }).run("check").status).toBe(0);
    expect(machine({ held: [], svn: "3" }).run("check").status).toBe(0);
    const r = machine({ held: [1, 4], svn: "3" }).run("check");
    expect(r.status).toBe(1);
    expect(r.stdout).toMatch(/security version 3 is below 4/);
    expect(machine({ held: [64], svn: "63" }).run("check").status).toBe(1);
    expect(machine({ held: [63], svn: "64" }).run("check").status).toBe(0);
  });

  it("refuses an image with no security version, or one that is not a whole number from 1 to 64", () => {
    expect(machine({ held: [1], svn: null }).run("check").status).toBe(1);
    expect(machine({ svn: null }).run("gate").status).toBe(1);
    for (const svn of ["3; reboot", "0", "65", "99999"]) expect(machine({ svn }).run("raise").status).not.toBe(0);
  });

  it("check: a TPM that does not answer, or does not give the bits it holds, is unknown (exit 3), never a pass", () => {
    const r = machine({ held: [9], svn: "3", tpmDown: true }).run("check");
    expect(r.status).toBe(3);
    expect(r.stdout).toMatch(/did not answer/);
    expect(machine({ held: [9], svn: "3", readFails: true }).run("check").status).toBe(3);
  });

  it("held: the number alone, zero when there is none, and no number at all from a TPM that does not answer", () => {
    expect(machine({ held: [2, 5] }).run("held")).toMatchObject({ status: 0, stdout: "5\n" });
    expect(machine().run("held")).toMatchObject({ status: 0, stdout: "0\n" });
    expect(machine({ held: [2], tpmDown: true }).run("held")).toMatchObject({ status: 3, stdout: "" });
  });

  it("a TPM that does not take it fails the raise (the boot is still blessed; the journal says so)", () => {
    expect(machine({ held: [1], svn: "3", setFails: true }).run("raise").status).not.toBe(0);
    expect(machine({ held: [1], svn: "3", setLost: true }).run("raise").status).not.toBe(0);
    expect(machine({ svn: "3", tpmDown: true }).run("raise").status).toBe(3);
  });

  it("allows: a release below it is refused before anything is written; no number, or no TPM, is not a yes", () => {
    const m = machine({ held: [4], svn: "4" });
    expect(m.run("allows", "4").status).toBe(0);
    expect(m.run("allows", "3").status).toBe(1);
    expect(m.run("allows", "").status).toBe(1);
    expect(m.run("allows", "4 5").status).toBe(1);
    expect(machine({ held: [4], tpmDown: true }).run("allows", "5").status).toBe(3);
    const v = readFileSync("appliance/mkosi.extra/usr/libexec/purser/purser-update-verify", "utf8");
    const step = /# 4b\.[\s\S]*?\nfi\n/.exec(v)![0];
    const dir = mkdtempSync(join(tmpdir(), "svn-allows-"));
    try {
      const go = (manifest: object, exit: number) => {
        writeFileSync(join(dir, "purser-appliance_9.9.image.json"), JSON.stringify(manifest));
        writeFileSync(join(dir, "svn"), `#!/bin/bash\n[ "$1" = allows ] && [ "$2" = 4 ] || { echo "FAIL not a security version"; exit 1; }\necho said\nexit ${exit}\n`); chmodSync(join(dir, "svn"), 0o755);
        return spawnSync("bash", ["-euo", "pipefail", "-c", `die() { echo "REFUSED: $*" >&2; exit 1; }\n${step}\necho installed`], { encoding: "utf8", env: { PATH: process.env.PATH!, METADATA: "0", stage: dir, new: "9.9", PURSER_SVN: join(dir, "svn") } });
      };
      expect(go({ security_version: 4 }, 0).stdout).toBe("installed\n");
      expect(go({ security_version: 4 }, 1)).toMatchObject({ status: 1, stdout: "" });
      expect(go({ security_version: 4 }, 3)).toMatchObject({ status: 1, stdout: "" });
      expect(go({}, 0)).toMatchObject({ status: 1, stdout: "" });
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("gate: an image below it stops with a sentence on the splash; one at it, a new machine or a silent TPM goes on", () => {
    const old = machine({ held: [4], svn: "3" });
    expect(old.run("gate").status).toBe(1);
    // Dutch, then English; the splash shows at most 96 characters of a message (purser.script), so each is whole.
    const said = [...old.calls().matchAll(/^plymouth display-message --text=(.*)$/gm)].map((m) => m[1]!);
    expect(said).toEqual([expect.stringMatching(/^Oude versie van Purser OS.*nieuwste versie\.$/), expect.stringMatching(/^Old version of Purser OS.*newest version\.$/)]);
    for (const s of said) expect(s.length, s).toBeLessThanOrEqual(96);
    expect(readFileSync("appliance/mkosi.extra/usr/share/plymouth/themes/purser/purser.script", "utf8")).toContain("text.SubString(0, 96)");
    expect(machine({ held: [3], svn: "3" }).run("gate").status).toBe(0);
    expect(machine({ svn: "3" }).run("gate").status).toBe(0);
    // No TPM: it unseals nothing either; the recovery key is typed.
    expect(machine({ held: [4], svn: "3", tpmDown: true }).run("gate").status).toBe(0);
  });

  it("the gate is in the initrd, before any disk is opened, and its refusal turns the machine off", () => {
    const I = "appliance/hardening/mkosi.initrd.extra/usr/lib/systemd/system";
    const unit = readFileSync(`${I}/purser-svn-gate.service`, "utf8");
    expect(unit).toMatch(/^Before=cryptsetup-pre\.target$/m);
    expect(unit).toMatch(/^FailureAction=poweroff-force$/m);
    expect(unit).toMatch(/^Type=oneshot$/m);
    // The disk's unit requires this one: stopped at the switch to the real system, it would take the open disk with it.
    expect(unit).toMatch(/^IgnoreOnIsolate=yes$/m);
    expect(unit).toMatch(/^ExecStart=\/usr\/libexec\/purser\/purser-svn gate$/m);
    const dropin = readFileSync(`${I}/systemd-cryptsetup@.service.d/50-purser-svn.conf`, "utf8");
    expect(dropin).toMatch(/^Requires=purser-svn-gate\.service$/m);
    expect(dropin).toMatch(/^After=purser-svn-gate\.service$/m);
    expect(readlinkSync(`${I}/cryptsetup-pre.target.wants/purser-svn-gate.service`)).toBe("../purser-svn-gate.service");
    const conf = readFileSync("appliance/mkosi.initrd.conf/mkosi.conf.d/50-hardening.conf", "utf8");
    expect(conf).toMatch(/^\s+%D\/mkosi\.extra\/usr\/libexec\/purser\/purser-svn:\/usr\/libexec\/purser\/purser-svn$/m);
    expect(conf).toMatch(/^\s+%D\/security-version:\/usr\/share\/purser\/security-version$/m);
    for (const p of ["tpm2-tools", "coreutils", "sed"]) expect(conf).toMatch(new RegExp(`^\\s+${p}$`, "m"));
  });

  it("is wired: the image carries SECURITY_VERSION, the floor service raises it, the health check checks it", () => {
    expect(readFileSync("appliance/security-version", "utf8")).toMatch(/^[1-9][0-9]*\n$/);
    expect(readFileSync("appliance/mkosi.postinst.chroot", "utf8")).toMatch(/brand-os-release\.sh" \/usr\/lib\/os-release "\$SRCDIR\/purser\/appliance\/security-version"/);
    expect(readFileSync("appliance/mkosi.extra/usr/lib/systemd/system/purser-version-floor.service", "utf8")).toMatch(/^ExecStart=\/usr\/libexec\/purser\/purser-svn raise$/m);
    expect(readFileSync("appliance/mkosi.extra/usr/libexec/purser/purser-health-check", "utf8")).toMatch(/"\$LIBEXEC\/purser-svn" check/);
    const dir = mkdtempSync(join(tmpdir(), "osrel-"));
    const f = join(dir, "os-release"), svn = join(dir, "sv");
    writeFileSync(f, "NAME=Fedora\nVERSION_ID=45\nIMAGE_VERSION=2026.12.11.1\nSECURITY_VERSION=9\n");
    writeFileSync(svn, "4\n");
    const r = spawnSync("bash", ["appliance/scripts/brand-os-release.sh", f, svn], { encoding: "utf8" });
    expect(r.status, r.stderr).toBe(0);
    expect(readFileSync(f, "utf8").match(/^SECURITY_VERSION=.*$/gm)).toEqual(["SECURITY_VERSION=4"]);
    for (const bad of ["four\n", "65\n"]) { writeFileSync(svn, bad); expect(spawnSync("bash", ["appliance/scripts/brand-os-release.sh", f, svn]).status).not.toBe(0); }
  });

  // The workstation: the same script and the same unit, put in its initrd by a dracut module. dracut's own functions are
  // played by shell functions that copy into a folder, as dracut does; a file that is missing stops the build.
  const WS = "appliance/workstation";
  const INITRD = "appliance/hardening/mkosi.initrd.extra/usr/lib/systemd/system";
  const dracut = (missing = "") => {
    const dir = mkdtempSync(join(tmpdir(), "dracut-")), mod = join(dir, "module"), init = join(dir, "initrd");
    mkdirSync(init);
    cpSync(`${WS}/rootfs/usr/lib/dracut/modules.d/91purser-svn`, mod, { recursive: true });
    cpSync(`${INITRD}/purser-svn-gate.service`, join(mod, "purser-svn-gate.service"));
    cpSync(`${INITRD}/systemd-cryptsetup@.service.d`, join(mod, "systemd-cryptsetup@.service.d"), { recursive: true });
    if (missing.startsWith("module/")) rmSync(join(dir, missing));
    const r = spawnSync("bash", ["-c", `
      inst_multiple() { for t in "$@"; do [ "$t" != "$missing" ] || return 1; mkdir -p "$initdir/usr/bin"; : > "$initdir/usr/bin/$t"; done; }
      inst_libdir_file() { [ "$missing" != tcti ]; }
      put() { [ -e "$1" ] || return 1; mkdir -p "$(dirname "$initdir$2")"; cp "$1" "$initdir$2"; }
      from() { case "$1" in /usr/libexec/*) echo "$root/mkosi.extra$1";; /usr/share/purser/workstation/security-version) echo "$root/security-version";; *) echo "$1";; esac; }
      inst_simple() { put "$(from "$1")" "\${2:-$1}"; }
      inst_script() { inst_simple "$@"; }
      . "$moddir/module-setup.sh"
      check; echo "check $?"; echo "depends $(depends)"; install; echo installed`], { encoding: "utf8", env: { ...process.env, moddir: mod, initdir: init, root: join(process.cwd(), "appliance"), missing } });
    return { r, init, done: () => rmSync(dir, { recursive: true, force: true }) };
  };

  it("workstation: its dracut module puts the gate, the unit and this image's own number in the initrd, before any disk", () => {
    const { r, init, done } = dracut();
    try {
      expect(r.stdout, r.stderr).toBe("check 255\ndepends bash crypt tpm2-tss\ninstalled\n");
      const at = (f: string) => readFileSync(join(init, f), "utf8");
      expect(at("usr/libexec/purser/purser-svn")).toBe(readFileSync(SVN, "utf8"));
      expect(at("usr/share/purser/security-version")).toBe(readFileSync("appliance/security-version", "utf8"));
      expect(at("usr/lib/systemd/system/purser-svn-gate.service")).toMatch(/^Before=cryptsetup-pre\.target$/m);
      expect(at("usr/lib/systemd/system/systemd-cryptsetup@.service.d/50-purser-svn.conf")).toMatch(/^Requires=purser-svn-gate\.service$/m);
      expect(readlinkSync(join(init, "usr/lib/systemd/system/cryptsetup-pre.target.wants/purser-svn-gate.service"))).toBe("../purser-svn-gate.service");
      // Every program the gate calls is in there: a missing one would be a gate that says nothing.
      const calls = [...new Set(readFileSync(SVN, "utf8").match(/\b(tpm2_nvreadpublic|tpm2_nvread|od|tr|sed|tail|sleep|plymouth)\b/g))];
      expect(calls.filter((c) => !existsSync(join(init, "usr/bin", c)))).toEqual([]);
    } finally { done(); }
  });

  it("workstation: a file the gate needs that is not there stops the build, and the Containerfile looks inside the initrd", () => {
    for (const missing of ["tpm2_nvread", "tcti", "module/purser-svn-gate.service", "module/systemd-cryptsetup@.service.d/50-purser-svn.conf"]) {
      const { r, done } = dracut(missing);
      expect(r.status, missing).toBe(1);
      expect(r.stdout, missing).not.toContain("installed");
      done();
    }
    const cf = readFileSync(`${WS}/Containerfile`, "utf8");
    expect(cf).toMatch(/^COPY hardening\/mkosi\.initrd\.extra\/usr\/lib\/systemd\/system\/purser-svn-gate\.service \/usr\/lib\/dracut\/modules\.d\/91purser-svn\/purser-svn-gate\.service$/m);
    expect(cf).toMatch(/dracut --no-hostonly [^;]*--add "ostree purser-svn"/);
    const look = /lsinitrd [\s\S]*?> (\/tmp\/initrd\.list); \\\n\s*(for f in [\s\S]*? done;)/.exec(cf)!;
    const dir = mkdtempSync(join(tmpdir(), "lsinitrd-")), list = join(dir, "list");
    const script = look[2]!.replaceAll("\\\n", "\n").replaceAll(look[1]!, list);
    const names = /for f in (.*?); do/.exec(script)![1]!.split(" ");
    const go = (l: string[]) => { writeFileSync(list, l.join("\n")); return spawnSync("sh", ["-euc", script], { encoding: "utf8" }); };
    try {
      expect(names).toHaveLength(6);
      expect(go(names).status).toBe(0);
      for (const n of names) { const r = go(names.filter((x) => x !== n)); expect(r.status, n).toBe(1); expect(r.stderr).toContain(n); }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it.skipIf(!has("swtpm") || !has("tpm2_nvsetbits"))("on a software TPM: the first raise works, also after other counters; an older image is then refused, and nothing lowers it", () => {
    const dir = mkdtempSync(join(tmpdir(), "svn-swtpm-"));
    try {
      execFileSync("swtpm", ["socket", "--tpm2", "--tpmstate", `dir=${dir}`, "--server", `type=unixio,path=${dir}/s`, "--ctrl", `type=unixio,path=${dir}/s.ctrl`, "--flags", "not-need-init,startup-clear", "--daemon", "--pid", `file=${dir}/pid`]);
      const env = { PATH: process.env.PATH!, TPM2TOOLS_TCTI: `swtpm:path=${dir}/s`, PURSER_OS_RELEASE: join(dir, "os"), PURSER_SVN_FILE: join(dir, "sv"), PURSER_SVN_GATE_SECONDS: "0" };
      const tpm = (...a: string[]) => spawnSync(a[0]!, a.slice(1), { env, encoding: "utf8" });
      const image = (n: number, ...a: string[]) => { writeFileSync(env.PURSER_OS_RELEASE, `SECURITY_VERSION=${n}\n`); writeFileSync(env.PURSER_SVN_FILE, `${n}\n`); return spawnSync("bash", [SVN, ...a], { env, encoding: "utf8" }).status; };
      // Another program's counter, raised a few times: a counter index of ours would start above it.
      tpm("tpm2_nvdefine", "-C", "o", "-s", "8", "-a", "nt=counter|ownerread|ownerwrite|no_da", "0x1500200");
      for (let i = 0; i < 3; i++) expect(tpm("tpm2_nvincrement", "-C", "o", "0x1500200").status).toBe(0);
      expect(image(1, "gate")).toBe(0);
      expect(image(1, "raise")).toBe(0);
      expect(image(1, "check")).toBe(0);
      expect(image(3, "raise")).toBe(0);
      expect([image(3, "gate"), image(3, "check"), image(64, "check")]).toEqual([0, 0, 0]);
      expect([image(1, "gate"), image(1, "check"), image(2, "check"), image(3, "allows", "2")]).toEqual([1, 1, 1, 1]);
      expect(image(1, "raise")).toBe(0);
      expect(image(1, "check")).toBe(1);
      // The TPM itself refuses to put it back: a bits index takes no plain write.
      expect(spawnSync("tpm2_nvwrite", ["-C", "o", "-i", "-", "0x1500102"], { env, input: Buffer.alloc(8) }).status).not.toBe(0);
      expect(image(2, "check")).toBe(1);
      // A cleared TPM remembers nothing, and what was sealed to it is gone as well: the gate lets the machine go on to
      // the recovery key, never a lock-out.
      expect(tpm("tpm2_clear", "-c", "p").status).toBe(0);
      expect([image(1, "gate"), image(1, "held")]).toEqual([0, 0]);
    } finally {
      if (existsSync(join(dir, "pid"))) spawnSync("kill", [readFileSync(join(dir, "pid"), "utf8").trim()]);
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
