// Purser OS Workstation, more hardening (ROADMAP.md P4 756, 794, 795, 943): the kernel modules nothing here needs made
// unloadable, Fedora's unneeded set-uid bits stripped at build, and the health check after each boot (the protections
// running, the kernel's hardening read back, a never-healthy image rolled back to a known-good one for the next
// restart, never a forced restart). Checked without root, bootc or the laptop: the machine is faked; the Containerfile's
// own shell loop runs on a temporary folder.
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  ATTEMPTS, BootHealthState, decide, kernelFrom, kernelReport, KARGS_FILE, loadedModules, MAX_KNOWN_GOOD, MODPROBE_FILE, parseBlockedModules, parseKargsToml, parseSysctlConf,
  readState, remembered, REPORT_ONLY_FILE, REQUIRED_UNITS, runBootHealth, STATE_FILE, SYSCTL_FILE, sysctlPath, unitsFromShow, type HealthInputs, type Machine, type UnitState,
} from "../appliance/workstation/src/bootHealth.js";
import { bootRows, posture, type PostureInputs } from "../appliance/workstation/src/posture.js";
import { KNOWN_SUID, parseSuid, STRIPPED_SUID } from "../appliance/workstation/src/selfAudit.js";
import { SYSTEM_UNITS } from "../appliance/workstation/src/doctor.js";
import { formatHealth } from "../appliance/workstation/src/cli.js";
import { PROGRAMS } from "../appliance/workstation/scripts/bundle.js";
import { biosSettings, onOff, THINK_LMI } from "../appliance/hardening/src/biosSettings.js";
import { SAMPLE_DIGESTS, sampleBootcStatus } from "../appliance/workstation/branding/sampleUpdates.js";

const WS = join(process.cwd(), "appliance/workstation");
const R = (f: string) => readFileSync(join(WS, f), "utf8");
const dirs: string[] = [];
const temp = () => { const d = mkdtempSync(join(tmpdir(), "purser-bh-")); dirs.push(d); return d; };
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

const MODPROBE = R(`rootfs${MODPROBE_FILE}`);
const SYSCTL = R(`rootfs${SYSCTL_FILE}`);
const KARGS = R(`rootfs${KARGS_FILE}`);
const BLOCKED = parseBlockedModules(MODPROBE);

// ---------------------------------------------------------------------------------------------------------------------
describe("the module blocklist: rare, risky modules cannot load; nothing the X1 or Purser uses is on it", () => {
  it("every line is a comment or `install <module> /bin/false` (a plain blacklist would still load by name)", () => {
    const lines = MODPROBE.split("\n").filter((l) => l.trim() && !l.startsWith("#"));
    expect(lines.length).toBe(BLOCKED.length);
    for (const l of lines) expect(l).toMatch(/^install [a-z0-9_]+ \/bin\/false$/);
    expect(MODPROBE).not.toMatch(/^blacklist /m);
    expect(new Set(BLOCKED).size).toBe(BLOCKED.length);
  });
  it("blocks the protocols and drivers with known local root holes", () => {
    for (const m of ["dccp", "sctp", "rds", "tipc", "n_hdlc", "ksmbd", "vivid", "firewire_core", "firewire_ohci", "thunderbolt_net", "cramfs", "hfsplus", "can", "atm", "x25", "ax25"]) expect(BLOCKED, m).toContain(m);
  });
  // What the ThinkPad X1 Carbon Gen 12 (Meteor Lake) and Purser load: the MIPI camera (IPU6, the Visual Sensing
  // Controller, the OV08X40 sensor) and the IR camera (UVC), Wi-Fi 7 and Bluetooth (Intel), USB-C and Thunderbolt 4
  // with docks and displays (typec, UCSI, DisplayPort alt mode, the docks' Ethernet), the GPU, sound, the NPU, the
  // ThinkPad's ACPI, the TPM, the sensors behind the lid, fwupd's ME and SPI reads, the security keys (HID), the vault
  // (KVM, vsock), the VPN, the firewall, toolbox and Podman's bridge, and the filesystems of sticks and Windows.
  const KEEP = ["thunderbolt", "typec", "typec_ucsi", "ucsi_acpi", "typec_displayport", "igc", "r8152", "cdc_ncm", "cdc_ether", "ax88179_178a",
    "intel_ipu6", "intel_ipu6_isys", "ivsc_csi", "ivsc_ace", "mei_vsc", "mei_vsc_hw", "ov08x40", "uvcvideo", "videodev", "v4l2loopback",
    "iwlwifi", "iwlmvm", "iwlmld", "cfg80211", "mac80211", "bluetooth", "btusb", "btintel", "rfkill",
    "i915", "xe", "drm_display_helper", "snd_sof_pci_intel_mtl", "snd_hda_intel", "snd_soc_dmic", "intel_vpu", "thinkpad_acpi", "tpm_crb", "tpm_tis",
    "intel_ishtp", "intel_ish_ipc", "hid_sensor_hub", "mei", "mei_me", "spi_intel_pci", "intel_vsec", "hid", "usbhid", "hid_generic", "hidraw",
    "usb_storage", "uas", "ntfs3", "exfat", "vfat", "fat", "udf", "isofs", "squashfs", "erofs", "fuse", "overlay", "btrfs", "ext4", "xfs", "dm_crypt",
    "kvm", "kvm_intel", "vhost_vsock", "vsock", "vhost_net", "tun", "tap", "wireguard", "nf_tables", "llc", "stp", "bridge", "veth", "nfc"];
  it("never blocks what the X1's camera, IR sign-in, Wi-Fi, Bluetooth, docks, USB-C displays, fwupd, the vault or the owner's disks need", () => {
    for (const m of KEEP) expect(BLOCKED, m).not.toContain(m);
  });
  // Where a kernel is installed (the laptop, a Fedora machine), its modules.dep: nothing above may depend on a blocked
  // module, at any depth (an `install … /bin/false` refuses a dependency too). Absent here, so skipped in CI.
  const depFile = (() => { for (const root of ["/usr/lib/modules", "/lib/modules"]) { try { for (const k of readdirSync(root)) { const f = join(root, k, "modules.dep"); if (existsSync(f)) return f; } } catch { /* none */ } } return null; })();
  it.skipIf(depFile === null)("on an installed kernel, no needed module depends on a blocked one, at any depth", () => {
    const deps = new Map<string, string[]>();
    const name = (path: string) => path.split("/").pop()!.replace(/\.ko(\.[a-z]+)?$/, "").replace(/-/g, "_");
    for (const line of readFileSync(depFile!, "utf8").split("\n")) { const [mod, rest] = line.split(":"); if (mod && rest !== undefined) deps.set(name(mod), rest.trim().split(/\s+/).filter(Boolean).map(name)); }
    const blocked = new Set(BLOCKED);
    for (const m of KEEP.filter((k) => deps.has(k))) {
      const seen = new Set<string>(), todo = [m];
      while (todo.length) { const x = todo.pop()!; if (seen.has(x)) continue; seen.add(x); todo.push(...(deps.get(x) ?? [])); }
      expect([...seen].filter((x) => blocked.has(x)), m).toEqual([]);
    }
  });
  it("the image refuses to build without it", () => {
    expect(R("Containerfile")).toMatch(/grep -Eq '\^install dccp \/bin\/false\$' \/usr\/lib\/modprobe\.d\/90-purser-workstation\.conf \|\| \{ echo "the module blocklist is not in the image" >&2; exit 1; \}/);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("fewer set-uid programs: stripped at build, kept where the desktop needs them, reported if they come back", () => {
  const LIST = R("rootfs/usr/lib/purser/workstation/suid-strip.list");
  const listed = LIST.split("\n").filter((l) => l.trim() && !l.startsWith("#"));
  it("the image's list is exactly STRIPPED_SUID, each a set-uid program Fedora ships", () => {
    expect([...listed].sort()).toEqual([...STRIPPED_SUID].sort());
    for (const p of listed) expect(KNOWN_SUID.has(p), p).toBe(true);
  });
  it("never strips what login, the lock screen, polkit, Flatpak, toolbox, run0 or sudo need", () => {
    for (const p of ["/usr/bin/passwd", "/usr/bin/su", "/usr/bin/sudo", "/usr/bin/pkexec", "/usr/bin/mount", "/usr/bin/umount", "/usr/bin/fusermount", "/usr/bin/fusermount3", "/usr/sbin/unix_chkpwd",
      "/usr/lib/polkit-1/polkit-agent-helper-1", "/usr/libexec/polkit-1/polkit-agent-helper-1", "/usr/libexec/dbus-1/dbus-daemon-launch-helper", "/usr/bin/newuidmap", "/usr/bin/newgidmap", "/usr/libexec/utempter/utempter", "/usr/sbin/grub2-set-bootflag"]) expect(STRIPPED_SUID.has(p), p).toBe(false);
  });
  it("nothing of Purser's runs a stripped program: no unit, script, PAM line or spawn names one", () => {
    const files = (d: string): string[] => readdirSync(join(WS, d), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(d, e.name)) : /\.(svg|png|jpg|woff2?)$/.test(e.name) || e.name === "suid-strip.list" ? [] : [join(d, e.name)]));
    // selfAudit.ts names them as data (the list it reports against), never runs them.
    const texts = [...files("rootfs"), ...files("src"), ...files("bin"), "Containerfile"].filter((f) => f !== "src/selfAudit.ts").map((f) => [f, R(f)] as const);
    for (const path of STRIPPED_SUID) {
      const p = path.replace(/[\\.]/g, "\\$&"), b = path.split("/").pop()!.replace(/[\\.]/g, "\\$&");
      // In code, a spawn of it; in a script, a unit or PAM, a line that starts with it (or exec, run0, sudo before it).
      const code = new RegExp(`(spawnSync|spawn|execFile|execFileSync|run)\\(\\s*"(${p}|${b})"`);
      const shell = new RegExp(`^\\s*(Exec\\w*=-?|exec\\s+|run0\\s+|sudo\\s+)?(${p}|${b})(\\s|$)|pam_timestamp|consolehelper`, "m");
      expect(shell.test(`ExecStart=${path} --x`) && shell.test(`  run0 ${path.split("/").pop()} owner`) && code.test(`spawnSync("${path}", [])`), path).toBe(true);
      for (const [f, t] of texts) expect((/\.(ts|js|mjs)$/.test(f) ? code : shell).test(t), `${f} runs ${path}`).toBe(false);
    }
  });
  it("the self-audit calls a stripped program found set-uid again unexpected, the kept ones expected", () => {
    const r = parseSuid("4755 root root /usr/bin/chfn\n4755 root root /usr/bin/passwd\n2755 root tty /usr/bin/write");
    expect(r.ok && r.data.map((x) => [x.path, x.expected])).toEqual([["/usr/bin/chfn", false], ["/usr/bin/passwd", true], ["/usr/bin/write", false]]);
  });

  // The Containerfile's own loop, run on a temporary root: the list's paths rewritten under it.
  const loop = /(while IFS= read -r f; do .*? done < )\/usr\/lib\/purser\/workstation\/suid-strip\.list;/s.exec(R("Containerfile"));
  const runLoop = (root: string, list: string, prelude = "") => spawnSync("bash", ["-c", `set -eu; ${prelude}\n${loop![1]!.replace(/\\\n/g, "\n")}${list}`], { encoding: "utf8" });
  it("the build strips each listed file there, skips one the base lacks, leaves the rest alone", () => {
    expect(loop).not.toBeNull();
    const d = temp();
    mkdirSync(join(d, "bin"));
    for (const f of ["chfn", "write", "passwd"]) { writeFileSync(join(d, "bin", f), "#!/bin/sh\n"); chmodSync(join(d, "bin", f), f === "write" ? 0o2755 : 0o4755); }
    const list = join(d, "list");
    writeFileSync(list, `# comment\n\n${join(d, "bin/chfn")}\n${join(d, "bin/write")}\n${join(d, "bin/absent")}\n`);
    const r = runLoop(d, list);
    expect(r.status, r.stderr).toBe(0);
    expect(statSync(join(d, "bin/chfn")).mode & 0o7777).toBe(0o755);
    expect(statSync(join(d, "bin/write")).mode & 0o7777).toBe(0o755);
    expect(statSync(join(d, "bin/passwd")).mode & 0o4000).toBe(0o4000);
  });
  it("the build fails when a listed file keeps its bit", () => {
    const d = temp();
    writeFileSync(join(d, "chsh"), ""); chmodSync(join(d, "chsh"), 0o4755);
    writeFileSync(join(d, "list"), `${join(d, "chsh")}\n`);
    const r = runLoop(d, join(d, "list"), "chmod() { :; }");
    expect(r.status).not.toBe(0);
    expect(r.stderr).toMatch(/chsh is still set-uid or set-gid \(suid-strip\.list\)/);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("the kernel's hardening, read back", () => {
  const expected = parseSysctlConf(SYSCTL), kargs = parseKargsToml(KARGS);
  const base = { expected, live: (k: string) => expected.get(k) ?? null, kargs, cmdline: `BOOT_IMAGE=/vmlinuz root=UUID=x rw ${kargs.join(" ")} quiet`, blocked: BLOCKED, loaded: loadedModules("i915 4096 1 - Live 0x0\nthunderbolt 1 0 - Live 0x0\n"), iommu: 2 };
  it("reads the image's own files: every sysctl, every kernel argument, every blocked module", () => {
    expect(expected.get("kernel.kptr_restrict")).toBe("2");
    expect(expected.get("kernel.core_pattern")).toBe("|/bin/false");
    expect(expected.size).toBe(SYSCTL.split("\n").filter((l) => /^[a-z]/.test(l)).length);
    expect(kargs).toContain("iommu.strict=1");
    expect(kargs).toContain("lockdown=integrity");
    expect(sysctlPath("net.ipv4.conf.all.accept_redirects")).toBe("/proc/sys/net/ipv4/conf/all/accept_redirects");
  });
  it("all as the image sets it is ok", () => {
    const k = kernelReport(base);
    expect(k).toMatchObject({ level: "ok", sysctl: { differ: [], absent: [] }, kargs: { missing: [] }, modules: { loaded: [] }, iommu: 2 });
    expect(k.summary).toMatch(/IOMMU on/);
  });
  it("a weakened sysctl, a blocked module loaded (hyphen or underscore) or the IOMMU off is red", () => {
    expect(kernelReport({ ...base, live: (k) => (k === "kernel.yama.ptrace_scope" ? "0\n" : expected.get(k) ?? null) })).toMatchObject({ level: "bad", sysctl: { differ: [{ key: "kernel.yama.ptrace_scope", want: "1", have: "0" }] } });
    expect(kernelReport({ ...base, loaded: loadedModules("dccp 1 0 - Live 0x0\nfirewire-core 1 0 - Live 0x0") }).modules.loaded).toEqual(["dccp", "firewire_core"]);
    expect(kernelReport({ ...base, iommu: 0 }).level).toBe("bad");
  });
  it("a missing kernel argument, an absent key or no IOMMU answer is amber, never green", () => {
    expect(kernelReport({ ...base, cmdline: base.cmdline.replace("iommu.strict=1", "") })).toMatchObject({ level: "warn", kargs: { missing: ["iommu.strict=1"] } });
    expect(kernelReport({ ...base, live: (k) => (k === "dev.tty.legacy_tiocsti" ? null : expected.get(k) ?? null) })).toMatchObject({ level: "warn", sysctl: { absent: ["dev.tty.legacy_tiocsti"] } });
    expect(kernelReport({ ...base, iommu: null }).level).toBe("warn");
    // The module list was not read: never "all blocked".
    expect(kernelReport({ ...base, loaded: null })).toMatchObject({ level: "warn", modules: { loaded: [] }, summary: expect.stringContaining("loaded modules not reported") });
    expect(kernelReport({ ...base, loaded: null }).summary).not.toMatch(/modules blocked/);
  });
  it("refuses a sysctl file or kargs file out of shape", () => {
    expect(() => parseSysctlConf("rm -rf /")).toThrow();
    expect(() => parseSysctlConf("kernel..x = 1")).toThrow();
    expect(() => parseKargsToml("nothing here")).toThrow();
    expect(parseBlockedModules("blacklist dccp\ninstall sctp /bin/true\ninstall ok-mod /bin/false\n")).toEqual(["ok_mod"]);
  });
  it.skipIf(spawnSync("test", ["-r", "/proc/sys/kernel/kptr_restrict"]).status !== 0)("reads this machine without throwing (its values are this container's, not the laptop's)", () => {
    const k = kernelFrom({ read: (p) => { try { return p.startsWith("/proc/") || p.startsWith("/sys/") ? readFileSync(p, "utf8") : readFileSync(join(WS, "rootfs", p), "utf8"); } catch { return null; } }, list: () => null });
    expect(k).not.toBeNull();
    expect(k!.sysctl.checked).toBe(expected.size);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
const A = (c: string) => `sha256:${c.repeat(64)}`;
const unitOk = (unit: string): UnitState => ({ unit, state: "active", load: "loaded", enabled: "enabled" });
const ok: UnitState[] = REQUIRED_UNITS.map(unitOk);
const set = (u: string, o: Partial<UnitState>) => ok.map((x) => (x.unit === u ? { ...x, ...o } : x));
const down = (u: string) => set(u, { state: "failed" });
const AT = "2026-12-21T09:00:00Z", BOOT = "0f1e2d3c-4b5a-6978-8a9b-acbdcedfe0f1";
/** The state the last healthy boot (of image a) left. */
const prev = (known: string[], o: Partial<BootHealthState> = {}): BootHealthState => BootHealthState.parse({ schema: "purser.boot-health/v1", at: AT, boot_id: null, booted: { digest: null, version: null, svn: null }, healthy: true, units: ok, baseline: [...REQUIRED_UNITS], action: "none", detail: "", known_good: known, rolled_back: [], kernel: null, firmware: null, ...o });
const inputs = (o: Partial<HealthInputs> = {}): HealthInputs => ({ at: AT, bootId: BOOT, booted: { digest: A("b"), version: "45.208", svn: 4 }, rollback: { digest: A("a"), version: "45.201", svn: 4 }, rollbackQueued: false, staged: false, reportOnly: false, units: ok, previous: prev([A("a")]), kernel: null, ...o });

describe("the health check after boot: rolls back only a regression, once, to a known-good image", () => {
  it("names the five protections; a healthy image becomes known good (kept once, the newest 8) and the baseline", () => {
    expect(REQUIRED_UNITS).toEqual(["auditd.service", "usbguard.service", "firewalld.service", "purser-gated.socket", "purser-vault-broker.socket"]);
    const s = decide(inputs());
    expect(s).toMatchObject({ healthy: true, action: "none", known_good: [A("a"), A("b")], baseline: [...REQUIRED_UNITS] });
    expect(decide(inputs({ previous: s })).known_good).toEqual([A("a"), A("b")]);
    const many = "01234567".split("").map(A);
    expect(decide(inputs({ previous: prev(many) })).known_good).toHaveLength(MAX_KNOWN_GOOD);
    expect(decide(inputs({ previous: prev(many) })).known_good.at(-1)).toBe(A("b"));
  });
  it("queues the rollback when all hold: a unit failed that ran on the last healthy boot, never healthy here, previous known good, same or higher security version", () => {
    const s = decide(inputs({ units: down("usbguard.service") }));
    expect(s).toMatchObject({ healthy: false, action: "rollback_queued", known_good: [A("a")], baseline: [...REQUIRED_UNITS], rolled_back: [{ digest: A("b"), at: AT }] });
    expect(s.detail).toMatch(/usbguard\.service failed; .*queued for the next restart\. Nothing restarts by itself/);
    expect(decide(inputs({ units: down("auditd.service"), rollback: { digest: A("a"), version: "x", svn: 5 } })).action).toBe("rollback_queued");
    // The image lost the unit altogether: also the image's fault.
    expect(decide(inputs({ units: set("purser-gated.socket", { state: "inactive", load: "not-found", enabled: "unknown" }) })).action).toBe("rollback_queued");
  });

  describe("never locks the owner out of updates or into a loop", () => {
    it("a unit the owner disabled or masked is not the update's fault: reported, never rolled back", () => {
      for (const enabled of ["disabled", "masked", "masked-runtime"]) {
        const s = decide(inputs({ units: set("usbguard.service", { state: enabled.startsWith("masked") ? "inactive" : "failed", enabled }) }));
        expect(s.action, enabled).toBe("not_a_regression");
        expect(s.detail).toMatch(new RegExp(`usbguard\\.service ${enabled} by the owner`));
      }
    });
    it("a unit still starting (activating, inactive, deactivating) never rolls back", () => {
      for (const state of ["activating", "inactive", "deactivating", "reloading"]) expect(decide(inputs({ units: set("firewalld.service", { state }) })).action, state).toBe("not_a_regression");
    });
    it("a unit that was not running on the last healthy boot either is no regression; nor is anything without a healthy boot before", () => {
      const before = prev([A("a")], { baseline: REQUIRED_UNITS.filter((u) => u !== "firewalld.service") });
      expect(decide(inputs({ units: down("firewalld.service"), previous: before })).action).toBe("not_a_regression");
      expect(decide(inputs({ units: down("firewalld.service"), previous: null })).action).toBe("not_a_regression");
    });
    it("an unhealthy boot keeps the last healthy boot's baseline, so one bad boot cannot widen or empty it", () => {
      const bad = decide(inputs({ units: down("auditd.service"), previous: prev([A("a")]) }));
      expect(bad.baseline).toEqual([...REQUIRED_UNITS]);
    });
    it("rolls back from an image once: started again by the owner, it stays (no ping-pong with the update timer)", () => {
      const first = decide(inputs({ units: down("usbguard.service") }));
      expect(first.action).toBe("rollback_queued");
      // The previous image boots healthy, the update is staged again, the owner restarts into it: it fails again.
      const onA = decide(inputs({ booted: { digest: A("a"), version: "45.201", svn: 4 }, rollback: { digest: A("b"), version: "45.208", svn: 4 }, previous: first }));
      expect(onA).toMatchObject({ healthy: true, rolled_back: [{ digest: A("b"), at: AT }] });
      const again = decide(inputs({ units: down("usbguard.service"), previous: onA }));
      expect(again.action).toBe("rolled_back_before");
      expect(again.rolled_back).toHaveLength(1);
    });
    it("the owner's switch: report only, never a rollback", () => {
      expect(decide(inputs({ units: down("usbguard.service"), reportOnly: true })).action).toBe("report_only");
      expect(REPORT_ONLY_FILE).toBe("/etc/purser/boot-health-report-only");
    });
    it("a newer update staged for the next restart is never thrown away by a rollback", () => {
      expect(decide(inputs({ units: down("usbguard.service"), staged: true })).action).toBe("update_staged");
    });
  });

  it("refuses every other case, each with its reason", () => {
    const bad = { units: down("purser-gated.socket") };
    expect(decide(inputs({ ...bad, booted: null })).action).toBe("unknown_image");
    expect(decide(inputs({ ...bad, previous: prev([A("a"), A("b")]) })).action).toBe("known_good_failing");
    expect(decide(inputs({ ...bad, rollbackQueued: true })).action).toBe("already_queued");
    expect(decide(inputs({ ...bad, rollback: null })).action).toBe("no_rollback");
    expect(decide(inputs({ ...bad, previous: prev([A("c")]) })).action).toBe("no_known_good");
    // A lower security version would reopen what the update fixed: the owner's choice, behind the PIN and key.
    const lower = decide(inputs({ ...bad, rollback: { digest: A("a"), version: "45.201", svn: 3 } }));
    expect(lower.action).toBe("rollback_needs_owner");
    expect(lower.detail).toMatch(/security version 3 and this one 4.*PIN and key/);
    expect(decide(inputs({ ...bad, rollback: { digest: A("a"), version: null, svn: null } })).action).toBe("rollback_needs_owner");
    expect(decide(inputs({ ...bad, booted: { digest: A("b"), version: null, svn: null } })).action).toBe("rollback_needs_owner");
    for (const s of [decide(inputs({ ...bad, rollback: null })), decide(inputs({ ...bad, previous: prev([A("c")]) }))]) expect(s.rolled_back).toEqual([]);
  });
  it("a unit missing from systemctl's answer, or in any state but active, is unhealthy", () => {
    expect(decide(inputs({ units: ok.slice(1) })).healthy).toBe(false);
    for (const st of ["activating", "inactive", "unknown", ""]) expect(decide(inputs({ units: ok.map((u, n) => (n === 2 ? { ...u, state: st } : u)) })).healthy, st).toBe(false);
  });
  it("reads systemctl show's blocks into one record per required unit; one it did not name is unknown", () => {
    const out = "Id=auditd.service\nLoadState=loaded\nActiveState=active\nUnitFileState=enabled\n\nId=usbguard.service\nLoadState=loaded\nActiveState=failed\nUnitFileState=enabled\n\nId=firewalld.service\nLoadState=masked\nActiveState=inactive\nUnitFileState=masked\n";
    const u = unitsFromShow(out);
    expect(u.map((x) => x.unit)).toEqual([...REQUIRED_UNITS]);
    expect(u[1]).toEqual({ unit: "usbguard.service", state: "failed", load: "loaded", enabled: "enabled" });
    expect(u[2]!.enabled).toBe("masked");
    expect(u[3]).toEqual({ unit: "purser-gated.socket", state: "unknown", load: "unknown", enabled: "unknown" });
  });
  it("a previous state out of shape is no state: nothing is known good, so nothing rolls back", () => {
    expect(readState(null)).toBeNull();
    expect(readState("not json")).toBeNull();
    expect(readState(JSON.stringify({ ...prev([A("a")]), extra: 1 }))).toBeNull();
    expect(readState(JSON.stringify({ ...prev([A("a")]), known_good: ["sha256:short"] }))).toBeNull();
    expect(readState(JSON.stringify({ ...prev([A("a")]), known_good: "0123456789".split("").map(A) }))).toBeNull();
    expect(readState(`${JSON.stringify(prev([A("a")]))}${" ".repeat(70_000)}`)).toBeNull();
    expect(readState(JSON.stringify(prev([A("a")])))?.known_good).toEqual([A("a")]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("the run on a faked machine: retries, acts only through bootc rollback, never restarts", () => {
  const OSR = (svn: number) => `NAME="Purser OS"\nIMAGE_VERSION=45.208\nSECURITY_VERSION=${svn}\n`;
  const show = (states: string[]) => REQUIRED_UNITS.map((u, n) => `Id=${u}\nLoadState=loaded\nActiveState=${states[n]}\nUnitFileState=enabled\n`).join("\n");
  function machine(o: { units?: string[][]; rollbackExit?: number; prior?: BootHealthState | null; bootedSvn?: number; rollbackSvn?: number; staged?: boolean; reportOnly?: boolean } = {}) {
    const calls: string[] = [], sleeps: number[] = [], files = new Map<string, string>();
    let round = 0;
    if (o.prior) files.set(STATE_FILE, JSON.stringify(o.prior));
    if (o.reportOnly) files.set(REPORT_ONLY_FILE, "");
    const rb = JSON.parse(sampleBootcStatus()) as { status: { rollback: { ostree: { checksum: string; deploySerial: number; stateroot: string } } } };
    const rbRoot = `/ostree/deploy/${rb.status.rollback.ostree.stateroot}/deploy/${rb.status.rollback.ostree.checksum}.${rb.status.rollback.ostree.deploySerial}`;
    const m: Machine = {
      run: (cmd, args) => {
        calls.push(`${cmd} ${args.join(" ")}`);
        if (cmd === "systemctl") return { status: 0, stdout: show(o.units?.[Math.min(round++, (o.units?.length ?? 1) - 1)] ?? REQUIRED_UNITS.map(() => "active")) };
        if (cmd === "bootc" && args[0] === "status") return { status: 0, stdout: sampleBootcStatus({ staged: o.staged === true }) };
        if (cmd === "bootc" && args[0] === "rollback") return { status: o.rollbackExit ?? 0, stdout: "" };
        return { status: 127, stdout: "" };
      },
      read: (p) => {
        if (files.has(p)) return files.get(p)!;
        if (p === "/usr/lib/os-release") return OSR(o.bootedSvn ?? 4);
        if (p === `${rbRoot}/usr/lib/os-release`) return OSR(o.rollbackSvn ?? 4);
        if (p === "/proc/sys/kernel/random/boot_id") return `${BOOT}\n`;
        if (p === "/proc/cmdline") return parseKargsToml(KARGS).join(" ");
        if (p === "/proc/modules") return "i915 1 0 - Live 0x0\n";
        if (p.startsWith("/proc/sys/")) { const key = p.slice(10).replace(/\//g, "."); return parseSysctlConf(SYSCTL).get(key) ?? null; }
        if ([SYSCTL_FILE, KARGS_FILE, MODPROBE_FILE].includes(p)) return R(`rootfs${p}`);
        return null;
      },
      list: (d) => (d === "/sys/class/iommu" ? ["dmar0", "dmar1"] : null),
      write: (p, t) => { files.set(p, t); },
      sleep: async (ms) => { sleeps.push(ms); },
      now: () => new Date(`${AT.slice(0, -1)}.123Z`),
    };
    return { m, calls, sleeps, state: () => readState(files.get(STATE_FILE) ?? null) };
  }
  const fail = REQUIRED_UNITS.map((u) => (u === "firewalld.service" ? "failed" : "active"));
  const known = prev([SAMPLE_DIGESTS.rollback]);
  const ASK = `systemctl show -p Id,LoadState,ActiveState,UnitFileState -- ${REQUIRED_UNITS.join(" ")}`;

  it("healthy at once: one look, no wait, the state written for the Status app with the kernel read back as ok", async () => {
    const f = machine({ prior: known });
    const s = await runBootHealth(f.m);
    expect(f.sleeps).toEqual([]);
    expect(f.calls).toEqual([ASK, "bootc status --json"]);
    expect(f.state()).toEqual(s);
    expect(s).toMatchObject({ healthy: true, boot_id: BOOT, at: AT, booted: { digest: SAMPLE_DIGESTS.booted, version: "45.208", svn: 4 }, known_good: [SAMPLE_DIGESTS.rollback, SAMPLE_DIGESTS.booted], kernel: { level: "ok", iommu: 2 } });
  });
  it("a unit still starting gets more tries; healthy on the second is healthy", async () => {
    const f = machine({ prior: known, units: [fail, REQUIRED_UNITS.map(() => "active")] });
    expect((await runBootHealth(f.m)).healthy).toBe(true);
    expect(f.sleeps).toEqual([40_000]);
  });
  it("still failing after every try: `bootc rollback` once, nothing else (no reboot, no systemctl but show)", async () => {
    const f = machine({ prior: known, units: [fail] });
    const s = await runBootHealth(f.m);
    expect(f.sleeps).toHaveLength(ATTEMPTS - 1);
    expect(s.action).toBe("rollback_queued");
    expect(f.calls.filter((c) => c.startsWith("bootc rollback"))).toEqual(["bootc rollback"]);
    expect(f.calls.every((c) => c === ASK || c.startsWith("bootc "))).toBe(true);
  });
  it("refuses, without calling bootc rollback: a lower security version (read from the previous deployment's own os-release), nothing known good, an update staged, the owner's switch", async () => {
    for (const [o, want] of [[{ prior: known, rollbackSvn: 3 }, "rollback_needs_owner"], [{ prior: null }, "not_a_regression"], [{ prior: prev([A("c")]) }, "no_known_good"], [{ prior: known, staged: true }, "update_staged"], [{ prior: known, reportOnly: true }, "report_only"]] as const) {
      const f = machine({ ...o, units: [fail] });
      expect((await runBootHealth(f.m)).action, want).toBe(want);
      expect(f.calls.some((c) => c.startsWith("bootc rollback")), want).toBe(false);
    }
  });
  it("a failed `bootc rollback` says so and records no rollback", async () => {
    const f = machine({ prior: known, units: [fail], rollbackExit: 1 });
    const s = await runBootHealth(f.m);
    expect(s).toMatchObject({ action: "rollback_failed", rolled_back: [] });
    expect(s.detail).toMatch(/bootc rollback failed \(1\): roll back from Updates/);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("the Status app, `purser health`, and the image's wiring", () => {
  const healthy = decide(inputs({ kernel: kernelReport({ expected: new Map([["kernel.sysrq", "0"]]), live: () => "0", kargs: [], cmdline: "", blocked: [], loaded: new Set(), iommu: 1 }) }));
  it("this boot's answer: green when passed; another boot's or none is grey, never green", () => {
    expect(bootRows(healthy, `${BOOT}\n`).map((r) => [r.id, r.level, r.value])).toEqual([["boot_health", "ok", "Passed"], ["kernel", "ok", "As the image sets it"], ["bios", "off", "Not reported"]]);
    expect(bootRows(healthy, "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee").every((r) => r.level === "off" && r.value === "Not checked this boot")).toBe(true);
    expect(bootRows(null, BOOT).every((r) => r.level === "off")).toBe(true);
    expect(bootRows({ ...healthy, boot_id: null }, BOOT).every((r) => r.level === "off")).toBe(true);
  });
  it("a queued rollback is amber; any other failure or a weakened kernel is red and raises the panel's alert", () => {
    expect(bootRows(decide(inputs({ units: down("auditd.service") })), BOOT)[0]).toMatchObject({ level: "warn", value: "Rolled back at next restart" });
    expect(bootRows(decide(inputs({ units: down("auditd.service"), previous: prev([A("c")]) })), BOOT)[0]).toMatchObject({ level: "bad", value: "Failing: roll back from Updates" });
    const weak = { ...healthy, kernel: { ...healthy.kernel!, level: "bad" as const } };
    expect(bootRows(weak, BOOT)[1]).toMatchObject({ level: "bad", value: "WEAKENED" });
    const pin: PostureInputs = { uptime: null, firewall: { state: "running", zone: "purser", perService: "active" }, boot: { bootctl: "", lockdown: null, cmdline: "" }, updates: { booted: null, staged: null, timer: "active", lastCheck: "never", available: null }, vault: null, usbguard: "active", auditd: "active", selinux: "Enforcing", integrity: null, seal: null, unlockKeys: 1 };
    expect(posture(pin, Date.now()).rows.some((r) => r.id === "boot_health")).toBe(false);
    expect(posture({ ...pin, bootHealth: { state: weak, bootId: BOOT } }, Date.now()).rows.find((r) => r.id === "kernel")!.level).toBe("bad");
  });
  it("`purser health` names each weakened setting, missing argument and loaded module", () => {
    const k = kernelReport({ expected: new Map([["kernel.kexec_load_disabled", "1"]]), live: () => "0", kargs: ["iommu.strict=1"], cmdline: "", blocked: ["dccp"], loaded: new Set(["dccp"]), iommu: 1 });
    const text = formatHealth({ ...healthy, kernel: k }, BOOT, false);
    expect(text).toMatch(/kernel\.kexec_load_disabled is 0, the image sets 1/);
    expect(text).toMatch(/kernel argument iommu\.strict=1 is not on this boot's command line/);
    expect(text).toMatch(/module dccp is loaded, the image blocks it/);
    expect(formatHealth(null, BOOT, false)).toMatch(/Not checked this boot/);
  });
  it("a record with one unknown field (a newer or older version wrote it) keeps the two lists that hold back a bad image", () => {
    const D1 = `sha256:${"1".repeat(64)}`, D2 = `sha256:${"2".repeat(64)}`;
    const text = JSON.stringify({ v: 1, future: true, known_good: [D1, "nonsense"], rolled_back: [{ digest: D2, at: "2026-12-20T10:00:00Z", why: "x" }] });
    expect(readState(text)).toBeNull();
    expect(remembered(text)).toEqual({ known_good: [D1], rolled_back: [{ digest: D2, at: "2026-12-20T10:00:00Z" }], baseline: [] });
    for (const bad of [null, "", "not json", "[]", "null", '{"known_good":"x","rolled_back":{}}']) expect(remembered(bad)).toBeNull();
  });
  it("a bundled program, run by a timer three minutes after boot, enabled by the image and known to purser doctor", () => {
    expect(PROGRAMS).toContain("purser-boot-health");
    const svc = R("rootfs/usr/lib/systemd/system/purser-boot-health.service");
    expect(svc).toMatch(/^ExecStart=\/usr\/bin\/node \/usr\/lib\/purser\/workstation\/purser-boot-health\.mjs$/m);
    // After every start bootc is asked again, so a rollback that was queued before the restart no longer holds updates back.
    expect(svc).toMatch(/^ExecStopPost=-\/usr\/libexec\/purser\/purser-bootc-status$/m);
    for (const l of ["Type=oneshot", "PrivateNetwork=yes", "NoNewPrivileges=yes", "ProtectHome=yes", "RestrictSUIDSGID=yes", "ConditionPathExists=/run/ostree-booted"]) expect(svc, l).toMatch(new RegExp(`^${l.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}$`, "m"));
    expect(R("rootfs/usr/lib/systemd/system/purser-boot-health.timer")).toMatch(/^OnBootSec=3min$/m);
    expect(R("Containerfile")).toMatch(/systemctl enable [^;]*purser-boot-health\.timer/s);
    expect(SYSTEM_UNITS).toContain("purser-boot-health.timer");
    // Nothing in it restarts the machine: a queued rollback applies at the restart the owner chooses.
    for (const f of ["bin/purser-boot-health.ts", "src/bootHealth.ts", "rootfs/usr/lib/systemd/system/purser-boot-health.service"]) expect(R(f), f).not.toMatch(/"reboot"|systemctl reboot|"poweroff"|kexec -e/);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("the ThinkPad's BIOS settings, read through think-lmi, never written (purser-os-next.md #8)", () => {
  /** A fake /sys/class/firmware-attributes/thinklmi. */
  const lmi = (o: { admin?: string | null; attrs?: Record<string, string> } = {}) => {
    const attrs = o.attrs ?? { BootOrderLock: "Enable", SecureRollBackPrevention: "Enable", BottomCoverTamperDetected: "Enable", SecureBoot: "Enable" };
    const list = (d: string) => (d === `${THINK_LMI}/attributes` ? Object.keys(attrs) : d === `${THINK_LMI}/authentication` ? (o.admin === null ? [] : ["Admin", "Power-on", "System"]) : null);
    const read = (p: string) => { if (p === `${THINK_LMI}/authentication/Admin/is_enabled`) return `${o.admin ?? "1"}\n`; const m = /attributes\/([^/]+)\/current_value$/.exec(p); return m && m[1]! in attrs ? `${attrs[m[1]!]}\n` : null; };
    return biosSettings(list, read);
  };
  it("all locked is ok", () => {
    expect(lmi()).toMatchObject({ level: "ok", rows: [{ id: "supervisor", value: "Set", level: "ok" }, { id: "boot_order_lock", value: "On" }, { id: "rollback_prevention", value: "On" }, { id: "tamper", value: "On" }] });
  });
  it("no supervisor password is red, and says what it opens and where to set it", () => {
    const r = lmi({ admin: "0" })!;
    expect(r.level).toBe("bad");
    expect(r.summary).toMatch(/anyone at the keyboard can turn Secure Boot off or boot from a stick .*F1/);
  });
  it("a lock switched off is amber; a setting this BIOS does not offer or a value it cannot read is grey, never green", () => {
    expect(lmi({ attrs: { BootOrderLock: "Disable", SecureRollBackPrevention: "Enable" } })).toMatchObject({ level: "warn", rows: [{ level: "ok" }, { value: "Off", level: "warn" }, { level: "ok" }, { id: "tamper", value: "Not offered", level: "off" }] });
    expect(lmi({ attrs: { BootOrderLock: "Maybe" } })!.rows[1]).toMatchObject({ value: "Not reported", level: "off" });
    expect(lmi({ admin: null, attrs: {} })).toMatchObject({ level: "off" });
    expect(["Enable;[Status:ShowOnly]", "Enabled", " enable"].map(onOff)).toEqual([true, true, true]);
    expect(["Disable", "Disabled", "On", "", null].map(onOff)).toEqual([false, false, null, null, null]);
  });
  it("another maker's machine (no think-lmi): nothing reported; a crafted attribute name is ignored", () => {
    expect(biosSettings(() => null, () => null)).toBeNull();
    expect(lmi({ attrs: { "../../etc/x": "Enable", BootOrderLock: "Enable" } })!.rows.find((r) => r.id === "boot_order_lock")!.value).toBe("On");
  });
  it("the health check keeps it and the Status app shows it: an open BIOS raises the alert", () => {
    const open = decide(inputs({ firmware: lmi({ admin: "0" }) }));
    expect(bootRows(open, BOOT)[2]).toMatchObject({ id: "bios", level: "bad", value: "OPEN" });
    expect(formatHealth(open, BOOT, false)).toMatch(/Supervisor password: NOT set/);
    expect(R("../hardening/src/biosSettings.ts")).not.toMatch(/writeFileSync|current_value"\s*,\s*"w|\.write\(/);
  });
});
