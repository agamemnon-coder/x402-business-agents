// The sample machine behind Purser Settings' system pages (src/systemSettings.ts) for the preview and the tests: the
// commands' own output, as a ThinkPad X1 Carbon on Fedora Silverblue would print it, through the real parsers and the
// real planSet(). Changes are kept in memory, so a press on a page shows its effect. Made up; nothing is run.
import type { Run, SystemDeps } from "../src/systemSettings.js";
import { SIGNIN_PATHS, signinKeys } from "../src/signin.js";

/** The sample's login keys (pam_u2f's format): two made-up credentials for "owner", none of them a real key. */
export const SAMPLE_U2F = ["c2FtcGxlLWtleS1oYW5kbGUtcHJpbWFyeQ,c2FtcGxlLXB1YmxpYy1rZXktcHJpbWFyeQ,es256,+presence", "c2FtcGxlLWtleS1oYW5kbGUtc3BhcmU,c2FtcGxlLXB1YmxpYy1rZXktc3BhcmU,es256,+presence+pin"];

/** One answer per read command, as the program prints it (tests parse these too). */
export const SAMPLE_OUT = {
  wifiScan: "*:Purser HQ:WPA3:82:36\n :Purser HQ:WPA3:61:1\n :Cafe Centraal:--:54:6\n :Ziggo-5G\\:Home:WPA2:40:44\n :DIRECT-7f-HP M283:WPA2:22:11\n",
  wifiSaved: "Purser HQ:3f6a2c1e-8b0d-4c55-9a1e-2d7b9e0c4f11:802-11-wireless:yes:yes\nPhone hotspot:9b2e7d40-1c3a-4e8f-a6b5-0d9c8e7f6a51:802-11-wireless:no:no\nwg-purser:1d2c3b4a-5e6f-4a7b-8c9d-0e1f2a3b4c5d:wireguard:no:no\nlo:6e7f8a9b-0c1d-4e2f-9a3b-4c5d6e7f8a9b:loopback:no:yes\n",
  btShow: "Controller 3C:21:9C:4E:7A:10 (public)\n\tManufacturer: 0x0002 (2)\n\tVersion: 0x0d (13)\n\tName: purser-x1\n\tAlias: purser-x1\n\tClass: 0x007c010c (8126732)\n\tPowered: yes\n\tPowerState: on\n\tDiscoverable: no\n\tDiscoverableTimeout: 0x000000b4 (180)\n\tPairable: yes\n\tUUID: Audio Source              (0000110a-0000-1000-8000-00805f9b34fb)\n\tDiscovering: no\n",
  btPaired: "Device 88:C9:E8:1A:2B:3C WH-1000XM5\nDevice D0:3A:7C:11:22:33 MX Keys Mini\n",
  btConnected: "Device 88:C9:E8:1A:2B:3C WH-1000XM5\n",
  btInfo: "Device 88:C9:E8:1A:2B:3C (public)\n\tName: WH-1000XM5\n\tPaired: yes\n\tConnected: yes\n\tBattery Percentage: 0x46 (70)\n",
  wpOut: "Volume: 0.45\n",
  wpIn: "Volume: 0.60 [MUTED]\n",
  sinks: JSON.stringify([{ index: 51, state: "RUNNING", name: "alsa_output.pci-0000_00_1f.3-platform-skl_hda_dsp_generic.HiFi__Speaker__sink", description: "Speakers", mute: false }, { index: 88, state: "SUSPENDED", name: "bluez_output.88_C9_E8_1A_2B_3C.1", description: "WH-1000XM5", mute: false }]),
  defaultSink: "alsa_output.pci-0000_00_1f.3-platform-skl_hda_dsp_generic.HiFi__Speaker__sink\n",
  profiles: "  performance:\n    CpuDriver:\tintel_pstate\n    PlatformDriver:\tplatform_profile\n    Degraded:   no\n\n* balanced:\n    CpuDriver:\tintel_pstate\n    PlatformDriver:\tplatform_profile\n\n  power-saver:\n    CpuDriver:\tintel_pstate\n    PlatformDriver:\tplatform_profile\n",
  upower: "  native-path:          (null)\n  power supply:         yes\n  updated:              Sun 20 Dec 2026 09:41:12 CET (8 seconds ago)\n  has history:          no\n  has statistics:       no\n  battery\n    present:             yes\n    state:               discharging\n    warning-level:       none\n    energy:              41.2 Wh\n    energy-full:         52.1 Wh\n    energy-rate:         6.4 W\n    charge-cycles:       N/A\n    time to empty:       6.4 hours\n    percentage:          79%\n    icon-name:          'battery-full-symbolic'\n",
  localectl: "System Locale: LANG=nl_NL.UTF-8\n    VC Keymap: us\n   X11 Layout: us\n  X11 Variant: altgr-intl\n",
  sources: "[('xkb', 'us+altgr-intl'), ('xkb', 'nl')]\n",
  fprintd: "found 1 devices\nDevice at /net/reactivated/Fprint/Device/0\nUsing device /net/reactivated/Fprint/Device/0\nFingerprints for user owner on Synaptics Sensors (press):\n - #0: right-index-finger\n",
  bootc: JSON.stringify({ apiVersion: "org.containers.bootc/v1", kind: "BootcHost", status: { staged: null, booted: { image: { image: { image: "ghcr.io/agamemnon-coder/purser-os-workstation:stable", transport: "registry", signature: { ostreeRemote: "purser" } }, version: "45.20261203.0", timestamp: "2026-12-03T04:12:09Z", imageDigest: "sha256:5f1d7a0e4b3c2d1e0f9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a0b9c8d7e" } }, rollback: { image: { image: { image: "ghcr.io/agamemnon-coder/purser-os-workstation:stable", transport: "registry", signature: { ostreeRemote: "purser" } }, version: "45.20261126.0", timestamp: "2026-11-26T04:10:44Z", imageDigest: "sha256:0a9b8c7d6e5f4a3b2c1d0e9f8a7b6c5d4e3f2a1b0c9d8e7f6a5b4c3d2e1f0a9b" } } } }),
  remotes: "flathub\thttps://dl.flathub.org/repo/\tverified\n",
  apps: "org.mozilla.Thunderbird\tThunderbird\t140.6.0esr\tflathub\norg.signal.Signal\tSignal\t7.82.0\tflathub\norg.libreoffice.LibreOffice\tLibreOffice\t25.8.4.2\tflathub\n",
  osRelease: 'NAME="Purser OS Workstation"\nPRETTY_NAME="Purser OS Workstation 45"\nVERSION_ID=45\nIMAGE_VERSION="45.20261203.0"\nID=fedora\n',
};

const v = (type: string, data: unknown) => ({ type, data });
/** Mutter's GetCurrentState for the X1's 2880×1800 OLED panel alone, as `busctl --json=short` prints it. */
export function displayStateJson(mode: string, scale: number): string {
  const modes = [["2880x1800@120.000", 2880, 1800, 120.0, 1.75], ["2880x1800@60.000", 2880, 1800, 60.0, 1.75], ["1920x1200@60.000", 1920, 1200, 60.0, 1.25]] as const;
  const ms = modes.map(([id, w, h, hz, pref]) => [id, w, h, hz, pref, [1, 1.25, 1.5, 1.75, 2], { ...(id === mode ? { "is-current": v("b", true) } : {}), ...(id === modes[0][0] ? { "is-preferred": v("b", true) } : {}) }]);
  const spec = ["eDP-1", "SDC", "0x419f", "0x00000000"];
  return JSON.stringify({ type: "ua((ssss)a(siiddada{sv})a{sv})a(iiduba(ssss)a{sv})a{sv}", data: [41, [[spec, ms, { "is-builtin": v("b", true), "display-name": v("s", "Built-in display") }]], [[0, 0, scale, 0, true, [spec], {}]], { "layout-mode": v("u", 1), "supports-changing-layout-mode": v("b", true) }] });
}

/** The sample machine's commands; `rfkill` is the sample backend's own radio state, so Radios and these pages agree. */
export function sampleSystem(rfkill: () => string, look: "day" | "night" = "day"): SystemDeps {
  const st = { wifiActive: true as boolean, saved: SAMPLE_OUT.wifiSaved, paired: SAMPLE_OUT.btPaired, connected: SAMPLE_OUT.btConnected, mode: "2880x1800@120.000", scale: 1.75, night: true, dayNight: { mode: "sun", day: "07:00", night: "19:00" }, look: look as string, out: 45, outMuted: false, inMuted: true, sink: SAMPLE_OUT.defaultSink.trim(), profile: "balanced", clock: "24h", fingers: true, u2f: [...SAMPLE_U2F] };
  const ok = (stdout: string) => ({ status: 0, stdout, stderr: "" }), fail = (stderr: string) => ({ status: 1, stdout: "", stderr });
  const run: Run = (cmd, a) => {
    const k = `${cmd} ${a.join(" ")}`;
    if (cmd === "rfkill") return ok(rfkill());
    if (cmd === "nmcli" && a[0] === "-t" && a.includes("wifi")) return ok(st.wifiActive ? SAMPLE_OUT.wifiScan : SAMPLE_OUT.wifiScan.replace(/^\*/, " "));
    if (cmd === "nmcli" && a[0] === "-t") return ok(st.saved.replace(/(Purser HQ:[^:]+:802-11-wireless:yes:)(yes|no)/, `$1${st.wifiActive ? "yes" : "no"}`));
    if (cmd === "nmcli" && a[0] === "connection") {
      const uuid = a[3] ?? "", line = st.saved.split("\n").find((l) => l.includes(uuid)) ?? "";
      if (a[1] === "up") { st.wifiActive = line.startsWith("Purser HQ"); return ok(""); }
      if (a[1] === "down") { st.wifiActive = false; return ok(""); }
      if (a[1] === "delete") { st.saved = st.saved.split("\n").filter((l) => !l.includes(uuid)).join("\n"); return ok(""); }
    }
    if (k === "bluetoothctl show") return ok(SAMPLE_OUT.btShow);
    if (k === "bluetoothctl devices Paired") return ok(st.paired);
    if (k === "bluetoothctl devices Connected") return ok(st.connected);
    if (cmd === "bluetoothctl" && a[0] === "info") return ok(a[1] === "88:C9:E8:1A:2B:3C" ? SAMPLE_OUT.btInfo : "");
    if (cmd === "bluetoothctl" && a[1]) {
      const line = st.paired.split("\n").find((l) => l.includes(a[1]!)) ?? "";
      if (a[0] === "connect") { if (!st.connected.includes(a[1])) st.connected += `${line}\n`; return ok(""); }
      if (a[0] === "disconnect" || a[0] === "remove") { st.connected = st.connected.split("\n").filter((l) => !l.includes(a[1]!)).join("\n"); if (a[0] === "remove") st.paired = st.paired.split("\n").filter((l) => !l.includes(a[1]!)).join("\n"); return ok(""); }
    }
    if (cmd === "bluetoothctl" && a[0] === "discoverable") return ok("");
    if (cmd === "busctl" && a.includes("GetCurrentState")) return ok(displayStateJson(st.mode, st.scale));
    if (cmd === "busctl" && a.includes("ApplyMonitorsConfig")) { st.scale = Number(a[12]); st.mode = a[17]!; return ok(""); }
    // `purser daynight` (src/dayNight.ts) on the sample's 4 Dec 2026, 15:08 in Amsterdam: night starts at 16:28.
    if (cmd === "purser" && a[1] === "status") return ok(JSON.stringify({ ...st.dayNight, phase: "day", look: st.look, next: st.dayNight.mode === "off" ? null : Date.UTC(2026, 11, 4, 15, 28), city: "Amsterdam" }));
    if (cmd === "purser" && a[1] === "set") { st.dayNight = { mode: a[2]!, day: a[3]!, night: a[4]! }; return ok("saved\n"); }
    if (cmd === "gsettings" && a[0] === "set" && a[2] === "color-scheme") { st.look = a[3] === "prefer-dark" ? "night" : "day"; return ok(""); }
    if (cmd === "gsettings" && a[0] === "writable") return ok(/idle-delay|lock-delay|lock-enabled|disable-lock-screen|show-in-lock-screen/.test(a[2]!) ? "false\n" : "true\n");
    if (cmd === "gsettings" && a[0] === "get") {
      const g: Record<string, string> = { "night-light-enabled": String(st.night), "night-light-temperature": "uint32 2700", "text-scaling-factor": "1.0", "clock-format": `'${st.clock}'`, sources: SAMPLE_OUT.sources, "idle-delay": "uint32 300", "lock-delay": "uint32 0", "lock-enabled": "true", "disable-lock-screen": "false", "show-in-lock-screen": "false", "sleep-inactive-ac-timeout": "1800", "sleep-inactive-battery-timeout": "900" };
      return g[a[2]!] !== undefined ? ok(`${g[a[2]!]}\n`) : fail("No such key");
    }
    if (cmd === "gsettings" && a[0] === "set") { if (a[2] === "night-light-enabled") st.night = a[3] === "true"; if (a[2] === "clock-format") st.clock = a[3]!.replace(/'/g, ""); return ok(""); }
    if (k === "wpctl get-volume @DEFAULT_AUDIO_SINK@") return ok(`Volume: ${(st.out / 100).toFixed(2)}${st.outMuted ? " [MUTED]" : ""}\n`);
    if (k === "wpctl get-volume @DEFAULT_AUDIO_SOURCE@") return ok(`Volume: 0.60${st.inMuted ? " [MUTED]" : ""}\n`);
    if (cmd === "wpctl" && a[0] === "set-volume") { st.out = Math.round(Number(a[2]) * 100); return ok(""); }
    if (cmd === "wpctl" && a[0] === "set-mute") { if (a[1] === "@DEFAULT_AUDIO_SINK@") st.outMuted = a[2] === "1"; else st.inMuted = a[2] === "1"; return ok(""); }
    if (cmd === "pactl" && a[0] === "--format=json") return ok(SAMPLE_OUT.sinks);
    if (k === "pactl get-default-sink") return ok(`${st.sink}\n`);
    if (cmd === "pactl" && a[0] === "set-default-sink") { st.sink = a[1]!; return ok(""); }
    if (k === "powerprofilesctl list") return ok(SAMPLE_OUT.profiles.replace("* balanced", "  balanced").replace(`  ${st.profile}:`, `* ${st.profile}:`));
    if (cmd === "powerprofilesctl" && a[0] === "set") { st.profile = a[1]!; return ok(""); }
    if (cmd === "upower") return ok(SAMPLE_OUT.upower);
    if (k === "localectl status") return ok(SAMPLE_OUT.localectl);
    if (cmd === "fprintd-list") return ok(st.fingers ? SAMPLE_OUT.fprintd : SAMPLE_OUT.fprintd.replace(/Fingerprints for user (\S+) on (.*) \(press\):\n.*\n/, "User $1 has no fingers enrolled for $2.\n"));
    if (cmd === "fprintd-delete") { st.fingers = false; return ok(""); }
    // The root helper (purser-signin-remove), as the gate would start it: the request line's words; it only removes.
    if (cmd === "purser-signin-remove" && a[0] === "fingerprints") { st.fingers = false; return ok(""); }
    if (cmd === "purser-signin-remove" && a[0] === "u2f" && st.u2f.length > 1) { const keep = st.u2f.filter((c) => signinKeys(`owner:${c}`, "owner")?.keys[0]?.id !== a[2]); if (keep.length === st.u2f.length - 1) { st.u2f = keep; return ok(""); } }
    if (k === "bootc status --json") return ok(SAMPLE_OUT.bootc);
    if (cmd === "systemctl") return ok("active\n");
    if (cmd === "flatpak" && a[0] === "remotes") return ok(SAMPLE_OUT.remotes);
    if (cmd === "flatpak" && a[0] === "list") return ok(SAMPLE_OUT.apps);
    return fail(`not in the sample: ${cmd}`);
  };
  const files: Record<string, string> = { "/usr/lib/os-release": SAMPLE_OUT.osRelease, "/sys/class/dmi/id/sys_vendor": "LENOVO\n", "/sys/class/dmi/id/product_name": "21KC0045MH\n", "/sys/class/dmi/id/product_version": "ThinkPad X1 Carbon Gen 12\n", "/sys/class/dmi/id/bios_version": "N3YET62W (1.27 )\n", "/proc/cpuinfo": "processor\t: 0\nmodel name\t: Intel(R) Core(TM) Ultra 7 155U\n", "/proc/meminfo": "MemTotal:       32480128 kB\n", "/etc/hostname": "purser-x1\n" };
  const signin = (p: string) => p === SIGNIN_PATHS.u2fKeys ? `owner:${st.u2f.join(":")}\n` : p === SIGNIN_PATHS.operatorKey ? `${JSON.stringify({ rp_id: "purser-os.settings", credential_id: "c2FtcGxlLW9wZXJhdG9yLWNyZWRlbnRpYWw", type: "es256" })}\n` : null;
  return { run, user: "owner", readText: (p) => files[p] ?? signin(p), exists: (p) => p in files || signin(p) !== null || p === SIGNIN_PATHS.operatorPin };
}
