// What the first boot of Purser OS Workstation on real hardware (19 Dec 2026, the owner's ThinkPad X1 Carbon Gen 12,
// dual boot with Windows and BitLocker) showed, and its fixes, checked without root, UEFI or GNOME:
//   - /usr/bin/node was not in the image (nodejs24 ships node-24; nodejs24-bin is a weak dependency), so no Purser app,
//     guard or helper started: the image now installs it and the build fails without it;
//   - "Restart into Windows": UEFI BootNext to Windows Boot Manager, once, and nothing else; refused without the entry;
//   - the firmware's "Fedora" entry becomes "Purser OS": made and checked first, the old one removed only then, Windows'
//     entry never touched, and anything unexpected changes nothing;
//   - the disk passphrase prompt stays inside its panel and re-centres when the GPU driver changes the screen's size;
//   - the installer's user joins purser-desktop, Fedora's leftover apps go, the power menu is in the Purser indicator.
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = "appliance/workstation/rootfs";
const read = (p: string) => readFileSync(p, "utf8");

/** A fake efibootmgr (and the tools the label script reads) in PATH: prints `entries`, records every call's arguments. */
function fakeFirmware(entries: string, opts: { createWorks?: boolean } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "purser-efi-"));
  const log = join(dir, "calls.log"), state = join(dir, "entries.txt");
  writeFileSync(state, entries);
  const bin = (name: string, body: string) => { writeFileSync(join(dir, name), `#!/bin/bash\n${body}\n`); chmodSync(join(dir, name), 0o755); };
  bin("efibootmgr", `echo "efibootmgr $*" >> "${log}"
case " $* " in
  *" --create "*) ${opts.createWorks === false ? "exit 0" : `echo "Boot0009* Purser OS	HD(1,GPT,11111111-2222-3333-4444-555555555555,0x800,0x82000)/\\\\EFI\\\\fedora\\\\shimx64.efi" >> "${state}"`} ;;
  *" --bootnext "*|*" --delete-bootnum "*) ;;
  *) cat "${state}" ;;
esac`);
  bin("blkid", `echo /dev/nvme0n1p1`);
  bin("lsblk", `echo nvme0n1`);
  bin("systemctl", `echo "systemctl $*" >> "${log}"`);
  const calls = () => { try { return read(log).trim().split("\n"); } catch { return []; } };
  return { dir, calls };
}

/** Runs a helper with the fake firmware first in PATH and /sys/firmware/efi faked through a wrapper (sed on the path). */
function run(script: string, fw: ReturnType<typeof fakeFirmware>) {
  const efi = join(fw.dir, "sys-firmware-efi");
  spawnSync("mkdir", ["-p", efi, join(fw.dir, "sys-class-block", "nvme0n1p1")]);
  writeFileSync(join(fw.dir, "sys-class-block", "nvme0n1p1", "partition"), "1\n");
  const body = read(script).replaceAll("/sys/firmware/efi", efi).replaceAll("/sys/class/block", join(fw.dir, "sys-class-block"));
  const copy = join(fw.dir, "script.sh");
  writeFileSync(copy, body);
  chmodSync(copy, 0o755);
  return spawnSync("bash", [copy], { encoding: "utf8", env: { ...process.env, PATH: `${fw.dir}:${process.env.PATH}` } });
}

const FEDORA = "Boot0000* Fedora\tHD(1,GPT,11111111-2222-3333-4444-555555555555,0x800,0x82000)/\\EFI\\fedora\\shimx64.efi\n";
const WINDOWS = "Boot0001* Windows Boot Manager\tHD(1,GPT,11111111-2222-3333-4444-555555555555,0x800,0x82000)/\\EFI\\Microsoft\\Boot\\bootmgfw.efi\n";

describe("the image has /usr/bin/node", () => {
  const cf = read("appliance/workstation/Containerfile");
  it("installs nodejs24-bin with nodejs24, and the build fails when /usr/bin/node is missing", () => {
    expect(cf).toMatch(/common="[^"]*\bnodejs24 nodejs24-bin\b/);
    expect(cf).toContain("test -x /usr/bin/node ||");
  });
  it("every unit that runs node names /usr/bin/node (the path the image now guarantees)", () => {
    const units = spawnSync("grep", ["-rl", "ExecStart=.*node", `${ROOT}/usr/lib/systemd`], { encoding: "utf8" }).stdout.trim().split("\n").filter(Boolean);
    expect(units.length).toBeGreaterThan(3);
    for (const u of units) expect(read(u), u).toMatch(/ExecStart=\/usr\/bin\/node /);
  });
});

describe("restart into Windows: BootNext once, nothing else", () => {
  const script = `${ROOT}/usr/libexec/purser/purser-boot-windows`;
  it("sets BootNext to Windows Boot Manager's number and restarts; the boot order is not changed", () => {
    const fw = fakeFirmware(FEDORA + WINDOWS);
    const r = run(script, fw);
    expect(r.status, r.stderr).toBe(0);
    expect(fw.calls()).toContain("efibootmgr --bootnext 0001");
    expect(fw.calls()).toContain("systemctl reboot");
    expect(fw.calls().join("\n")).not.toMatch(/--bootorder|-o |--create|--delete-bootnum/);
  });
  it("refuses without a Windows Boot Manager entry: no BootNext, no restart", () => {
    const fw = fakeFirmware(FEDORA);
    const r = run(script, fw);
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain("no Windows Boot Manager entry");
    expect(fw.calls().join("\n")).not.toMatch(/--bootnext|systemctl reboot/);
  });
  it("only the purser-desktop group (local, active) may start it without the admin's password", () => {
    const rules = read(`${ROOT}/usr/share/polkit-1/rules.d/50-purser.rules`);
    const line = rules.split("\n").find((l) => l.includes("purser-boot-windows.service"))!;
    expect(line).toContain('subject.isInGroup("purser-desktop") && subject.local && subject.active');
    expect(read(`${ROOT}/usr/lib/systemd/system/purser-boot-windows.service`)).toContain("ExecStart=/usr/libexec/purser/purser-boot-windows");
  });
});

describe("the firmware entry says Purser OS", () => {
  const script = `${ROOT}/usr/libexec/purser/purser-efi-label`;
  it("makes Purser OS for the same loader and partition, checks it, then removes Fedora's; Windows untouched", () => {
    const fw = fakeFirmware(FEDORA + WINDOWS);
    const r = run(script, fw);
    expect(r.status, r.stderr).toBe(0);
    const calls = fw.calls();
    const create = calls.findIndex((c) => c.includes("--create"));
    const del = calls.findIndex((c) => c.includes("--delete-bootnum"));
    expect(calls[create]).toContain('--disk /dev/nvme0n1 --part 1 --label Purser OS --loader \\EFI\\fedora\\shimx64.efi');
    expect(calls[del]).toBe("efibootmgr --bootnum 0000 --delete-bootnum");
    expect(create).toBeGreaterThan(-1);
    expect(del).toBeGreaterThan(create);
    expect(calls.join("\n")).not.toContain("--bootnum 0001");
  });
  it("keeps Fedora's entry when the new one does not appear", () => {
    const fw = fakeFirmware(FEDORA + WINDOWS, { createWorks: false });
    const r = run(script, fw);
    expect(r.status).not.toBe(0);
    expect(fw.calls().join("\n")).not.toContain("--delete-bootnum");
  });
  it("does nothing once done, or when the entry is not the shim on a GPT partition", () => {
    const done = fakeFirmware("Boot0009* Purser OS\tHD(1,GPT,11111111-2222-3333-4444-555555555555,0x800,0x82000)/\\EFI\\fedora\\shimx64.efi\n" + WINDOWS);
    expect(run(script, done).status).toBe(0);
    expect(done.calls().join("\n")).not.toMatch(/--create|--delete-bootnum/);
    const odd = fakeFirmware("Boot0000* Fedora\tVenHw(abc)/\\EFI\\fedora\\grubx64.efi\n" + WINDOWS);
    expect(run(script, odd).status).toBe(0);
    expect(odd.calls().join("\n")).not.toMatch(/--create|--delete-bootnum/);
  });
  it("is enabled at boot", () => {
    expect(read("appliance/workstation/Containerfile")).toMatch(/systemctl enable [^;]*purser-efi-label\.service/s);
  });
});

describe("the disk passphrase prompt on the ThinkPad", () => {
  const s = read("appliance/mkosi.extra/usr/share/plymouth/themes/purser/purser.script");
  it("never shows systemd's long passphrase line (disk model and LUKS UUID): its own bilingual panel instead", () => {
    expect(s).toContain('if (contains(prompt, "passphrase")) return "panel-passphrase.png";');
    expect(s).toContain("Image.Text(prompt.SubString(0, 56)");
    expect(s).not.toMatch(/prompt\.SubString\(0, 96\)/);
    expect(read("appliance/scripts/check-components.sh")).toContain("panel-passphrase.png");
  });
  it("lays out again, centred, when a screen changes size, comes or goes (the GPU driver taking over, a monitor)", () => {
    expect(s).toMatch(/fun relayout\(\) \{\s*measure\(\);\s*load_mark\(\);/);
    expect(s).toContain("if (frame % 25 == 0 && screens() != SCREENS) relayout();");
    expect(s).toContain("global.SCREENS = screens();");
    expect(s).toContain("open_prompt(last_prompt, last_count);");
    expect(s).toContain("global.cx = global.X0 + global.W / 2;");
    // No layout reads only the first screen's size any more.
    expect(s).not.toMatch(/Window\.Get(Width|Height|X|Y)\(\)/);
  });
  it("with two screens (laptop + monitor, 21 Dec 2026) centres on the part every screen shows, else on the first", () => {
    const m = s.slice(s.indexOf("fun measure()"), s.indexOf("measure();", s.indexOf("fun measure()")));
    expect(m).toMatch(/for \(i = 1; i < 8; i\+\+\) \{\s*if \(Window\.GetWidth\(i\) > 0\) \{/);
    expect(m).toContain("x1 = Math.Max(x1, Window.GetX(i));");
    expect(m).toContain("y1 = Math.Max(y1, Window.GetY(i));");
    expect(m).toContain("x2 = Math.Min(x2, Window.GetX(i) + Window.GetWidth(i));");
    expect(m).toContain("y2 = Math.Min(y2, Window.GetY(i) + Window.GetHeight(i));");
    // Screens side by side share no part big enough: then the first screen, as before.
    expect(m).toMatch(/if \(x2 - x1 < 640 \|\| y2 - y1 < 480\) \{\s*x1 = Window\.GetX\(0\);/);
    expect(m).toMatch(/global\.W = x2 - x1;\s*global\.H = y2 - y1;\s*global\.X0 = x1;\s*global\.Y0 = y1;/);
  });
});

describe("the machine installed before the image", () => {
  const fb = read(`${ROOT}/usr/libexec/purser/purser-ws-firstboot`);
  it("makes the image's groups and puts the installer's users (wheel, uid >= 1000) in purser-desktop", () => {
    expect(fb).toContain("systemd-sysusers");
    expect(fb).toMatch(/getent group wheel[\s\S]*\[ "\$uid" -ge 1000 \][\s\S]*gpasswd -a "\$u" purser-desktop/);
    expect(spawnSync("bash", ["-n", `${ROOT}/usr/libexec/purser/purser-ws-firstboot`]).status).toBe(0);
  });
  it("removes Fedora's leftover apps once and keeps the useful ones", () => {
    for (const app of ["org.fedoraproject.MediaWriter", "org.gnome.Contacts", "org.gnome.Weather", "org.gnome.Maps", "org.gnome.Characters"]) expect(fb).toContain(app);
    for (const keep of ["org.gnome.Calculator", "org.gnome.Calendar", "org.gnome.clocks"]) expect(fb).not.toMatch(new RegExp(`for app in[^;]*${keep.replace(".", "\\.")}`));
  });
  it("groups the app grid in Purser's four folders, not Fedora's Utilities and System", () => {
    const d = read(`${ROOT}/etc/dconf/db/local.d/00-purser`);
    expect(d).toContain("folder-children=['purser-security', 'purser-work', 'purser-build', 'purser-system']");
    // Every Purser app the folders name exists in the image (a wrong id would leave an empty slot, a dead zone).
    for (const id of new Set(d.match(/os\.purser\.\w+\.desktop/g) ?? [])) expect(() => read(`${ROOT}/usr/share/applications/${id}`), id).not.toThrow();
  });
});

describe("power in the Purser menu", () => {
  const ext = read(`${ROOT}/usr/share/gnome-shell/extensions/purser@purser.os/extension.js`);
  it("locks, restarts and shuts down through GNOME's own dialogs; Windows only after a confirm", () => {
    expect(ext).toContain('spawn(["gnome-session-quit", "--reboot"])');
    expect(ext).toContain('spawn(["gnome-session-quit", "--power-off"])');
    expect(ext).toContain("Main.screenShield.lock(true)");
    expect(ext).toContain("new WindowsDialog().open()");
    expect(ext).toMatch(/class WindowsDialog[\s\S]*addButton\(\{ label: "Annuleren · Cancel"[\s\S]*purser-boot-windows\.service/);
  });
  it("still approves nothing", () => {
    expect(ext).not.toMatch(/approve\(|\/api\/approv|terms_sha256/);
  });
});
