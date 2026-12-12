// P07-009: the rescue USB's rollback and re-enrol are recovery exceptions too. Each is counted in the machine's TPM
// counter (0x1500100, the one a factory reset counts in) and written to the record on the machine's ESP, so the
// installed system's purser-recovery-check sees them. A TPM that does not count stops the rollback before it changes
// anything: a recovery is never silent.
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const RESCUE = "appliance/hardening/rescue/mkosi.extra/usr/bin/purser-rescue";
const CHECK = "appliance/mkosi.extra/usr/libexec/purser/purser-recovery-record";

function machine(o: { count?: number; incrementFails?: boolean } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "rescue-rec-"));
  const bin = join(dir, "bin"), esp = join(dir, "esp"), nv = join(dir, "nv");
  mkdirSync(bin); mkdirSync(join(esp, "EFI/Linux"), { recursive: true });
  if (o.count !== undefined) writeFileSync(nv, String(o.count));
  const tool = (name: string, body: string) => { writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`); chmodSync(join(bin, name), 0o755); };
  tool("tpm2_nvreadpublic", `[ -z "$1" ] && exit 0; [ -f ${nv} ]`);
  tool("tpm2_nvdefine", `echo 0 > ${nv}`);
  tool("tpm2_nvincrement", o.incrementFails ? "exit 1" : `[ -f ${nv} ] || exit 1; echo $(( $(cat ${nv}) + 1 )) > ${nv}`);
  tool("tpm2_nvread", `n=$(cat ${nv}); for s in 56 48 40 32 24 16 8 0; do printf "\\\\$(printf '%03o' $(( (n >> s) & 255 )))"; done`);
  const os = join(dir, "os-release");
  writeFileSync(os, 'IMAGE_VERSION="45.7"\n');
  const env = { PATH: `${bin}:/usr/bin:/bin`, PURSER_RESCUE_ESP: esp, PURSER_ESP: esp, PURSER_RESCUE_OS_RELEASE: os, PURSER_NOW: "2026-12-11T22:00:00Z" };
  const rescue = (...a: string[]) => spawnSync("bash", [RESCUE, ...a], { env, encoding: "utf8" });
  const check = () => spawnSync("bash", [CHECK, "check"], { env, encoding: "utf8" });
  const slot = (name: string) => writeFileSync(join(esp, "EFI/Linux", name), "");
  return { rescue, check, slot, esp, record: join(esp, "purser/recovery.log") };
}

describe("the rescue USB writes the recovery record (P07-009)", () => {
  it("a rollback is counted and recorded, and the installed system's check agrees", () => {
    const m = machine();
    m.slot("purser-appliance_45.2.efi"); m.slot("purser-appliance_45.10+2-1.efi");
    const r = m.rescue("rollback");
    expect(r.status, r.stderr).toBe(0);
    expect(readdirSync(join(m.esp, "EFI/Linux")).sort()).toEqual(["purser-appliance_45.10+0.efi", "purser-appliance_45.2.efi"]);
    expect(readFileSync(m.record, "utf8")).toBe("2026-12-11T22:00:00Z rescue-rollback version=rescue-45.7 count=1\n");
    expect(m.check().status).toBe(0);
  });

  it("a TPM that does not count stops the rollback before it changes anything", () => {
    const m = machine({ count: 0, incrementFails: true });
    m.slot("purser-appliance_45.2.efi"); m.slot("purser-appliance_45.10+2-1.efi");
    expect(m.rescue("rollback").status).not.toBe(0);
    expect(readdirSync(join(m.esp, "EFI/Linux")).sort()).toEqual(["purser-appliance_45.10+2-1.efi", "purser-appliance_45.2.efi"]);
    expect(existsSync(m.record)).toBe(false);
  });

  it("a refused rollback (nothing to fall back to) is not counted", () => {
    const m = machine();
    m.slot("purser-appliance_45.2.efi");
    expect(m.rescue("rollback").status).toBe(1);
    expect(existsSync(m.record)).toBe(false);
    expect(m.check().status).toBe(0);
  });

  it("re-enrol records itself before it asks for the recovery key", () => {
    const s = readFileSync(RESCUE, "utf8");
    const reEnrol = s.slice(s.indexOf("re-enrol)"));
    expect(reEnrol.indexOf('record rescue-re-enrol')).toBeGreaterThan(-1);
    expect(reEnrol.indexOf('record rescue-re-enrol')).toBeLessThan(reEnrol.indexOf("systemd-cryptenroll"));
  });
});
