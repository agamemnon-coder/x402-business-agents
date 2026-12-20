// The sample machine behind Welcome and Move from Windows (src/welcome.ts, src/winmove.ts, src/welcomeOps.ts) for the
// preview and the tests: the owner's dual-boot ThinkPad on its first day, as the commands would print it, through the
// real parsers and the real ops. Skips, imports and their progress are kept in memory. Made up; nothing is run.
import type { DoctorReport } from "../src/doctor.js";
import { migrateOps, welcomeOps, type OpsDeps } from "../src/welcomeOps.js";

const HOME = "/home/owner";
const LSBLK = JSON.stringify({ blockdevices: [
  { name: "nvme0n1", fstype: null, label: null, size: "953.9G", parttypename: null, mountpoint: null, tran: "nvme", hotplug: false, rm: false, children: [
    { name: "nvme0n1p1", fstype: "vfat", label: "SYSTEM", size: "260M", parttypename: "EFI System", mountpoint: "/boot/efi" },
    { name: "nvme0n1p2", fstype: null, label: null, size: "16M", parttypename: "Microsoft reserved", mountpoint: null },
    { name: "nvme0n1p3", fstype: "BitLocker", label: null, size: "412G", parttypename: "Microsoft basic data", mountpoint: null },
    { name: "nvme0n1p4", fstype: "ntfs", label: "Recovery", size: "750M", parttypename: "Windows recovery environment", mountpoint: null },
    { name: "nvme0n1p5", fstype: "crypto_LUKS", label: null, size: "540G", parttypename: "Linux filesystem", mountpoint: null },
  ] },
  { name: "sda", fstype: null, label: null, size: "57.7G", parttypename: null, mountpoint: null, tran: "usb", hotplug: true, rm: true, children: [
    { name: "sda1", fstype: "exfat", label: "PURSER-MOVE", size: "57.7G", parttypename: "Microsoft basic data", mountpoint: "/run/media/owner/PURSER-MOVE" },
  ] },
] });
const INVENTORY = "Documents\t1874\t2318406112\nDesktop\t96\t48120332\nPictures\t3311\t9120554410\nbookmarks\t1\t182330\nwifi\t3\t0\n";
const WIFI = (ssid: string, auth: string, key: string | null) => `<?xml version="1.0"?>\n<WLANProfile xmlns="http://www.microsoft.com/networking/WLAN/profile/v1"><name>${ssid}</name><MSM><security><authEncryption><authentication>${auth}</authentication><encryption>AES</encryption></authEncryption>${key === null ? "" : `<sharedKey><keyType>passPhrase</keyType><protected>false</protected><keyMaterial>${key}</keyMaterial></sharedKey>`}</security></MSM></WLANProfile>`;
const DISK = JSON.stringify({ v: 1, at: "2026-12-20T08:52:10.000Z", devices: [{ dev: "/dev/nvme0n1p5", list: "SLOT TYPE    \n   0 password\n", tokens: [] }] });

export function sampleWelcomeDeps(now: number): OpsDeps {
  const files = new Map<string, string>([
    ["/etc/security/purser-u2f-keys", ""],
    ["/var/lib/purser/disk-unlock.json", DISK],
    [`${HOME}/.local/state/purser/migrate/inventory-stick.tsv`, INVENTORY],
    [`${HOME}/Windows/wifi/Wi-Fi-Purser HQ.xml`, WIFI("Purser HQ", "WPA3SAE", "sample-passphrase-not-real")],
    [`${HOME}/Windows/wifi/Wi-Fi-Phone hotspot.xml`, WIFI("Phone hotspot", "WPA2PSK", "sample-hotspot-not-real")],
    [`${HOME}/Windows/wifi/Wi-Fi-Office 802.1X.xml`, WIFI("Office 802.1X", "WPA2", null)],
    ["/proc/self/mountinfo", "29 1 259:5 / / rw,relatime shared:1 - btrfs /dev/mapper/luks-root rw\n61 29 8:1 / /run/media/owner/PURSER-MOVE ro,nosuid,nodev - exfat /dev/sda1 ro\n"],
  ]);
  const started = new Set<string>();
  const doctor: DoctorReport = { v: 1, at: new Date(now - 26 * 60_000).toISOString(), as: "user", overall: "warn", summary: { ok: 41, warn: 2, bad: 0 }, checks: [] };
  return {
    home: HOME, user: "owner",
    run: (cmd, args) => {
      if (cmd === "lsblk") return { status: 0, stdout: LSBLK };
      if (cmd === "fprintd-list") return { status: 0, stdout: "found 1 devices\nDevice at /net/reactivated/Fprint/Device/0\nUsing device /net/reactivated/Fprint/Device/0\nUser owner has no fingers enrolled for Synaptics Sensors.\n" };
      if (cmd === "nmcli") return { status: 0, stdout: "802-11-wireless:activated\nloopback:activated\n" };
      if (cmd === "efibootmgr") return { status: 0, stdout: "BootCurrent: 0009\nBoot0001* Windows Boot Manager\tHD(1,GPT,…)/\\EFI\\Microsoft\\Boot\\bootmgfw.efi\nBoot0009* Purser OS\tHD(1,GPT,…)/\\EFI\\fedora\\shimx64.efi\n" };
      // An import the sample "started" has finished at once; one never started reads as never run.
      if (cmd === "systemctl" && args.includes("show")) return { status: 0, stdout: started.has(args[args.length - 1]!) ? "ActiveState=inactive\nResult=success\n" : "ActiveState=inactive\nResult=\n" };
      if (cmd === "systemctl" && args.includes("start")) { started.add(args[args.length - 1]!); return { status: 0, stdout: "" }; }
      return { status: 0, stdout: "" };
    },
    read: (p) => files.get(p) ?? null,
    write: (p, text) => { files.set(p, text); },
    exists: (p) => files.has(p),
    isLink: () => false,
    list: (dir) => [...files.keys()].filter((k) => k.startsWith(`${dir}/`) && !k.slice(dir.length + 1).includes("/")).map((k) => k.slice(dir.length + 1)),
    doctor: () => doctor,
    settings: () => ({ cloud_host: "purser-cloud.example", claude_model: "claude-opus-5-5" }),
    sealed: (n) => n === "purser-cloud" || n === "purser-claude",
    now: () => new Date(now),
  };
}

/** Welcome and Move from Windows on the sample machine: one in-memory machine shared by both. */
export function sampleWelcome(now: number) {
  const d = sampleWelcomeDeps(now);
  return { welcome: welcomeOps(d), migrate: migrateOps(d) };
}
