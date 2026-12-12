// P06-024: on Purser OS only signed /usr runs by construction (dm-verity); the writable paths a dropped or downloaded
// file would be run from (/tmp, /var/tmp, /home) are mounted without exec, setuid or device files, and the units that
// do it are enabled by preset. System Flatpaks under /var/lib/flatpak are not on that list (they run, under their own
// signatures and overrides).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const D = "appliance/hardening/mkosi.extra/usr/lib/systemd/system/";
const opts = (unit: string) => /^Options=(.+)$/m.exec(readFileSync(`${D}${unit}`, "utf8"))?.[1]?.split(",") ?? [];

describe("P06-024: no exec on the writable paths", () => {
  it("/tmp keeps systemd's tmpfs options and adds noexec, nosuid and nodev", () => {
    const o = opts("tmp.mount.d/50-purser-noexec.conf");
    for (const x of ["noexec", "nosuid", "nodev", "mode=1777", "strict"]) expect(o).toContain(x);
    expect(o).toContain("size=50%%");
  });
  for (const [unit, where] of [["var-tmp.mount", "/var/tmp"], ["home.mount", "/home"]] as const) {
    it(`${where} is bound onto itself with noexec, nosuid and nodev`, () => {
      const s = readFileSync(`${D}${unit}`, "utf8");
      expect(s).toMatch(new RegExp(`^What=${where}$`, "m"));
      expect(s).toMatch(new RegExp(`^Where=${where}$`, "m"));
      expect(opts(unit).sort()).toEqual(["bind", "nodev", "noexec", "nosuid"]);
    });
  }
  it("the units are enabled by preset, and /var/lib/flatpak is never made noexec", () => {
    const preset = readFileSync("appliance/hardening/mkosi.extra/usr/lib/systemd/system-preset/05-purser-secureblue.preset", "utf8");
    for (const u of ["home.mount", "var-tmp.mount", "tmp.mount"]) expect(preset).toMatch(new RegExp(`^enable ${u.replace(".", "\\.")}$`, "m"));
    expect(readFileSync(`${D}var-tmp.mount`, "utf8") + readFileSync(`${D}home.mount`, "utf8")).not.toContain("/var/lib/flatpak");
  });
});
