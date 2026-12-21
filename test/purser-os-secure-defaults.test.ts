// Purser OS Workstation's secure defaults, reviewed for a daily-driver pilot (docs/security/purser-os-support.md,
// "Secure defaults"): each control read from the file that sets it and from the Containerfile step that installs or
// checks it, so a later change that drops one fails here. What only the ThinkPad can show (that SELinux enforces after
// boot, that the screen locks, that USBGuard lets the internal keyboard through) is in the support page's list, not
// claimed here.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const WS = join(import.meta.dirname, "..", "appliance", "workstation");
const R = (f: string) => readFileSync(join(WS, "rootfs", f), "utf8");
const CF = readFileSync(join(WS, "Containerfile"), "utf8");
const visudo = spawnSync("visudo", ["--version"]).status === 0;

describe("secure defaults: sudo", () => {
  const sudoers = R("etc/sudoers.d/50-purser");
  it("asks again after 5 minutes, per terminal, gives each command its own pty, three tries, no length shown, a log", () => {
    const d = sudoers.split("\n").filter((l) => l.startsWith("Defaults ")).map((l) => l.slice(9));
    expect(d).toEqual(["use_pty", "timestamp_timeout=5", "timestamp_type=tty", "passwd_tries=3", "!pwfeedback", "!visiblepw", 'logfile="/var/log/sudo.log"']);
    // Nothing that widens sudo: no NOPASSWD, no user or group rule, no !authenticate, no env_keep.
    expect(sudoers).not.toMatch(/NOPASSWD|!authenticate|env_keep|^\s*[%a-z_][\w-]*\s+ALL\s*=/m);
  });
  it.skipIf(!visudo)("parses with visudo (a broken drop-in would lock the owner out of sudo bootc upgrade)", () => {
    expect(spawnSync("visudo", ["-cqf", join(WS, "rootfs/etc/sudoers.d/50-purser")]).status).toBe(0);
    const d = mkdtempSync(join(tmpdir(), "purser-sudo-"));
    try {
      writeFileSync(join(d, "bad"), "Defaults timestamp_timeout=\n");
      expect(spawnSync("visudo", ["-cqf", join(d, "bad")]).status).not.toBe(0);
    } finally { rmSync(d, { recursive: true, force: true }); }
  });
  it("the image sets it 0440 and fails the build unless sudoers parses with it", () => {
    expect(CF).toContain("chmod 0440 /etc/sudoers.d/50-purser");
    expect(CF).toMatch(/visudo -cqf \/etc\/sudoers\.d\/50-purser && visudo -cq \|\| \{[^}]*exit 1; \}/);
  });
});

describe("secure defaults: the kernel, SELinux, dumps", () => {
  it("SELinux enforcing is a build check, not an assumption", () => {
    expect(CF).toMatch(/grep -Eqx 'SELINUX=enforcing' \/etc\/selinux\/config \|\| \{[^}]*exit 1; \}/);
  });
  it("kernel lockdown, signed modules only and a strict IOMMU are bootc kernel arguments", () => {
    const kargs = R("usr/lib/bootc/kargs.d/10-purser-hardening.toml");
    for (const k of ["lockdown=integrity", "module.sig_enforce=1", "iommu.strict=1", "init_on_free=1"]) expect(kargs).toContain(`"${k}"`);
  });
  it("no core dumps: the sysctl sends them nowhere, and systemd-coredump keeps none if that is ever undone", () => {
    expect(R("usr/lib/sysctl.d/90-purser-workstation.conf")).toMatch(/^kernel\.core_pattern = \|\/bin\/false$/m);
    const cd = R("usr/lib/systemd/coredump.conf.d/50-purser.conf");
    expect(cd).toMatch(/^\[Coredump\]$/m);
    expect(cd).toMatch(/^Storage=none$/m);
    expect(cd).toMatch(/^ProcessSizeMax=0$/m);
  });
});

describe("secure defaults: network, devices, updates, the lock", () => {
  it("nothing comes in: the default zone drops, sshd is never enabled (a build check)", () => {
    expect(R("etc/firewalld/zones/purser.xml")).toMatch(/<zone target="DROP">/);
    expect(R("etc/firewalld/zones/purser.xml")).not.toMatch(/<service name="(ssh|mdns|samba-client|kdeconnect)"/);
    expect(CF).toContain("firewall-offline-cmd --set-default-zone=purser");
    expect(CF).toMatch(/if systemctl -q is-enabled sshd\.service[^;]*; then [^;]*; exit 1; fi/);
  });
  it("USBGuard runs from the first boot, and fwupd's metadata refresh is on (fwupd required in the desktop image)", () => {
    expect(CF).toMatch(/systemctl enable [^;]*usbguard\.service/);
    expect(CF).toMatch(/rpm -q fwupd >\/dev\/null \|\| \{[^}]*exit 1; \}; \\\n\s+systemctl enable fwupd-refresh\.timer/);
  });
  it("updates stage by themselves and apply at a restart the person chooses; bootc's own apply-and-reboot timer is masked; rollback is behind the gate", () => {
    expect(CF).toMatch(/systemctl enable [^;]*purser-update-stage\.timer/);
    expect(CF).toContain("systemctl mask bootc-fetch-apply-updates.timer");
    expect(R("usr/lib/systemd/system/purser-update-stage.service")).toMatch(/^ExecStart=\/usr\/bin\/bootc upgrade --quiet$/m);
    expect(R("usr/lib/systemd/system/purser-update-stage.service")).not.toMatch(/--apply/);
    expect(R("usr/lib/systemd/system/purser-update-rollback.service")).toMatch(/Started only by purser-gated, after the PIN and the touch of the key/);
  });
  it("the screen locks itself after 10 idle minutes, at once, and the user cannot switch that off", () => {
    const db = R("etc/dconf/db/local.d/00-purser"), locks = R("etc/dconf/db/local.d/locks/purser");
    expect(db).toMatch(/^lock-enabled=true$/m);
    expect(db).toMatch(/^lock-delay=uint32 0$/m);
    expect(db).toMatch(/^idle-delay=uint32 600$/m);
    for (const k of ["/org/gnome/desktop/screensaver/lock-enabled", "/org/gnome/desktop/screensaver/lock-delay", "/org/gnome/desktop/session/idle-delay", "/org/gnome/desktop/lockdown/disable-lock-screen"]) expect(locks).toContain(k);
  });
  it("only signed images: the containers policy refuses unsigned ones for Purser's image", () => {
    const policy = JSON.parse(R("etc/containers/policy.json")) as { default: { type: string }[]; transports: { docker: Record<string, { type: string }[]> } };
    const ours = Object.entries(policy.transports.docker).find(([k]) => k.includes("purser-os-workstation"));
    expect(ours?.[1][0]?.type).toBe("sigstoreSigned");
  });
});
