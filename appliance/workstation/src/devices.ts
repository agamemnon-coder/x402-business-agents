/**
 * Purser Devices (IDEAS.md): the USB devices USBGuard sees and its verdict on each, the batteries and the charger from
 * /sys/class/power_supply, and how long the last boot took (systemd-analyze). Read only: commands run without a shell;
 * a device's name is text from the device itself, so it is parsed as one quoted string and never as more fields.
 */
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { bootWords, powerWords } from "./plainWords.js";

export interface Usb { n: number; policy: "allow" | "block" | "reject"; id: string; name: string; port: string; kinds: string[]; risk: string | null; hotplug: boolean }
const CLASS: Record<string, string> = { "01": "audio", "02": "network", "03": "input", "06": "camera", "07": "printer", "08": "storage", "09": "hub", "0a": "network", "0b": "security key", "0e": "camera", "e0": "wireless", "ef": "composite", "ff": "vendor" };

/** One quoted field of a usbguard rule: "…" with \" and \\ escapes; returns the value and where it ended. */
function quoted(s: string, at: number): [string, number] {
  let v = "", i = at + 1;
  for (; i < s.length && s[i] !== '"'; i++) { if (s[i] === "\\" && i + 1 < s.length) i++; v += s[i]; }
  return [[...v].filter((c) => c.charCodeAt(0) > 31 && c.charCodeAt(0) !== 127).join("").slice(0, 80), i + 1];
}
export function parseUsbguard(text: string): Usb[] {
  const out: Usb[] = [];
  for (const line of text.split("\n")) {
    const m = /^(\d+): (allow|block|reject) id ([0-9a-f]{4}:[0-9a-f]{4}) /.exec(line); if (!m) continue;
    const f: Record<string, string> = {}; let i = m[0].length, ifaces: string[] = [];
    while (i < line.length) {
      const k = /^\s*([a-z-]+) /.exec(line.slice(i)); if (!k) break; i += k[0].length;
      if (line[i] === '"') { const [v, j] = quoted(line, i); f[k[1]!] = v; i = j; }
      else if (line[i] === "{") { const e = line.indexOf("}", i); ifaces = line.slice(i + 1, e < 0 ? undefined : e).trim().split(/\s+/); i = e < 0 ? line.length : e + 1; }
      else { const e = line.indexOf(" ", i), v = line.slice(i, e < 0 ? undefined : e); if (k[1] === "with-interface") ifaces = [v]; i = e < 0 ? line.length : e; }
    }
    const kinds = [...new Set(ifaces.filter((x) => /^[0-9a-f]{2}:[0-9a-f]{2}:[0-9a-f]{2}$/.test(x)).map((x) => x === "03:01:01" ? "keyboard" : x === "03:01:02" ? "mouse" : CLASS[x.slice(0, 2)] ?? "other"))];
    if (kinds.includes("security key") && kinds.includes("keyboard")) kinds.splice(kinds.indexOf("keyboard"), 1); // a FIDO key's OTP side types; it is a key
    const policy = m[2] as Usb["policy"], kbd = kinds.includes("keyboard") && !kinds.includes("security key");
    out.push({ n: Number(m[1]), policy, id: m[3]!, name: f.name || m[3]!, port: f["via-port"] ?? "", kinds, hotplug: f["with-connect-type"] === "hotplug",
      risk: kbd && policy !== "allow" ? "a keyboard that was not enrolled: the shape of a keystroke-injection stick (blocked)" : kinds.includes("storage") && kinds.includes("keyboard") ? "storage that is also a keyboard" : kinds.includes("network") && policy !== "allow" ? "a network adapter that was not enrolled (blocked)" : null });
  }
  return out;
}

export interface Battery { name: string; percent: number; status: string; wear: number | null; cycles: number | null; limit: number | null; watts: number | null;
  /** False when the charge did not come: percent is then 0 and says nothing. */
  read: boolean; nowWh: number | null; fullWh: number | null }
const num = (v: string | undefined) => { const n = Number((v ?? "").trim()); return v !== undefined && v.trim() !== "" && Number.isFinite(n) ? n : null; };
export function parsePower(supplies: Record<string, Record<string, string>>): { batteries: Battery[]; ac: boolean | null } {
  const batteries: Battery[] = []; let ac: boolean | null = null;
  for (const [name, f] of Object.entries(supplies)) {
    const type = (f.type ?? "").trim();
    if (type === "Mains") { ac = (f.online ?? "").trim() === "1"; continue; }
    if (type !== "Battery") continue;
    const full = num(f.energy_full) ?? num(f.charge_full), design = num(f.energy_full_design) ?? num(f.charge_full_design);
    const pw = num(f.power_now) ?? (num(f.current_now) !== null && num(f.voltage_now) !== null ? (num(f.current_now)! * num(f.voltage_now)!) / 1e6 : null);
    const volt = num(f.voltage_now), wh = (e: number | null, c: number | null) => e !== null ? e / 1e6 : c !== null && volt !== null ? (c / 1e6) * (volt / 1e6) : null;
    batteries.push({ name, percent: Math.max(0, Math.min(100, num(f.capacity) ?? 0)), status: (f.status ?? "Unknown").trim().slice(0, 20), wear: full && design ? Math.max(0, Math.round(100 - (100 * full) / design)) : null, cycles: num(f.cycle_count), limit: num(f.charge_control_end_threshold), watts: pw === null ? null : Math.round(pw / 1e5) / 10, read: num(f.capacity) !== null, nowWh: wh(num(f.energy_now), num(f.charge_now)), fullWh: wh(num(f.energy_full), num(f.charge_full)) });
  }
  return { batteries, ac };
}

const dur = (s: string) => { let ms = 0, hit = false; for (const m of s.matchAll(/([\d.]+)(min|ms|s|h)/g)) { hit = true; const v = Number(m[1]); ms += m[2] === "h" ? v * 3_600_000 : m[2] === "min" ? v * 60_000 : m[2] === "s" ? v * 1000 : v; } return hit ? Math.round(ms) : null; };
export function parseBlame(text: string): { unit: string; ms: number }[] {
  const out: { unit: string; ms: number }[] = [];
  for (const l of text.split("\n")) { const m = /^\s*((?:[\d.]+(?:h|min|ms|s)\s*)+)\s+([\w@.:\\-]+)\s*$/.exec(l); if (!m) continue; const ms = dur(m[1]!); if (ms !== null) out.push({ unit: m[2]!.slice(0, 80), ms }); }
  return out.sort((a, b) => b.ms - a.ms).slice(0, 40);
}
export function parseBootTime(text: string): { phases: { phase: string; ms: number }[]; totalMs: number | null; graphicalMs: number | null } {
  const line = text.split("\n").find((l) => l.startsWith("Startup finished in")) ?? "";
  const phases = [...line.matchAll(/([\d.hmins ]+?)\s*\((firmware|loader|kernel|initrd|userspace)\)/g)].map((m) => ({ phase: m[2]!, ms: dur(m[1]!) ?? 0 }));
  const t = /=\s*([\d.hmins ]+)\s*$/.exec(line.split("\n")[0]!.trim());
  // "graphical.target reached after 9.8s in userspace.": the sign-in screen, without what still starts behind it.
  const g = /^graphical\.target reached after ([\d.hmins ]+?) in userspace/m.exec(text);
  return { phases, totalMs: t ? dur(t[1]!) : null, graphicalMs: g ? dur(g[1]!) : null };
}

const withWords = <P extends Parameters<typeof powerWords>[0], B extends Parameters<typeof bootWords>[0]>(power: P, boot: B) => ({ power, boot, words: { power: powerWords(power), boot: bootWords(boot) } });

type Run = (cmd: string, args: string[]) => { status: number | null; stdout: string };
export function devicesReader(o: { root?: string; run?: Run } = {}) {
  const root = o.root ?? "/", run: Run = o.run ?? ((c, a) => { const r = spawnSync(c, a, { encoding: "utf8", timeout: 6000 }); return { status: r.status, stdout: r.stdout ?? "" }; });
  return {
    read() {
      const u = run("usbguard", ["list-devices"]);
      const supplies: Record<string, Record<string, string>> = {}, base = join(root, "sys/class/power_supply");
      let names: string[] = []; try { names = readdirSync(base).slice(0, 8); } catch { /* none */ }
      for (const n of names) { const f: Record<string, string> = {}; for (const k of ["type", "online", "capacity", "status", "energy_now", "energy_full", "energy_full_design", "charge_now", "charge_full", "charge_full_design", "cycle_count", "charge_control_end_threshold", "power_now", "current_now", "voltage_now"]) { try { f[k] = readFileSync(join(base, n, k), "utf8").slice(0, 64); } catch { /* absent */ } } supplies[n] = f; }
      const t = run("systemd-analyze", ["time"]), b = run("systemd-analyze", ["blame", "--no-pager"]);
      return { usb: u.status === 0 ? parseUsbguard(u.stdout) : [], usbNote: u.status === 0 ? null : "USBGuard did not answer (usbguard list-devices needs the IPC permission for this user)", ...withWords(parsePower(supplies), { ...parseBootTime(t.stdout), blame: parseBlame(b.stdout) }) };
    },
  };
}

/** The sample machine (renders and tests only). */
export function sampleDevices(_now: number) {
  const usb = parseUsbguard([`1: allow id 1d6b:0002 serial "" name "xHCI Host Controller" hash "a" via-port "usb1" with-interface 09:00:00 with-connect-type ""`, `2: allow id 1d6b:0003 serial "" name "xHCI Host Controller" hash "b" via-port "usb2" with-interface 09:00:00 with-connect-type ""`, `3: allow id 1050:0407 serial "" name "Security key (sample)" hash "c" via-port "1-3" with-interface { 03:00:00 0b:00:00 } with-connect-type "hotplug"`, `4: allow id 04f2:b6ea serial "" name "Integrated Camera (sample)" hash "d" via-port "1-8" with-interface { 0e:01:00 0e:02:00 } with-connect-type "hardwired"`, `5: block id 05ac:024f serial "" name "USB Keyboard (sample)" hash "e" via-port "1-2" with-interface { 03:01:01 03:00:00 } with-connect-type "hotplug"`, `6: block id 0781:5583 serial "" name "Ultra Fit (sample)" hash "f" via-port "1-1" with-interface 08:06:50 with-connect-type "hotplug"`].join("\n"));
  return { usb, usbNote: null, ...withWords({ batteries: [{ name: "BAT0", percent: 79, status: "Discharging", wear: 10, cycles: 212, limit: 80, watts: 6.4, read: true, nowWh: 41.2, fullWh: 52.1 }], ac: false },
    { phases: [{ phase: "firmware", ms: 3112 }, { phase: "loader", ms: 1201 }, { phase: "kernel", ms: 1500 }, { phase: "initrd", ms: 4022 }, { phase: "userspace", ms: 10200 }], totalMs: 20035, graphicalMs: 9800,
      blame: [["NetworkManager-wait-online.service", 5120], ["fwupd.service", 2210], ["purser-integrity.service", 1840], ["systemd-cryptsetup@root.service", 1520], ["usbguard.service", 910], ["purser-guard.service", 812], ["firewalld.service", 640], ["gdm.service", 520], ["purser-desk.service", 410], ["tpm2-abrmd.service", 300]].map(([unit, ms]) => ({ unit: unit as string, ms: ms as number })) }),
    sample: true };
}
