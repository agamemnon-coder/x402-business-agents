// P07-009: a factory reset is an explicit exception, never a silent one. On the reset boot the TPM's monotonic counter
// goes up by one and a line is added to the record on the ESP, which the wipe does not touch; every later boot checks
// that the record has a line for each count, so a reset whose line was taken away shows.
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const SCRIPT = "appliance/mkosi.extra/usr/libexec/purser/purser-recovery-record";
const UNIT = "appliance/mkosi.extra/usr/lib/systemd/system/purser-recovery-record.service";
const CHECK_UNIT = "appliance/mkosi.extra/usr/lib/systemd/system/purser-recovery-check.service";

/** A stand-in TPM: tpm2_nvreadpublic, tpm2_nvdefine, tpm2_nvincrement and tpm2_nvread over a file holding the count. */
function machine(o: { defined?: boolean; count?: number; incrementFails?: boolean; tpmDown?: boolean } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "recov-"));
  const bin = join(dir, "bin"), esp = join(dir, "esp"), nv = join(dir, "nv"), calls = join(dir, "calls");
  spawnSync("mkdir", ["-p", bin, esp]);
  if (o.defined ?? true) writeFileSync(nv, String(o.count ?? 0));
  const tool = (name: string, body: string) => { writeFileSync(join(bin, name), `#!/bin/sh\necho "${name} $*" >> ${calls}\n${body}\n`); chmodSync(join(bin, name), 0o755); };
  tool("tpm2_nvreadpublic", o.tpmDown ? "exit 1" : `[ -z "$1" ] && exit 0; [ -f ${nv} ]`);
  tool("tpm2_nvdefine", `echo 0 > ${nv}`);
  tool("tpm2_nvincrement", o.incrementFails ? "exit 1" : `[ -f ${nv} ] || exit 1; echo $(( $(cat ${nv}) + 1 )) > ${nv}`);
  // The TPM answers a counter as 8 bytes, big-endian.
  tool("tpm2_nvread", `n=$(cat ${nv}); for s in 56 48 40 32 24 16 8 0; do printf "\\\\$(printf '%03o' $(( (n >> s) & 255 )))"; done`);
  const os = join(dir, "os-release");
  writeFileSync(os, 'IMAGE_VERSION="2026.12.11.1"\n');
  const run = (...args: string[]) => spawnSync("bash", [SCRIPT, ...args], { env: { PATH: `${bin}:/usr/bin:/bin`, PURSER_ESP: esp, PURSER_OS_RELEASE: os, PURSER_NOW: "2026-12-11T09:00:00Z" }, encoding: "utf8" });
  const record = join(esp, "purser", "recovery.log");
  return { run, record, calls: () => (existsSync(calls) ? readFileSync(calls, "utf8") : ""), nv };
}

describe("the recovery record (P07-009)", () => {
  it("counts a factory reset in the TPM and writes a line with the count to the ESP", () => {
    const m = machine({ count: 2 });
    const r = m.run("factory-reset");
    expect(r.status, r.stderr).toBe(0);
    expect(m.calls()).toMatch(/tpm2_nvincrement -C o 0x1500100/);
    expect(readFileSync(m.record, "utf8")).toBe("2026-12-11T09:00:00Z factory-reset version=2026.12.11.1 count=3\n");
  });

  it("defines the counter the first time, as a TPM counter that only goes up", () => {
    const m = machine({ defined: false });
    expect(m.run("factory-reset").status).toBe(0);
    expect(m.calls()).toMatch(/tpm2_nvdefine -C o -s 8 -a [^\n]*nt=counter[^\n]* 0x1500100/);
    expect(readFileSync(m.record, "utf8")).toMatch(/ count=1\n$/);
  });

  it("refuses a reason it does not know, and writes no line when the TPM does not count", () => {
    const m = machine();
    expect(m.run("because").status).toBe(2);
    const f = machine({ incrementFails: true });
    expect(f.run("factory-reset").status).not.toBe(0);
    expect(existsSync(f.record)).toBe(false);
  });

  it("check: holds while each count has its line, fails when a line was taken away", () => {
    const m = machine();
    expect(m.run("check").status).toBe(0);
    m.run("factory-reset");
    m.run("factory-reset");
    expect(m.run("check").status).toBe(0);
    writeFileSync(m.record, readFileSync(m.record, "utf8").split("\n")[0] + "\n");
    const r = m.run("check");
    expect(r.status).toBe(1);
    expect(r.stdout).toMatch(/2 recovery event\(s\) counted by the TPM, 1 in the record/);
  });

  it("check: a TPM that does not answer is unknown (exit 3), never a pass", () => {
    const r = machine({ count: 2, tpmDown: true }).run("check");
    expect(r.status).toBe(3);
  });

  it("runs on the factory-reset boot only, and the check on every boot", () => {
    const unit = readFileSync(UNIT, "utf8");
    expect(unit).toMatch(/^ConditionKernelCommandLine=systemd\.factory_reset=1$/m);
    expect(unit).toMatch(/^ExecStart=\/usr\/libexec\/purser\/purser-recovery-record factory-reset$/m);
    expect(unit).toMatch(/^PrivateNetwork=yes$/m);
    const check = readFileSync(CHECK_UNIT, "utf8");
    expect(check).toMatch(/^ExecStart=\/usr\/libexec\/purser\/purser-recovery-record check$/m);
    const preset = readFileSync("appliance/mkosi.extra/usr/lib/systemd/system-preset/10-purser.preset", "utf8");
    expect(preset).toMatch(/^enable purser-recovery-record\.service$/m);
    expect(preset).toMatch(/^enable purser-recovery-check\.service$/m);
  });
});
