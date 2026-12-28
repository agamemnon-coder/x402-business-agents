// P06-040: every long-running Purser OS service carries memory, task, file-descriptor and CPU limits.
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { describe, expect, it } from "vitest";

const D = "appliance/mkosi.extra/usr/lib/systemd/system/";
const LONG_RUNNING = ["purser-settingsd", "purser-egress", "purser-egress-fetch", "purser-fetchd", "purser-guard", "purser-tunnel", "purser-browser", "purser-assistant@", "purser-shell", "purser-network", "purser-lock"];

describe("P06-040: resource limits on Purser OS services", () => {
  for (const u of LONG_RUNNING) it(`${u}.service has MemoryMax, TasksMax, LimitNOFILE and CPUQuota`, () => {
    const s = readFileSync(`${D}${u}.service`, "utf8");
    for (const k of ["MemoryMax=", "TasksMax=", "LimitNOFILE=", "CPUQuota="]) expect(s).toContain(k);
  });
});

// P06-017: the units that read the network or untrusted input (the browser's proxy, the update check and install, a
// DisposableVM conversion, the local model, the attestation feed and quotes) carry cgroup v2 limits too, so one hostile
// input cannot take the machine's memory, processes or CPU. Every unit that sets one sets a real value, never infinity.
const H = "appliance/hardening/mkosi.extra/usr/lib/systemd/system/";
const UNTRUSTED_INPUT = [`${D}purser-web-proxy`, `${D}purser-update-check`, `${D}purser-update-install@`, `${H}purser-dispvm-convert@`, `${H}purser-npu-triage@`, `${H}purser-attest-feed`, `${H}purser-attest-quote@`];

describe("P06-017: cgroup v2 limits on the units that take untrusted input", () => {
  for (const u of UNTRUSTED_INPUT) it(`${u.split("/").pop()}.service has MemoryMax and TasksMax`, () => {
    const s = readFileSync(`${u}.service`, "utf8");
    expect(s).toMatch(/^MemoryMax=\d+[MG]$/m);
    expect(s).toMatch(/^TasksMax=\d+$/m);
  });
  it("no unit lifts a limit to infinity", () => {
    for (const dir of [D, H]) for (const f of readdirSync(dir).filter((n) => n.endsWith(".service"))) {
      expect(readFileSync(`${dir}${f}`, "utf8"), f).not.toMatch(/^(MemoryMax|TasksMax|CPUQuota|LimitNOFILE)=(infinity|0)$/m);
    }
  });
});

// P06-017, both images: every unit of ours has a limit on memory and on processes, or a reason here why not. A new unit
// without either stops this test.
const STEP = "one short step at a start or a stop, before or after anyone works: a limit that ends it halfway does more harm than the step can";
const NO_LIMIT: Record<string, string> = {
  "purser-firstboot.service": "the first boot, with the owner in front of it: it makes the disk's keys and the accounts, and must not be ended halfway",
  "purser-health-check.service": "decides whether a new version is kept: ended by a limit, a good version would fall back",
  "purser-boot-check.service": "as purser-health-check",
  "purser-version-floor.service": STEP, "purser-recovery-record.service": STEP, "purser-honey-plant.service": STEP, "purser-tpm-lockout.service": STEP,
  "purser-audit-rules.service": STEP, "purser-boot-splash.service": STEP, "purser-seal-check.service": STEP, "purser-lock-sleep.service": STEP,
  "purser-ram-wipe.service": "overwrites the free memory at a stop: using all of it is what it is for",
  "purser-signin-remove.service": STEP, "purser-vpn-killswitch.service": STEP, "purser-vpn-killswitch-off.service": STEP, "purser-filtered-dns.service": STEP, "purser-filtered-dns-off.service": STEP,
  "purser-vault-seed.service": STEP, "purser-brand-machine.service": STEP, "purser-efi-label.service": STEP, "purser-ws-nft.service": STEP, "purser-radios-off.service": STEP, "purser-lockdown-off.service": STEP, "purser-boot-windows.service": STEP,
  "purser-vt@.service": "one change of screen (chvt)", "purser-vt-back.service": "one change of screen (chvt)", "autovt@tty5.service": "stands in for a sign-in on the gate's own screen and does nothing",
  "purser-update-rollback.service": "bootc turns back to the version before: ended halfway it would leave neither",
  "purser-ask-password-agent.service": "in the initrd, before the disk is open: it asks for the disk's PIN",
  "purser-totp-show.service": "in the initrd, before the disk is open: it shows the boot code", "purser-svn-gate.service": "in the initrd, before the disk is open: ended by a limit, a good version would get no disk",
  "org.freedesktop.FileManager1.service": "not a unit: D-Bus's note that names purser-filemanager1, which has a limit",
};
const files = (dir: string, end: string): string[] => readdirSync(dir).flatMap((n) => { const p = join(dir, n), s = lstatSync(p); return s.isSymbolicLink() ? [] : s.isDirectory() ? files(p, end) : n.endsWith(end) ? [p] : []; });
const UNITS = files("appliance", ".service");

describe("P06-017: every service on the laptop has a limit, or a written reason", () => {
  it("memory and processes, with a real value, for each unit of both images", () => {
    expect(UNITS.length).toBeGreaterThan(100);
    const without: string[] = [];
    for (const f of UNITS) {
      const s = readFileSync(f, "utf8"), mem = /^MemoryMax=(\S+)$/m.exec(s)?.[1], tasks = /^TasksMax=(\S+)$/m.exec(s)?.[1];
      if (mem === undefined && tasks === undefined) { without.push(basename(f)); continue; }
      expect(mem, f).toMatch(/^([1-9]\d*[MG]|[1-9]\d?%|\$\{?\w+\}?)$/); expect(tasks, f).toMatch(/^[1-9]\d*$/);
    }
    expect(without.filter((n) => !NO_LIMIT[n]), "no limit and no reason").toEqual([]);
    expect(Object.keys(NO_LIMIT).filter((n) => !without.includes(n)), "a reason for a unit that is gone or has a limit").toEqual([]);
  });
  it("a unit that stays running is never on the list of reasons, but for the ones in the initrd", () => {
    for (const f of UNITS.filter((x) => NO_LIMIT[basename(x)] && !/initrd|dbus-1/.test(x))) expect(readFileSync(f, "utf8"), f).toMatch(/^Type=oneshot$/m);
  });
  it("the approval, the lock and the gate have a minimum reserved, less than their most, and their slice has it too", () => {
    const W = "appliance/workstation/rootfs/usr/lib/systemd/system/", mb = (v: string) => Number(v.slice(0, -1)) * (v.endsWith("G") ? 1024 : 1);
    for (const [dir, units] of [[D, ["purser-settingsd", "purser-shell", "purser-lock", "purser-browser"]], [W, ["purser-gated", "purser-vault-broker", "purser-key-screen", "purser-vault-prompt"]]] as const) {
      let sum = 0;
      for (const u of units) {
        const s = readFileSync(`${dir}${u}.service`, "utf8"), min = mb(/^MemoryMin=(\S+)$/m.exec(s)![1]!), max = mb(/^MemoryMax=(\S+)$/m.exec(s)![1]!);
        expect(min, u).toBeGreaterThan(0); expect(min, u).toBeLessThan(max); expect(s, u).toMatch(/^CPUWeight=500$/m); expect(s, u).not.toMatch(/^Slice=/m);
        sum += min;
      }
      expect(mb(/^MemoryMin=(\S+)$/m.exec(readFileSync(`${dir}system.slice.d/50-purser-reserve.conf`, "utf8"))![1]!)).toBeGreaterThanOrEqual(sum);
    }
  });
  // systemd's own reader over every limited unit: a value it does not take would be left out in silence on the machine.
  it.skipIf(!existsSync("/usr/bin/systemd-analyze"))("systemd takes every one of these lines", () => {
    const d = mkdtempSync(join(tmpdir(), "limits-"));
    try {
      const names = UNITS.filter((f) => !/dbus-1/.test(f)).map((f, i) => {
        const keys = readFileSync(f, "utf8").split("\n").filter((l) => /^(MemoryMax|MemoryMin|MemoryHigh|TasksMax|CPUQuota|CPUWeight|LimitNOFILE)=/.test(l) && !l.includes("$"));
        const n = join(d, `u${i}.service`); writeFileSync(n, `[Service]\nType=oneshot\nExecStart=/bin/true\n${keys.join("\n")}\n`); return n;
      });
      const r = spawnSync("systemd-analyze", ["verify", "--man=no", ...names], { encoding: "utf8" });
      expect(r.stderr.split("\n").filter((l) => l.includes(d))).toEqual([]);
      writeFileSync(names[0]!, "[Service]\nType=oneshot\nExecStart=/bin/true\nMemoryMax=lots\n");
      expect(spawnSync("systemd-analyze", ["verify", "--man=no", names[0]!], { encoding: "utf8" }).stderr).toMatch(/lots/);
    } finally { rmSync(d, { recursive: true, force: true }); }
  }, 60_000);
});
