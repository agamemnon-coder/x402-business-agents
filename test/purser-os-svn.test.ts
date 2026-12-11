// P07-008: anti-rollback state outside the mutable disk. Each release carries a security version (SECURITY_VERSION in
// os-release, from appliance/security-version). Once a version is blessed, the TPM's NV counter 0x1500101 is raised to
// it; a TPM counter only goes up, and the wipe of the disk does not reach it. A slot whose security version is below
// the counter fails the health check, so an old release on trial is never blessed, whatever the disk's floor says.
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const SVN = "appliance/mkosi.extra/usr/libexec/purser/purser-svn";

function machine(o: { counter?: number; svn?: string | null; incrementFails?: boolean; tpmDown?: boolean } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "svn-"));
  const bin = join(dir, "bin"), nv = join(dir, "nv"), calls = join(dir, "calls");
  mkdirSync(bin);
  if (o.counter !== undefined) writeFileSync(nv, String(o.counter));
  const tool = (name: string, body: string) => { writeFileSync(join(bin, name), `#!/bin/sh\necho "${name} $*" >> ${calls}\n${body}\n`); chmodSync(join(bin, name), 0o755); };
  tool("tpm2_nvreadpublic", o.tpmDown ? "exit 1" : `[ -z "$1" ] && exit 0; [ -f ${nv} ]`);
  tool("tpm2_nvdefine", `echo 0 > ${nv}`);
  tool("tpm2_nvincrement", o.incrementFails ? "exit 1" : `echo $(( $(cat ${nv}) + 1 )) > ${nv}`);
  tool("tpm2_nvread", `n=$(cat ${nv}); for s in 56 48 40 32 24 16 8 0; do printf "\\\\$(printf '%03o' $(( (n >> s) & 255 )))"; done`);
  const os = join(dir, "os-release");
  writeFileSync(os, `IMAGE_VERSION=2026.12.11.1\n${o.svn === null ? "" : `SECURITY_VERSION=${o.svn ?? "3"}\n`}`);
  const run = (...a: string[]) => spawnSync("bash", [SVN, ...a], { env: { PATH: `${bin}:/usr/bin:/bin`, PURSER_OS_RELEASE: os }, encoding: "utf8" });
  const counter = () => Number(readFileSync(nv, "utf8"));
  return { run, counter, calls: () => readFileSync(calls, "utf8") };
}

describe("the security version in the TPM (P07-008)", () => {
  it("raise: defines the counter once and raises it to the blessed image's security version, never lowers it", () => {
    const m = machine({ svn: "3" });
    expect(m.run("raise").status).toBe(0);
    expect(m.calls()).toMatch(/tpm2_nvdefine -C o -s 8 -a [^\n]*nt=counter[^\n]* 0x1500101/);
    expect(m.counter()).toBe(3);
    const higher = machine({ counter: 5, svn: "3" });
    expect(higher.run("raise").status).toBe(0);
    expect(higher.counter()).toBe(5);
  });

  it("check: an image at or above the counter passes; one below it fails, with no disk file involved", () => {
    expect(machine({ counter: 3, svn: "3" }).run("check").status).toBe(0);
    expect(machine({ counter: 2, svn: "3" }).run("check").status).toBe(0);
    const r = machine({ counter: 4, svn: "3" }).run("check");
    expect(r.status).toBe(1);
    expect(r.stdout).toMatch(/security version 3 is below 4/);
  });

  it("refuses an image with no security version, or one that is not a small whole number", () => {
    expect(machine({ counter: 1, svn: null }).run("check").status).toBe(1);
    expect(machine({ svn: "3; reboot" }).run("raise").status).not.toBe(0);
    expect(machine({ svn: "99999" }).run("raise").status).not.toBe(0);
  });

  it("check: a TPM that does not answer is unknown (exit 3), never a pass", () => {
    const r = machine({ counter: 9, svn: "3", tpmDown: true }).run("check");
    expect(r.status).toBe(3);
    expect(r.stdout).toMatch(/did not answer/);
  });

  it("a TPM that does not count fails the raise (the boot is still blessed; the journal says so)", () => {
    const m = machine({ counter: 1, svn: "3", incrementFails: true });
    expect(m.run("raise").status).not.toBe(0);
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
    writeFileSync(svn, "four\n");
    expect(spawnSync("bash", ["appliance/scripts/brand-os-release.sh", f, svn]).status).not.toBe(0);
  });
});
