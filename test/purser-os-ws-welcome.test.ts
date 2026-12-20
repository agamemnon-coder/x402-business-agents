// Welcome and Move from Windows on Purser OS Workstation (ROADMAP P0 17, P1/P3 Welcome and Move from Windows;
// appliance/INSTALL.md W3a to W8): every step is marked done only from the machine's own state; a skip never marks
// anything done; the TPM step shows systemd-cryptenroll's command and never runs it (its check only lists the slots,
// as root, through purser-disk-status); nothing is ever written to a Windows (NTFS), FAT or exFAT path, through a
// link or under a source mount; malformed inputs are refused. The helpers run here with fake system tools in PATH.
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { DoctorReport } from "../appliance/workstation/src/doctor.js";
import { checkStep, diskCheck, DiskStatus, hasWindowsBootEntry, parseCryptenrollList, parseFprintd, parseNmActive, readSkips, recheckCommand, STEP_IDS, tpmCommand, u2fCredentials, welcomeView, withSkip, type WelcomeProbe } from "../appliance/workstation/src/welcome.js";
import { classify, ImportBody, parseInventory, parseMountinfo, parseRsync, unitInstance, unitState, wifiReport, writeAllowed } from "../appliance/workstation/src/winmove.js";
import { migrateOps, welcomeOps, type OpsDeps } from "../appliance/workstation/src/welcomeOps.js";
import { sampleBackend } from "../appliance/workstation/branding/sample.js";
import { ACTIONS, CALL_IDS } from "../appliance/workstation/src/actions.js";

const WS = "appliance/workstation";
const HOME = "/home/owner";
const NOW = Date.parse("2026-12-20T09:00:00Z");
const PEM = "-----BEGIN PUBLIC KEY-----\nMFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEsample0000000000000000000000000\n-----END PUBLIC KEY-----\n";
const REPORT = (overall: "ok" | "warn" | "bad"): DoctorReport => ({ v: 1, at: "2026-12-20T08:30:00.000Z", as: "root", overall, summary: { ok: 40, warn: overall === "warn" ? 1 : 0, bad: overall === "bad" ? 2 : 0 }, checks: [] });
const disk = (list: string, tokens: { type: string; pin: boolean; pcrs: number[] }[]) => JSON.stringify({ v: 1, at: "2026-12-20T08:52:10.000Z", devices: [{ dev: "/dev/nvme0n1p5", list, tokens }] });

/** A machine on which every step IS done, from its own state; `over` takes one piece of evidence away. */
function machine(over: { files?: Record<string, string | null>; out?: Record<string, { status: number | null; stdout: string } | null>; doctor?: DoctorReport | null; settings?: { cloud_host: string | null; claude_model: string | null }; sealed?: string[] } = {}) {
  const files: Record<string, string | null> = {
    "/etc/security/purser-u2f-keys": "owner:AbCdEfGhIjKlMnOp,BBBBBBBBBBBBBBBBBBBBBB,es256,+presence\n",
    "/etc/purser/workstation/operator-key.json": JSON.stringify({ rp_id: "purser-os.settings", credential_id: "QUJDREVGR0hJSktMTU5PUA", public_key_pem: PEM, type: "es256" }),
    "/etc/purser/workstation/operator-pin": "scrypt$…",
    "/var/lib/purser/disk-unlock.json": disk("SLOT TYPE    \n   0 password\n   1 tpm2\n", [{ type: "systemd-tpm2", pin: true, pcrs: [7] }]),
    [`${HOME}/.local/state/purser/migrate/summary.json`]: JSON.stringify({ v: 1, imports: [{ what: "documents", source: "stick", at: "2026-12-20T08:40:00.000Z", files: 12, bytes: 3000, skipped: 0, ok: true }] }),
    ...over.files,
  };
  const out: Record<string, { status: number | null; stdout: string } | null> = {
    "fprintd-list": { status: 0, stdout: "Using device /net/reactivated/Fprint/Device/0\nFingerprints for user owner on Synaptics Sensors (press):\n - #0: right-index-finger\n" },
    nmcli: { status: 0, stdout: "802-11-wireless:activated\nloopback:activated\n" },
    efibootmgr: { status: 0, stdout: "BootCurrent: 0009\nBoot0001* Windows Boot Manager\tHD(1,GPT)/\\EFI\\Microsoft\\Boot\\bootmgfw.efi\n" },
    ...over.out,
  };
  const calls: string[][] = [];
  const probe: WelcomeProbe = {
    user: "owner", home: HOME,
    exists: (p) => typeof files[p] === "string",
    read: (p) => files[p] ?? null,
    run: (cmd, args) => { calls.push([cmd, ...args]); const o = out[cmd]; return o === undefined ? { status: 0, stdout: "" } : o === null ? { status: null, stdout: "" } : o; },
    doctor: () => (over.doctor === undefined ? REPORT("ok") : over.doctor),
    settings: () => over.settings ?? { cloud_host: "purser-cloud.example", claude_model: "claude-opus-5-5" },
    sealed: (n) => (over.sealed ?? ["purser-cloud", "purser-claude"]).includes(n),
    now: () => new Date(NOW),
  };
  return { probe, files, calls };
}

describe("Welcome: a step is done only from its real check", () => {
  it("on a machine that shows every step, every step is done; on an empty machine, none is", () => {
    expect(welcomeView(machine().probe).steps.map((s) => s.state)).toEqual(STEP_IDS.map(() => "done"));
    const bare: WelcomeProbe = { user: "owner", home: HOME, exists: () => false, read: () => null, run: () => ({ status: 1, stdout: "" }), doctor: () => null, settings: () => ({ cloud_host: null, claude_model: null }), sealed: () => false, now: () => new Date(NOW) };
    const v = welcomeView(bare);
    expect(v.steps.filter((s) => s.state === "done")).toEqual([]);
    expect(v.progress.done).toBe(0);
    expect(v.next).toBe("doctor");
  });
  // Each case takes away exactly one piece of evidence (or replaces it with something that only looks like it).
  const cases: [string, Parameters<typeof machine>[0], string][] = [
    ["doctor", { doctor: null }, "no saved result"],
    ["doctor", { doctor: REPORT("bad") }, "a red line"],
    ["fingerprint", { out: { "fprintd-list": { status: 0, stdout: "Using device /net/reactivated/Fprint/Device/0\nUser owner has no fingers enrolled for Synaptics Sensors.\n" } } }, "no finger"],
    ["unlock_key", { files: { "/etc/security/purser-u2f-keys": "someoneelse:AbCdEfGhIjKlMnOp,BBBBBBBBBBBBBBBBBBBBBB,es256,+presence\n" } }, "another user's key"],
    ["unlock_key", { files: { "/etc/security/purser-u2f-keys": "owner:\n" } }, "an empty line"],
    ["operator", { files: { "/etc/purser/workstation/operator-key.json": JSON.stringify({ rp_id: "evil.example", credential_id: "QUJDREVGR0hJSktMTU5PUA", public_key_pem: PEM, type: "es256" }) } }, "a key for another relying party"],
    ["operator", { files: { "/etc/purser/workstation/operator-pin": null } }, "no PIN record"],
    ["disk", { files: { "/var/lib/purser/disk-unlock.json": null } }, "never checked"],
    ["disk", { files: { "/var/lib/purser/disk-unlock.json": disk("SLOT TYPE\n   0 password\n   1 tpm2\n", [{ type: "systemd-tpm2", pin: false, pcrs: [7] }]) } }, "TPM without a PIN"],
    ["disk", { files: { "/var/lib/purser/disk-unlock.json": disk("SLOT TYPE\n   1 tpm2\n", [{ type: "systemd-tpm2", pin: true, pcrs: [7] }]) } }, "no recovery passphrase left"],
    ["disk", { files: { "/var/lib/purser/disk-unlock.json": disk("SLOT TYPE\n   0 password\n", [{ type: "systemd-tpm2", pin: true, pcrs: [7] }]) } }, "a token but no tpm2 slot in systemd-cryptenroll's list"],
    ["disk", { files: { "/var/lib/purser/disk-unlock.json": '{"v":1,"at":"x","devices":[{"dev":"/dev/sda1; rm -rf /","list":"   1 tpm2","tokens":[{"type":"systemd-tpm2","pin":true,"pcrs":[7]}]}]}' } }, "a forged record"],
    ["wifi", { out: { nmcli: { status: 0, stdout: "802-3-ethernet:activated\n802-11-wireless:deactivated\n" } } }, "cable only"],
    ["cloud", { sealed: ["purser-claude"] }, "host without the connector token"],
    ["claude", { settings: { cloud_host: "purser-cloud.example", claude_model: null } }, "a key without a model"],
    ["windows", { out: { efibootmgr: { status: 0, stdout: "Boot0009* Purser OS\n" } } }, "no Windows Boot Manager"],
    ["migrate", { files: { [`${HOME}/.local/state/purser/migrate/summary.json`]: JSON.stringify({ v: 1, imports: [{ what: "documents", source: "windows", at: "x", files: 0, bytes: 0, skipped: 0, ok: false }] }) } }, "only a failed import"],
  ];
  for (const [id, over, why] of cases) it(`${id}: not done with ${why}`, () => {
    const m = machine(over);
    const v = welcomeView(m.probe);
    expect(v.steps.find((s) => s.id === id)!.state, why).not.toBe("done");
    expect(v.steps.filter((s) => s.id !== id).every((s) => s.state === "done"), why).toBe(true);
  });
  it("a skip never marks a step done, and nothing in the skips file can: a forged 'done' list makes the file count for nothing", () => {
    const all = JSON.stringify({ v: 1, skipped: [...STEP_IDS] });
    const m = machine({ files: { "/var/lib/purser/disk-unlock.json": null, [`${HOME}/.config/purser/welcome.json`]: all } });
    const v = welcomeView(m.probe);
    expect(v.steps.find((s) => s.id === "disk")!.state).toBe("skipped");
    expect(v.steps.filter((s) => s.id !== "disk").every((s) => s.state === "done")).toBe(true); // done stays done when skipped
    expect(readSkips(JSON.stringify({ v: 1, skipped: ["disk"], done: [...STEP_IDS] }))).toEqual(new Set());
    expect(checkStep(machine({ files: { "/var/lib/purser/disk-unlock.json": null } }).probe, "disk", new Set(["disk"])).state).toBe("skipped");
    const doctorBad = machine({ doctor: REPORT("bad"), files: { [`${HOME}/.config/purser/welcome.json`]: JSON.stringify({ v: 1, skipped: ["doctor"] }) } });
    expect(welcomeView(doctorBad.probe).steps[0]!.state).toBe("todo"); // the self-test cannot be skipped
    expect(withSkip(new Set(["disk"]), { step: "disk", skip: false })).toBe('{"v":1,"skipped":[]}\n');
  });
  it("the step parsers read only what the command printed", () => {
    expect(parseFprintd("No devices available\n")).toEqual({ reader: false, fingers: 0 });
    expect(parseFprintd("Fingerprints for user owner on X:\n - #0: right-index-finger\n - #1: left-thumb\n")).toEqual({ reader: true, fingers: 2 });
    expect(u2fCredentials("owner:AbCdEfGhIjKlMnOp,BBBBBBBBBBBBBBBBBBBBBB,es256,+presence:QrStUvWxYz012345,CCCCCCCCCCCCCCCCCCCCCC,es256,+presence\n", "owner")).toBe(2);
    expect(u2fCredentials("x", "owner;rm")).toBe(0);
    expect(parseCryptenrollList("SLOT TYPE    \n   0 password\n   2 tpm2\n   3 recovery\n")).toEqual([{ slot: 0, type: "password" }, { slot: 2, type: "tpm2" }, { slot: 3, type: "recovery" }]);
    expect(parseNmActive("802-11-wireless:activated\n")).toEqual({ wifi: true, other: false });
    expect(hasWindowsBootEntry("Boot0001  Windows Boot Manager\n")).toBe(true);
    expect(hasWindowsBootEntry("Boot0001* Fedora (Windows Boot Manager notes)\n")).toBe(false);
    expect(DiskStatus.safeParse({ v: 1, at: "x", devices: [{ dev: "/dev/nvme0n1p5", list: "", tokens: [], salt: "x" }] }).success).toBe(false);
    expect(diskCheck("not json").done).toBe(false);
    expect(diskCheck(JSON.stringify({ v: 1, at: "x", devices: [] })).available).toBe(false);
  });
});

describe("Welcome: the TPM step never runs systemd-cryptenroll", () => {
  it("shows the exact W4 command for the LUKS partition it found, and only shows it", () => {
    const m = machine({ files: { "/var/lib/purser/disk-unlock.json": disk("SLOT TYPE\n   0 password\n", []) } });
    const s = checkStep(m.probe, "disk");
    expect(s.state).toBe("todo");
    expect(s.command).toBe("run0 systemd-cryptenroll --tpm2-device=auto --tpm2-pcrs=7 --tpm2-with-pin=yes /dev/nvme0n1p5");
    expect(tpmCommand("/dev/sda1; reboot")).toBe("run0 systemd-cryptenroll --tpm2-device=auto --tpm2-pcrs=7 --tpm2-with-pin=yes /dev/nvme0n1pN");
  });
  it("no read, check, skip or close of Welcome runs it; Check on the disk starts only the listing unit", async () => {
    const m = machine({ files: { "/var/lib/purser/disk-unlock.json": null } });
    const writes: string[] = [];
    const ops = welcomeOps({ ...m.probe, write: (p) => { writes.push(p); }, isLink: () => false, list: () => [] } as OpsDeps);
    await ops.read();
    for (const step of STEP_IDS) { await ops.calls["welcome.check"]({ step }); await ops.calls["welcome.skip"]({ step, skip: true }); await ops.calls["welcome.skip"]({ step, skip: false }); }
    await ops.calls["welcome.check"]({});
    expect(m.calls.filter((c) => c.some((a) => /cryptenroll|cryptsetup|--tpm2|--wipe-slot|luksAddKey/.test(a)))).toEqual([]);
    expect(m.calls.filter((c) => c[0] === "systemctl")).toEqual([["systemctl", "start", "purser-disk-status.service"]]);
    expect(recheckCommand("disk")).toEqual({ cmd: "systemctl", args: ["start", "purser-disk-status.service"] });
    expect(new Set(writes)).toEqual(new Set([`${HOME}/.config/purser/welcome.json`]));
    const polkit = readFileSync(`${WS}/rootfs/usr/share/polkit-1/rules.d/50-purser.rules`, "utf8");
    expect(polkit).toMatch(/subject\.isInGroup\("purser-desktop"\) && subject\.local && subject\.active && \[[^\]]*"purser-disk-status\.service"/);
  });
  it("purser-disk-status calls systemd-cryptenroll with the device alone and keeps no salt, digest or key", () => {
    const dir = mkdtempSync(join(tmpdir(), "purser-disk-")), log = join(dir, "calls.log"), state = join(dir, "state");
    const bin = (name: string, body: string) => { writeFileSync(join(dir, name), `#!/bin/bash\n${body}\n`); chmodSync(join(dir, name), 0o755); };
    bin("lsblk", 'printf "/dev/nvme0n1 \\n/dev/nvme0n1p3 BitLocker\\n/dev/nvme0n1p5 crypto_LUKS\\n/dev/x;rm crypto_LUKS\\n"');
    bin("systemd-cryptenroll", `echo "systemd-cryptenroll $*" >> "${log}"; printf 'SLOT TYPE    \\n   0 password\\n   1 tpm2\\n'`);
    bin("cryptsetup", `echo "cryptsetup $*" >> "${log}"; echo '{"keyslots":{"0":{"kdf":{"salt":"c2FsdHNhbHQ="},"area":{"key_size":64}}},"tokens":{"0":{"type":"systemd-tpm2","keyslots":["1"],"tpm2-pin":true,"tpm2-pcrs":[7],"tpm2-blob":"QkxPQg==","tpm2-policy-hash":"abcd"}},"digests":{"0":{"digest":"ZGlnZXN0"}}}'`);
    const body = readFileSync(`${WS}/rootfs/usr/libexec/purser/purser-disk-status`, "utf8").replaceAll("/var/lib/purser", state).replace("/usr/bin/node -e", `${process.execPath} -e`);
    writeFileSync(join(dir, "s.sh"), body);
    const r = spawnSync("bash", [join(dir, "s.sh")], { encoding: "utf8", env: { ...process.env, PATH: `${dir}:${process.env.PATH}` } });
    expect(r.status, r.stderr).toBe(0);
    expect(readFileSync(log, "utf8").trim().split("\n")).toEqual(["systemd-cryptenroll /dev/nvme0n1p5", "cryptsetup luksDump --dump-json-metadata /dev/nvme0n1p5"]);
    const out = readFileSync(join(state, "disk-unlock.json"), "utf8");
    expect(out).not.toMatch(/salt|digest|blob|policy-hash|c2FsdHNhbHQ|QkxPQg/);
    expect(diskCheck(out)).toMatchObject({ done: true, dev: "/dev/nvme0n1p5" });
    for (const line of body.split("\n").filter((l) => /systemd-cryptenroll /.test(l) && !l.trim().startsWith("#"))) expect(line).toMatch(/systemd-cryptenroll "\$d" 2>/);
    expect(readFileSync(`${WS}/rootfs/usr/lib/systemd/system/purser-disk-status.service`, "utf8")).toMatch(/^ExecStart=\/usr\/libexec\/purser\/purser-disk-status$/m);
  });
});

describe("Move from Windows: nothing is ever written to Windows", () => {
  const mounts = parseMountinfo("29 1 259:5 / / rw,relatime shared:1 - btrfs /dev/mapper/luks-root rw\n61 29 259:3 / /run/media/owner/Windows ro,nosuid,nodev - ntfs3 /dev/nvme0n1p3 ro\n62 29 259:9 / /home/owner/Windows/C ro - ntfs3 /dev/nvme0n1p4 ro\n70 29 8:1 / /home/owner/odd\\040dir rw - vfat /dev/sda1 rw\n");
  it("writeAllowed: only under ~/Windows, on this machine's own disk, never through a link or under a source", () => {
    expect(mounts.map((m) => m.at)).toContain("/home/owner/odd dir");
    expect(writeAllowed("/home/owner/Windows/Documents/a.txt", HOME, mounts)).toEqual({ ok: true });
    for (const bad of ["/run/media/owner/Windows/Users/Max/x", "/home/owner/Windows/C/Users/x", "/home/owner/Windows/../.bashrc", "/home/owner/Documents/x", "/media/x", "relative/Windows/x", "/home/owner/odd dir/Windows"]) expect(writeAllowed(bad, HOME, mounts).ok, bad).toBe(false);
    expect(writeAllowed("/home/owner/Windows/Documents/a", HOME, [], (p) => p === "/home/owner/Windows/Documents").ok).toBe(false);
    expect(writeAllowed("/home/owner/Windows/x", HOME, [{ at: "/home/owner", fstype: "fuseblk" }]).ok).toBe(false);
  });
  it("the desk refuses to start an import when ~/Windows is on NTFS or is a link, and writes only its own state and ~/Windows", async () => {
    const writes: string[] = [], calls: string[][] = [];
    const base = (mountinfo: string, link: boolean): OpsDeps => ({
      home: HOME, user: "owner", now: () => new Date(NOW), doctor: () => null, settings: () => ({ cloud_host: null, claude_model: null }), sealed: () => false, exists: () => false, list: () => [],
      isLink: (p) => link && p === `${HOME}/Windows`,
      read: (p) => (p === "/proc/self/mountinfo" ? mountinfo : p === `${HOME}/Windows/Bookmarks` ? JSON.stringify({ roots: { bookmark_bar: { type: "folder", name: "Bar", children: [{ type: "url", name: "Purser", url: "https://example.com" }] } } }) : p.endsWith("last-bookmarks.json") ? JSON.stringify({ unit: "purser-migrate@bookmarks.stick.sda1.service", what: "bookmarks", source: "stick", at: "2026-12-20T08:00:00.000Z", recorded: false }) : null),
      write: (p) => { writes.push(p); },
      run: (cmd, args) => { calls.push([cmd, ...args]); return { status: 0, stdout: args.includes("show") ? "ActiveState=inactive\nResult=success\n" : "" }; },
    });
    const ntfs = migrateOps(base("29 1 0:1 / / rw - btrfs x rw\n40 29 0:2 / /home/owner rw - ntfs3 /dev/nvme0n1p3 rw\n", false));
    expect(await ntfs.calls["migrate.import"]({ what: "documents", source: "windows" })).toMatchObject({ ok: false, code: "refused" });
    expect((await migrateOps(base("29 1 0:1 / / rw - btrfs x rw\n", true)).calls["migrate.import"]({ what: "documents", source: "stick", dev: "/dev/sda1" }))).toMatchObject({ ok: false, code: "refused" });
    expect(calls.filter((c) => c.includes("start") || c.includes("--no-block"))).toEqual([]);
    // On a sound home: the unit starts (no-block), the finished bookmarks become bookmarks.html under ~/Windows, once.
    const fine = migrateOps(base("29 1 0:1 / / rw - btrfs x rw\n", false));
    expect(await fine.calls["migrate.import"]({ what: "documents", source: "stick", dev: "/dev/sda1" })).toMatchObject({ ok: true });
    expect(calls).toContainEqual(["systemctl", "--user", "start", "--no-block", "purser-migrate@documents.stick.sda1.service"]);
    await fine.calls["migrate.progress"]();
    for (const w of writes) expect(w.startsWith(`${HOME}/Windows/`) || w.startsWith(`${HOME}/.local/state/purser/migrate/`), w).toBe(true);
    expect(writes).toContain(`${HOME}/Windows/bookmarks.html`);
  });
  // purser-migrate itself, with fake udisksctl, lsblk, findmnt and rsync in PATH: the mount is read-only, every write
  // lands under $HOME/Windows, and an NTFS home, a link or a BitLocker volume stops it before anything is copied.
  function migrate(o: { fstype?: string; homeFs?: string; link?: boolean; what?: string } = {}) {
    const dir = mkdtempSync(join(tmpdir(), "purser-migrate-")), log = join(dir, "calls.log"), home = join(dir, "home"), mnt = join(dir, "mnt");
    mkdirSync(join(mnt, "Users/Max/Documents"), { recursive: true });
    mkdirSync(join(mnt, "Users/Public"), { recursive: true });
    writeFileSync(join(mnt, "Users/Max/Documents/report.txt"), "q4");
    writeFileSync(join(mnt, "Wi-Fi-Purser HQ.xml"), "<WLANProfile/>");
    mkdirSync(home, { recursive: true });
    if (o.link) symlinkSync(mnt, join(home, "Windows"));
    const bin = (name: string, body: string) => { writeFileSync(join(dir, name), `#!/bin/bash\n${body}\n`); chmodSync(join(dir, name), 0o755); };
    bin("udisksctl", `echo "udisksctl $*" >> "${log}"; [ "$1" = mount ] && echo "Mounted $3 at ${mnt}."; exit 0`);
    bin("lsblk", `echo "${o.fstype ?? "ntfs"}"`);
    bin("findmnt", `case " $* " in *" --source "*) exit 1 ;; *" --target "*) echo "${o.homeFs ?? "btrfs"}" ;; esac`);
    bin("rsync", `echo "rsync $*" >> "${log}"; echo " 1,024 100%  1.00MB/s 0:00:00 (xfr#1, to-chk=0/1)"; printf 'Number of regular files transferred: 1\\nTotal transferred file size: 2 bytes\\n'`);
    const r = spawnSync("bash", [`${WS}/rootfs/usr/libexec/purser/purser-migrate`, o.what ?? "documents.windows.nvme0n1p3"], { encoding: "utf8", env: { ...process.env, HOME: home, PATH: `${dir}:${process.env.PATH}` } });
    const calls = existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : [];
    return { r, calls, home, mnt };
  }
  it("purser-migrate mounts read-only and writes only under ~/Windows", () => {
    const { r, calls, home, mnt } = migrate();
    expect(r.status, r.stderr).toBe(0);
    expect(calls[0]).toBe("udisksctl mount -b /dev/nvme0n1p3 -o ro,noexec,nosuid,nodev");
    const rs = calls.filter((c) => c.startsWith("rsync "));
    expect(rs).toHaveLength(1);
    expect(rs[0]).toContain(`${mnt}/Users/Max/Documents/ ${home}/Windows/Documents/`);
    expect(rs[0]).toMatch(/--no-links/);
    expect(calls).toContain("udisksctl unmount -b /dev/nvme0n1p3");
    expect(parseRsync(readFileSync(join(home, ".local/state/purser/migrate/documents.log"), "utf8"))).toEqual({ percent: 100, files: 1, bytes: 2, skipped: 0 });
  });
  it("Wi-Fi exports come from the stick only (DPAPI on Windows), kept 0600; the inventory counts without copying", () => {
    const w = migrate({ what: "wifi.stick.sda1", fstype: "exfat" });
    expect(w.r.status, w.r.stderr).toBe(0);
    expect((spawnSync("stat", ["-c", "%a", join(w.home, "Windows/wifi/Wi-Fi-Purser HQ.xml")], { encoding: "utf8" }).stdout.trim())).toBe("600");
    expect(migrate({ what: "wifi.windows.nvme0n1p3" }).r.stderr).toMatch(/DPAPI/);
    const inv = migrate({ what: "inventory.windows.nvme0n1p3" });
    expect(inv.r.status, inv.r.stderr).toBe(0);
    expect(parseInventory(readFileSync(join(inv.home, ".local/state/purser/migrate/inventory-windows.tsv"), "utf8"))).toEqual([{ id: "Documents", what: "documents", files: 1, bytes: 2 }]);
    expect(existsSync(join(inv.home, "Windows"))).toBe(false);
  });
  it("refuses an NTFS home, a ~/Windows link and a BitLocker volume before copying anything", () => {
    const ntfs = migrate({ homeFs: "ntfs3" });
    expect(ntfs.r.status).toBe(3);
    expect(ntfs.calls.filter((c) => c.startsWith("rsync"))).toEqual([]);
    const link = migrate({ link: true });
    expect(link.r.status).toBe(3);
    expect(link.calls.filter((c) => c.startsWith("rsync"))).toEqual([]);
    const bl = migrate({ fstype: "BitLocker" });
    expect(bl.r.status).toBe(1);
    expect(bl.r.stderr).toMatch(/BitLocker: left untouched/);
    expect(bl.calls).toEqual([]);
    for (const bad of ["documents.windows.sda1;reboot", "registry.windows.auto", "documents.c:.auto", "documents.windows.../etc"]) expect(migrate({ what: bad }).r.status, bad).toBe(2);
  });
});

describe("Move from Windows: what it finds and reports", () => {
  it("tells the internal Windows volume from the stick; BitLocker is listed and left alone", () => {
    const lsblk = JSON.stringify({ blockdevices: [
      { name: "nvme0n1", fstype: null, label: null, size: "953G", parttypename: null, mountpoint: null, tran: "nvme", hotplug: false, rm: false, children: [
        { name: "nvme0n1p3", fstype: "BitLocker", label: null, size: "412G", parttypename: "Microsoft basic data", mountpoint: null },
        { name: "nvme0n1p4", fstype: "ntfs", label: "Recovery", size: "750M", parttypename: "Windows recovery environment", mountpoint: null } ] },
      { name: "sda", fstype: null, label: null, size: "58G", parttypename: null, mountpoint: null, tran: "usb", hotplug: true, rm: true, children: [{ name: "sda1", fstype: "ntfs", label: "PURSER-MOVE", size: "58G", parttypename: null, mountpoint: null }] },
      { name: "sdb", fstype: null, label: null, size: "8G", parttypename: null, mountpoint: null, tran: "usb", hotplug: "1", rm: "1", children: [{ name: "sdb1", fstype: "BitLocker", label: "TOGO", size: "8G", parttypename: null, mountpoint: null }] },
    ] });
    const c = classify(lsblk);
    expect(c.windows.map((v) => [v.dev, v.state])).toEqual([["/dev/nvme0n1p3", "bitlocker"]]);
    expect(c.sticks.map((s) => [s.dev, s.state])).toEqual([["/dev/sda1", "readable"], ["/dev/sdb1", "bitlocker"]]);
    expect(() => classify('{"blockdevices":"x"}')).toThrow();
  });
  it("progress, counters and the Wi-Fi report come from the tools' own words; no password leaves the report", () => {
    expect(parseRsync("  3,145,728  42%  10.00MB/s    0:00:12 (xfr#12, to-chk=100/200)\r  7,340,032  97%  9.1MB/s 0:00:01\nskipping non-regular file \"x\"\nNumber of regular files transferred: 1,874\nTotal transferred file size: 2,318,406,112 bytes\n")).toEqual({ percent: 97, files: 1874, bytes: 2318406112, skipped: 1 });
    expect(unitState("ActiveState=activating\nResult=success\n")).toBe("running");
    expect(unitState("ActiveState=failed\nResult=exit-code\n")).toBe("failed");
    expect(unitState("ActiveState=inactive\nResult=success\n")).toBe("done");
    const xml = (auth: string, prot: string) => `<WLANProfile><name>Purser HQ</name><authentication>${auth}</authentication><protected>${prot}</protected><keyMaterial>hunter2-not-real</keyMaterial></WLANProfile>`;
    const r = wifiReport([{ name: "Wi-Fi-a.xml", xml: xml("WPA2PSK", "false") }, { name: "Wi-Fi-b.xml", xml: xml("WPA2PSK", "true") }, { name: "Wi-Fi-c.xml", xml: '<!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/shadow">]><name>&e;</name>' }]);
    expect(r.map((x) => x.ok)).toEqual([true, false, false]);
    expect(JSON.stringify(r)).not.toContain("hunter2");
  });
  it("refuses malformed inputs: steps, imports, devices, sources, unit names and the inventory's lines", async () => {
    const m = machine();
    const ops = welcomeOps({ ...m.probe, write: () => undefined, isLink: () => false, list: () => [] } as OpsDeps);
    for (const b of [{ step: "nope" }, { step: "__proto__" }, { step: "disk", skip: "yes" }, { step: "disk", skip: true, done: true }, "disk", [1]]) expect(await ops.calls["welcome.skip"](b), JSON.stringify(b)).toMatchObject({ ok: false, code: "bad_step" });
    for (const b of [{ step: "constructor" }, { step: "disk", extra: 1 }]) expect(await ops.calls["welcome.check"](b)).toMatchObject({ ok: false });
    const mo = migrateOps({ ...m.probe, write: () => undefined, isLink: () => false, list: () => [] } as OpsDeps);
    for (const b of [{ what: "registry" }, { what: "documents", source: "c:" }, { what: "documents", dev: "/dev/sda1;reboot" }, { what: "documents", dev: "/dev/../etc" }, { what: "documents", extra: 1 }, { what: "wifi", source: "stick" }]) expect(await mo.calls["migrate.import"](b), JSON.stringify(b)).toMatchObject({ ok: false });
    expect(await mo.calls["migrate.inventory"]({ source: "stick" })).toMatchObject({ ok: false });
    expect(ImportBody.safeParse({ what: "documents", dev: "/dev/nvme0n1p3" }).success).toBe(true);
    expect(unitInstance({ what: "documents", source: "windows" })).toBe("purser-migrate@documents.windows.auto.service");
    expect(parseInventory("Documents\t3\t10\n../etc\t1\t1\nwifi\t-1\t0\nDocuments\t1\t1; rm -rf /\n")).toEqual([{ id: "Documents", what: "documents", files: 3, bytes: 10 }]);
  });
});

describe("the apps", () => {
  it("every new call is in the registry and answers in the sample; Welcome there is a real checklist", async () => {
    for (const id of ["welcome.skip", "welcome.check", "migrate.inventory", "migrate.progress"]) { expect(CALL_IDS as readonly string[]).toContain(id); expect(ACTIONS.some((a) => a.id === `call.${id}`)).toBe(true); }
    const b = sampleBackend(NOW);
    const w = await b.reads.welcome() as { steps: { id: string; state: string }[]; progress: { done: number; total: number } };
    expect(w.steps.map((s) => s.id)).toEqual([...STEP_IDS]);
    expect(w.steps.find((s) => s.id === "disk")!.state).toBe("todo");
    expect(w.steps.find((s) => s.id === "fingerprint")!.state).toBe("todo");
    expect(w.progress.done).toBeLessThan(w.progress.total);
    const mv = await b.reads.migrate() as { volumes: { state: string }[]; sticks: { state: string }[]; inventory: { stick: unknown[] } };
    expect(mv.volumes.map((v) => v.state)).toEqual(["bitlocker"]);
    expect(mv.sticks.map((v) => v.state)).toEqual(["readable"]);
    expect(mv.inventory.stick.length).toBeGreaterThan(0);
    const role = { role: "operator" as const };
    expect(await b.calls["welcome.skip"]({ step: "fingerprint", skip: true }, role)).toMatchObject({ ok: true, data: { state: "skipped" } });
    expect(await b.calls["migrate.import"]({ what: "documents", source: "stick", dev: "/dev/sda1" }, role)).toMatchObject({ ok: true });
    await b.calls["migrate.progress"]({}, role);
    const after = await b.reads.welcome() as { steps: { id: string; state: string }[] };
    expect(after.steps.find((s) => s.id === "migrate")!.state).toBe("done");
    const desk = readFileSync(`${WS}/ui/desk.js`, "utf8");
    expect(desk).toContain('act("call.welcome.check"');
    expect(desk).toContain('act("call.welcome.skip"');
    expect(desk).toContain('act("call.migrate.inventory"');
    expect(desk).toMatch(/Purser never runs this for you/);
  });
});
