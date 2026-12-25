// P05-021: what is in RAM when a Purser OS laptop is taken. Hibernation never writes it to a disk, the lid powers off, and
// on every boot the firmware is asked to wipe RAM at the next start, so a reset and a stick find nothing. The script runs
// here on a stand-in efivarfs; whether the ThinkPad's firmware honours the request is the ThinkPad's to confirm.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const USR = "appliance/mkosi.extra/usr", SCRIPT = `${USR}/libexec/purser/purser-ram-wipe`, WS = "appliance/workstation/rootfs/usr";
const NAME = "MemoryOverwriteRequestControl-e20939be-32d4-41be-a150-897f85d49829";
const tmp: string[] = [];
afterAll(() => { for (const d of tmp) rmSync(d, { recursive: true, force: true }); });
/** A firmware's variables: this one's bytes, or none. */
function firmware(bytes?: number[]) {
  const d = mkdtempSync(join(tmpdir(), "efivars-")), f = join(d, NAME); tmp.push(d);
  if (bytes) writeFileSync(f, Buffer.from(bytes));
  const run = (what: string) => { const r = spawnSync("bash", [SCRIPT, what], { encoding: "utf8", env: { PATH: "/usr/bin:/bin", PURSER_EFIVARS: d } }); return { status: r.status, says: r.stdout + r.stderr }; };
  return { run, bytes: () => [...readFileSync(f)] };
}

describe("RAM is wiped at the next start", () => {
  it("sets the bit, keeps the variable's shape, and asks again on a boot after the firmware wiped and took it away", () => {
    const m = firmware([7, 0, 0, 0, 0]);
    expect(m.run("check")).toMatchObject({ status: 1, says: expect.stringMatching(/^FAIL/) });
    expect(m.run("set")).toMatchObject({ status: 0, says: expect.stringMatching(/^ok/) });
    expect(m.bytes()).toEqual([7, 0, 0, 0, 1]);
    expect(m.run("check").status).toBe(0);
    expect(m.run("set").status).toBe(0);
  });
  it("a firmware without it is said to be without it, never as set; a variable that holds nothing is not set", () => {
    expect(firmware().run("set")).toMatchObject({ status: 3, says: expect.stringMatching(/^UNKNOWN/) });
    expect(firmware().run("check").status).toBe(3);
    expect(firmware([7, 0, 0, 0]).run("check").status).toBe(1);
    // Bit 4 alone (the driver-detection bit) is not the wipe.
    expect(firmware([7, 0, 0, 0, 16]).run("check").status).toBe(1);
    expect(firmware([7, 0, 0, 0, 1]).run("off").status).toBe(2);
  });
  it("runs on every boot before anyone signs in, and an unknown firmware does not fail it", () => {
    const unit = readFileSync(`${USR}/lib/systemd/system/purser-ram-wipe.service`, "utf8");
    expect(unit).toMatch(/^ExecStart=\/usr\/libexec\/purser\/purser-ram-wipe set$/m);
    expect(unit).toMatch(/^Before=sysinit\.target/m);
    expect(unit).toMatch(/^SuccessExitStatus=3$/m);
    expect(readFileSync(`${USR}/lib/systemd/system-preset/10-purser.preset`, "utf8")).toMatch(/^enable purser-ram-wipe\.service$/m);
  });
});

describe("no state writes RAM to a disk, and the default for a closed lid is off", () => {
  it("hibernation and every sleep that becomes it are off, on both images", () => {
    for (const usr of [USR, WS]) {
      const conf = readFileSync(`${usr}/lib/systemd/sleep.conf.d/50-purser.conf`, "utf8");
      for (const k of ["AllowHibernation", "AllowSuspendThenHibernate", "AllowHybridSleep"]) expect(conf, usr).toMatch(new RegExp(`^${k}=no$`, "m"));
    }
  });
  it("the lid powers off, freed memory is cleared, and the image takes no swap on disk", () => {
    expect(readFileSync(`${USR}/lib/systemd/logind.conf.d/50-purser.conf`, "utf8")).toMatch(/^HandleLidSwitch=poweroff$/m);
    const conf = readFileSync("appliance/mkosi.conf", "utf8");
    expect(conf).toMatch(/^\s*init_on_free=1$/m);
    expect(conf).toMatch(/swap=absent/);
  });
});
