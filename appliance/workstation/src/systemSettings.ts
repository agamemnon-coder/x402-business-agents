// Purser Settings for the whole machine (ROADMAP P1 206 to 225): Wi-Fi, Bluetooth, Display, Sound, Power, Keyboard and
// language, Users and sign-in, Privacy and lock, Updates, Apps and About, in Purser's own page (ui/system.js), so
// nobody needs GNOME Settings for what they change every day. GNOME Settings stays reachable as "Advanced system
// settings": every page names the exact GNOME panel for what it does not do itself.
//
// Three rules hold here, and test/purser-os-ws-settings2.test.ts holds them:
//   1. What a page shows is read now from the machine's own commands (nmcli, bluetoothctl, Mutter over busctl, wpctl
//      and pactl, powerprofilesctl and upower, localectl and gsettings, fprintd-list, bootc, flatpak, /sys and /proc),
//      each answer parsed with zod. An answer that does not parse is refused as a whole and shown as "not known",
//      never half-trusted or guessed.
//   2. A change runs a fixed argv (never a shell), built by planSet() from a zod-checked request and the state read
//      just before; a value the state does not list (a network, a device, a mode, a profile) is refused.
//   3. Nothing here loosens the machine. A radio comes back on only through radios.on (PIN and key on the secure
//      screen, purser-gated); Lockdown Mode goes off only through lockdown.off (the same gate); the microphone is
//      turned on only by Meet when a meeting starts. planSet() refuses those requests with code "gate" and names the
//      gated action. Admin changes (a fingerprint, a language for every user) go to GNOME's panel, where polkit asks.
import { z } from "zod";
import { DayNightStatus, HHMM, SCHEME } from "./dayNight.js";
import { lockView } from "./lockView.js";
import { parseRadios, type Radios } from "./radios.js";
import { SIGNIN_PATHS, signinKeys, signinOperator } from "./signin.js";

export type Run = (cmd: string, args: string[]) => { status: number | null; stdout: string; stderr: string };
/** `exists` (optional): whether a file is there, for a root-only file the desk may not read (the gate's PIN record). */
export interface SystemDeps { run: Run; readText: (path: string) => string | null; user: string; exists?: (path: string) => boolean }

export const PAGES = ["wifi", "bluetooth", "display", "sound", "power", "keyboard", "users", "signin", "yourkey", "privacy", "updates", "apps", "about"] as const;
export type Page = (typeof PAGES)[number];
export const PageId = z.enum(PAGES);

// ---------------------------------------------------------------------------------------------------------------
// Small parsing helpers: every reader returns its value or null (refused), never throws.
const lines = (s: string) => s.split("\n").map((l) => l.replace(/\r$/, "")).filter((l) => l.trim() !== "");
const json = (s: string): unknown => { try { return JSON.parse(s) as unknown; } catch { return undefined; } };
/** `key: value` lines (bluetoothctl show, upower -i, localectl status), keys lower-cased; null when a line is not one. */
function keyValues(s: string, skip: RegExp = /^$/): Record<string, string> | null {
  const out: Record<string, string> = Object.create(null) as Record<string, string>;
  for (const l of lines(s)) {
    if (skip.test(l)) continue;
    const m = /^\s*([A-Za-z][A-Za-z0-9 ()-]{0,40}):\s*(.{0,200})$/.exec(l);
    if (!m) return null;
    out[m[1]!.trim().toLowerCase()] = m[2]!.trim();
  }
  return out;
}
/** nmcli -t: fields split on ':' with '\:' and '\\' escaped. */
export function splitTerse(line: string): string[] {
  const out: string[] = []; let cur = "";
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (c === "\\" && i + 1 < line.length) { cur += line[++i]; continue; }
    if (c === ":") { out.push(cur); cur = ""; continue; }
    cur += c;
  }
  out.push(cur);
  return out;
}
const MAC = /^[0-9A-F]{2}(?::[0-9A-F]{2}){5}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// eslint-disable-next-line no-control-regex -- refusing control characters in what a device or a neighbour names itself is the point
const SAFE_TEXT = /^[^\u0000-\u001f\u007f]*$/;
const Text = (n: number) => z.string().max(n).regex(SAFE_TEXT);

// ---------------------------------------------------------------------------------------------------------------
// Wi-Fi: NetworkManager's last scan and the saved connections (nmcli, terse).
export const WifiNetwork = z.strictObject({ inUse: z.boolean(), ssid: Text(64), security: Text(40), open: z.boolean(), signal: z.number().int().min(0).max(100), channel: z.number().int().min(0).max(233) });
export type WifiNetwork = z.infer<typeof WifiNetwork>;
export const WIFI_SCAN = ["-t", "-f", "IN-USE,SSID,SECURITY,SIGNAL,CHAN", "device", "wifi", "list", "--rescan", "no"];
export function parseWifiScan(out: string): WifiNetwork[] | null {
  const nets: WifiNetwork[] = [];
  for (const l of lines(out)) {
    const f = splitTerse(l);
    if (f.length !== 5 || !/^[* ]?$/.test(f[0]!) || !/^\d{1,3}$/.test(f[3]!) || !/^\d{1,3}$/.test(f[4]!)) return null;
    const sec = f[2]!.trim();
    // A neighbour's network name is theirs to choose: one that is not plain text is left out, not trusted, not fatal.
    if (f[1]!.length > 64 || !SAFE_TEXT.test(f[1]!)) continue;
    const p = WifiNetwork.safeParse({ inUse: f[0] === "*", ssid: f[1], security: sec === "" || sec === "--" ? "open" : sec, open: sec === "" || sec === "--", signal: Number(f[3]), channel: Number(f[4]) });
    if (!p.success) return null;
    if (p.data.ssid !== "") nets.push(p.data);
  }
  return nets.slice(0, 64);
}
export const SavedNetwork = z.strictObject({ name: Text(64), uuid: z.string().regex(UUID), autoconnect: z.boolean(), active: z.boolean() });
export type SavedNetwork = z.infer<typeof SavedNetwork>;
export const WIFI_SAVED = ["-t", "-f", "NAME,UUID,TYPE,AUTOCONNECT,ACTIVE", "connection", "show"];
export function parseSavedConnections(out: string): SavedNetwork[] | null {
  const saved: SavedNetwork[] = [];
  for (const l of lines(out)) {
    const f = splitTerse(l);
    if (f.length !== 5 || !/^(yes|no)$/.test(f[3]!) || !/^(yes|no)$/.test(f[4]!)) return null;
    if (f[2] !== "802-11-wireless" && f[2] !== "wifi") continue;
    const p = SavedNetwork.safeParse({ name: f[0], uuid: f[1], autoconnect: f[3] === "yes", active: f[4] === "yes" });
    if (!p.success) return null;
    saved.push(p.data);
  }
  return saved.slice(0, 128);
}

// ---------------------------------------------------------------------------------------------------------------
// Bluetooth: the controller and the paired and connected devices (bluetoothctl).
export interface BtController { present: boolean; name: string | null; powered: boolean; discoverable: boolean }
export function parseBtShow(out: string): BtController | null {
  if (/No default controller available/i.test(out)) return { present: false, name: null, powered: false, discoverable: false };
  const ls = lines(out);
  if (!ls.length || !/^Controller [0-9A-F:]{17}\b/.test(ls[0]!)) return null;
  const kv: Record<string, string> = Object.create(null) as Record<string, string>;
  for (const l of ls.slice(1)) { const m = /^\s+([A-Za-z][A-Za-z ]{0,30}):\s*(.{0,120})$/.exec(l); if (m) kv[m[1]!.toLowerCase()] = m[2]!.trim(); }
  const yn = (k: string) => kv[k] === "yes" ? true : kv[k] === "no" ? false : null;
  const powered = yn("powered"), disc = yn("discoverable"), name = kv["alias"] ?? kv["name"] ?? null;
  if (powered === null || disc === null || (name !== null && !SAFE_TEXT.test(name))) return null;
  return { present: true, name: name ? name.slice(0, 64) : null, powered, discoverable: disc };
}
export const BtDevice = z.strictObject({ mac: z.string().regex(MAC), name: Text(64) });
export type BtDevice = z.infer<typeof BtDevice>;
export function parseBtDevices(out: string): BtDevice[] | null {
  const ds: BtDevice[] = [];
  for (const l of lines(out)) {
    const m = /^Device ([0-9A-F:]{17}) ?(.*)$/.exec(l);
    if (!m) return null;
    if (!SAFE_TEXT.test(m[2] ?? "")) continue; // a device's own name is its to choose: left out, never trusted
    const p = BtDevice.safeParse({ mac: m[1], name: (m[2] ?? "").slice(0, 64) });
    if (!p.success) return null;
    ds.push(p.data);
  }
  return ds.slice(0, 64);
}
/** `bluetoothctl info <mac>`: the battery level when the device reports one ("Battery Percentage: 0x5a (90)"). */
export function parseBtBattery(out: string): number | null {
  const m = /^\s*Battery Percentage:\s*0x[0-9a-f]{1,2}\s*\((\d{1,3})\)\s*$/im.exec(out);
  return m && Number(m[1]) <= 100 ? Number(m[1]) : null;
}

// ---------------------------------------------------------------------------------------------------------------
// Display: Mutter's own answer (org.gnome.Mutter.DisplayConfig GetCurrentState) as busctl's JSON, and Night Light.
// The same safety rules as the shell's display.js (planDisplay): a change only on the laptop panel alone.
export const DISPLAY_STATE = ["--user", "--json=short", "call", "org.gnome.Mutter.DisplayConfig", "/org/gnome/Mutter/DisplayConfig", "org.gnome.Mutter.DisplayConfig", "GetCurrentState"];
const Variant = z.object({ type: z.string().max(16), data: z.unknown() });
const Dict = z.record(z.string().max(64), Variant);
const MonSpec = z.tuple([Text(32), Text(64), Text(64), Text(64)]);
const ModeT = z.tuple([Text(64), z.number().int().min(1).max(16384), z.number().int().min(1).max(16384), z.number().min(1).max(1000), z.number().min(0).max(8), z.array(z.number().min(0.25).max(8)).max(64), Dict]);
const MonitorT = z.tuple([MonSpec, z.array(ModeT).max(512), Dict]);
const LogicalT = z.tuple([z.number().int(), z.number().int(), z.number().min(0.25).max(8), z.number().int().min(0).max(7), z.boolean(), z.array(MonSpec).max(8), Dict]);
const StateT = z.object({ type: z.string().max(200), data: z.tuple([z.number().int().min(0), z.array(MonitorT).max(16), z.array(LogicalT).max(16), Dict]) });
export interface DisplayMode { id: string; width: number; height: number; refresh: number; scales: number[]; vrr: boolean }
export interface DisplayMonitor { connector: string; name: string; builtin: boolean; current: DisplayMode | null; modes: DisplayMode[] }
export interface DisplayState { serial: number; layoutPhysical: boolean; monitors: DisplayMonitor[]; logical: { x: number; y: number; scale: number; transform: number; primary: boolean; connectors: string[] }[] }
const dv = (d: z.infer<typeof Dict>, k: string): unknown => d[k]?.data;
export function parseDisplayState(out: string): DisplayState | null {
  const p = StateT.safeParse(json(out));
  if (!p.success) return null;
  const [serial, mons, logical, props] = p.data.data;
  const monitors = mons.map(([spec, modes, mp]): DisplayMonitor => {
    const all = modes.filter((m) => dv(m[6], "is-interlaced") !== true).map((m): DisplayMode & { cur: boolean } => ({ id: m[0], width: m[1], height: m[2], refresh: Math.round(m[3] * 100) / 100, scales: m[5], vrr: dv(m[6], "refresh-rate-mode") === "variable", cur: dv(m[6], "is-current") === true }));
    const cur = all.find((m) => m.cur) ?? null;
    const strip = ({ cur: _c, ...m }: DisplayMode & { cur: boolean }): DisplayMode => m;
    const name = typeof dv(mp, "display-name") === "string" ? String(dv(mp, "display-name")).slice(0, 64) : `${spec[1]} ${spec[2]}`.trim();
    return { connector: spec[0], name: SAFE_TEXT.test(name) ? name : spec[0], builtin: dv(mp, "is-builtin") === true || /^(eDP|LVDS|DSI)-/.test(spec[0]), current: cur ? strip(cur) : null, modes: all.map(strip) };
  });
  return { serial, layoutPhysical: dv(props, "layout-mode") === 2, monitors, logical: logical.map((l) => ({ x: l[0], y: l[1], scale: l[2], transform: l[3], primary: l[4], connectors: l[5].map((s) => s[0]) })) };
}
/** A GVariant as gsettings prints it: `true`, `uint32 2700`, `1.25`, `'24h'`; null when it is none of these. */
export function parseGVariant(raw: string | null): boolean | number | string | null {
  if (raw === null) return null;
  const t = raw.trim();
  if (t === "true" || t === "false") return t === "true";
  const n = /^(?:u?int32\s+|double\s+)?(-?\d{1,9}(?:\.\d{1,9})?)$/.exec(t);
  if (n) return Number(n[1]);
  const s = /^'([^'\\\n]{0,64})'$/.exec(t);
  return s ? s[1]! : null;
}

// ---------------------------------------------------------------------------------------------------------------
// Sound: the default output's and input's level (wpctl) and the outputs PipeWire offers (pactl's JSON).
export interface Level { volume: number; muted: boolean }
export function parseWpctlVolume(out: string): Level | null {
  const m = /^Volume: (\d\.\d{2})( \[MUTED\])?\s*$/.exec(out.trim());
  if (!m) return null;
  const v = Number(m[1]);
  return v >= 0 && v <= 1.5 ? { volume: Math.round(v * 100), muted: !!m[2] } : null;
}
export const Sink = z.object({ name: z.string().regex(/^[\w.:@+-]{1,160}$/), description: Text(120) });
export function parseSinks(out: string): { name: string; description: string }[] | null {
  const p = z.array(Sink).max(32).safeParse(json(out));
  return p.success ? p.data.map((s) => ({ name: s.name, description: s.description })) : null;
}

// ---------------------------------------------------------------------------------------------------------------
// Power: the profiles (powerprofilesctl) and the battery (UPower's display device).
export interface Profiles { active: string; profiles: string[] }
export function parsePowerProfiles(out: string): Profiles | null {
  const profiles: string[] = []; let active: string | null = null;
  for (const l of lines(out)) {
    const m = /^(\*)?\s*(performance|balanced|power-saver):\s*$/.exec(l);
    if (m) { profiles.push(m[2]!); if (m[1]) active = m[2]!; continue; }
    if (!/^\s{2,}[A-Za-z][\w ]{0,30}:\s*.{0,120}$/.test(l)) return null;
  }
  return active && profiles.length ? { active, profiles } : null;
}
export interface Battery { present: boolean; percent: number | null; state: string; timeLeft: string | null }
export const UPOWER_DISPLAY = ["-i", "/org/freedesktop/UPower/devices/DisplayDevice"];
export function parseUpower(out: string): Battery | null {
  const kv = keyValues(out, /^\s*([a-z][\w-]*|\/org\/\S*|History.*|Statistics.*|\d+\s.*)\s*$/);
  if (!kv) return null;
  const present = kv["present"] === "yes" ? true : kv["present"] === "no" ? false : null;
  if (present === null) return null;
  const pct = /^(\d{1,3}(?:[.,]\d+)?)%$/.exec(kv["percentage"] ?? "");
  const state = kv["state"] ?? "unknown";
  if (!/^[a-z -]{1,24}$/.test(state)) return null;
  const left = kv["time to empty"] ?? kv["time to full"] ?? null;
  return { present, percent: pct ? Math.min(100, Math.round(Number(pct[1]!.replace(",", ".")))) : null, state, timeLeft: left && /^[\d.,]{1,8} (hours|minutes|seconds|days)$/.test(left) ? left : null };
}

// ---------------------------------------------------------------------------------------------------------------
// Keyboard and language: localectl and GNOME's input sources.
export interface Locale { lang: string | null; keymap: string | null; layout: string | null }
export function parseLocalectl(out: string): Locale | null {
  const kv = keyValues(out);
  if (!kv || !("system locale" in kv)) return null;
  const lang = /(?:^|\s)LANG=([\w.@-]{1,40})/.exec(kv["system locale"]!)?.[1] ?? null;
  const tok = (v: string | undefined) => v && /^[\w,+-]{1,40}$/.test(v) ? v : null;
  return { lang, keymap: tok(kv["vc keymap"]), layout: tok(kv["x11 layout"]) };
}
/** `[('xkb', 'us'), ('xkb', 'us+intl')]` → [{type, id}]; `@a(ss) []` → []. */
export function parseInputSources(raw: string | null): { type: string; id: string }[] | null {
  if (raw === null) return null;
  const t = raw.trim();
  if (t === "@a(ss) []" || t === "[]") return [];
  if (!/^\[.*\]$/.test(t)) return null;
  const out: { type: string; id: string }[] = [];
  const body = t.slice(1, -1).trim();
  const re = /\('(xkb|ibus)', '([\w+:.-]{1,40})'\)\s*(,\s*|$)/y;
  let m: RegExpExecArray | null; let at = 0;
  while ((m = re.exec(body))) { out.push({ type: m[1]!, id: m[2]! }); at = re.lastIndex; if (m[3] === "") break; }
  return at === body.length ? out : null;
}

// ---------------------------------------------------------------------------------------------------------------
// Users and sign-in: fingerprints (fprintd-list).
export interface Fingerprints { reader: string | null; fingers: string[] }
const FINGERS = /^(left|right)-(thumb|index-finger|middle-finger|ring-finger|little-finger)$/;
export function parseFprintdList(out: string): Fingerprints | null {
  if (/No devices available/i.test(out)) return { reader: null, fingers: [] };
  const ls = lines(out), fingers: string[] = []; let reader: string | null = null; let none = false;
  for (const l of ls) {
    let m: RegExpExecArray | null;
    if (/^found \d+ devices?$/i.test(l) || /^(Device at|Using device) \/net\/reactivated\/Fprint\/Device\/\d+$/.test(l)) continue;
    if ((m = /^Fingerprints for user [\w.-]{1,32} on (.{1,80}) \((press|swipe)\):$/.exec(l))) { reader = m[1]!; continue; }
    if ((m = /^User [\w.-]{1,32} has no fingers enrolled for (.{1,80})\.$/.exec(l))) { reader = m[1]!; none = true; continue; }
    if ((m = /^ - #\d+: ([a-z-]{4,24})$/.exec(l)) && FINGERS.test(m[1]!)) { fingers.push(m[1]!); continue; }
    return null;
  }
  if (reader === null || !SAFE_TEXT.test(reader) || (none && fingers.length)) return null;
  return { reader, fingers };
}

// ---------------------------------------------------------------------------------------------------------------
// Updates and About: bootc's own status (the booted, staged and rollback images, their digests and signatures).
const ImageStatus = z.object({
  image: z.object({ image: z.string().max(300), transport: z.string().max(40), signature: z.unknown().optional() }),
  version: z.string().max(80).nullable().optional(),
  timestamp: z.string().max(40).nullable().optional(),
  imageDigest: z.string().regex(/^sha256:[0-9a-f]{64}$/),
});
const BootEntry = z.object({ image: ImageStatus.nullable().optional() }).nullable().optional();
const BootcStatus = z.object({ status: z.object({ booted: BootEntry, staged: BootEntry, rollback: BootEntry }) });
export interface ImageView { ref: string; version: string | null; digest: string; built: string | null; signed: "policy" | "ostree-remote" | "insecure" | "not known" }
export interface Bootc { booted: ImageView | null; staged: ImageView | null; rollback: ImageView | null }
export function parseBootcStatus(out: string): Bootc | null {
  const p = BootcStatus.safeParse(json(out));
  if (!p.success) return null;
  const view = (e: z.infer<typeof BootEntry>): ImageView | null => {
    const i = e?.image; if (!i) return null;
    const s = i.image.signature;
    const signed: ImageView["signed"] = s === "containerPolicy" ? "policy" : s === "insecure" ? "insecure" : s && typeof s === "object" && "ostreeRemote" in s ? "ostree-remote" : "not known";
    return { ref: i.image.image, version: i.version ?? null, digest: i.imageDigest, built: i.timestamp ?? null, signed };
  };
  return { booted: view(p.data.status.booted), staged: view(p.data.status.staged), rollback: view(p.data.status.rollback) };
}

// ---------------------------------------------------------------------------------------------------------------
// Apps: the Flatpak remotes (Flathub limited to its verified subset at first boot) and the installed apps.
export interface Remote { name: string; url: string; subset: string | null }
export function parseFlatpakRemotes(out: string): Remote[] | null {
  const rs: Remote[] = [];
  for (const l of lines(out)) {
    const f = l.split("\t");
    if (f.length < 2 || f.length > 3 || !/^[\w.-]{1,64}$/.test(f[0]!) || !/^(https:\/\/|oci\+https:\/\/|file:\/\/)\S{1,200}$/.test(f[1]!)) return null;
    const subset = (f[2] ?? "").trim().replace(/^-$/, "");
    if (subset && !/^[\w-]{1,32}$/.test(subset)) return null;
    rs.push({ name: f[0]!, url: f[1]!, subset: subset || null });
  }
  return rs;
}
export interface FlatpakApp { id: string; name: string; version: string; origin: string }
export function parseFlatpakApps(out: string): FlatpakApp[] | null {
  const as: FlatpakApp[] = [];
  for (const l of lines(out)) {
    const f = l.split("\t");
    if (f.length !== 4 || !/^[A-Za-z][\w-]*(\.[\w-]+){2,}$/.test(f[0]!) || f[0]!.length > 128 || !/^[\w.-]{1,64}$/.test(f[3]!)) return null;
    if (!SAFE_TEXT.test(f[1]!) || !SAFE_TEXT.test(f[2]!)) return null;
    as.push({ id: f[0]!, name: f[1]!.slice(0, 80), version: f[2]!.slice(0, 40), origin: f[3]! });
  }
  return as.slice(0, 400);
}

// About: the hardware from /sys and /proc (the serial number is never read).
export interface Hardware { vendor: string | null; model: string | null; firmware: string | null; cpu: string | null; memoryGb: number | null }
export function parseHardware(read: (p: string) => string | null): Hardware {
  const one = (p: string) => { const v = read(p)?.trim() ?? ""; return v && v.length <= 80 && SAFE_TEXT.test(v) ? v : null; };
  const cpu = /^model name\s*:\s*(.{1,100})$/m.exec(read("/proc/cpuinfo") ?? "")?.[1]?.trim() ?? null;
  const mem = /^MemTotal:\s+(\d{1,12}) kB$/m.exec(read("/proc/meminfo") ?? "");
  const version = one("/sys/class/dmi/id/product_version");
  return { vendor: one("/sys/class/dmi/id/sys_vendor"), model: [version, one("/sys/class/dmi/id/product_name")].filter(Boolean).join(" · ") || null, firmware: one("/sys/class/dmi/id/bios_version"), cpu: cpu && SAFE_TEXT.test(cpu) ? cpu : null, memoryGb: mem ? Math.round(Number(mem[1]) / 1024 / 1024) : null };
}
export function parseOsRelease(raw: string | null): { name: string; version: string } | null {
  if (!raw) return null;
  const get = (k: string) => new RegExp(`^${k}="?([^"\\n]{1,80})"?$`, "m").exec(raw)?.[1] ?? null;
  const name = get("PRETTY_NAME") ?? get("NAME"), version = get("IMAGE_VERSION") ?? get("VERSION_ID");
  return name && SAFE_TEXT.test(name) ? { name, version: version && /^[\w.+:-]+$/.test(version) ? version : "unknown" } : null;
}

// ---------------------------------------------------------------------------------------------------------------
// Reading a page: the commands it runs, each answer parsed; a failed or refused answer is null ("not known").
const out = (d: SystemDeps, cmd: string, args: string[]) => { const r = d.run(cmd, args); return r.status === 0 ? r.stdout : null; };
const gs = (d: SystemDeps, schema: string, key: string) => out(d, "gsettings", ["get", schema, key]);
const parse = <T>(s: string | null, f: (s: string) => T | null): T | null => (s === null ? null : f(s));

export async function readPage(page: Page, d: SystemDeps): Promise<Record<string, unknown>> {
  const radios = (): Radios | null => { const r = out(d, "rfkill", ["--json"]); return r === null ? null : parseRadios(r); };
  switch (page) {
    case "wifi": {
      const rf = radios();
      return { page, radio: rf?.radios.find((r) => r.radio === "wlan") ?? null, airplane: rf?.airplane ?? null, networks: parse(out(d, "nmcli", WIFI_SCAN), parseWifiScan), saved: parse(out(d, "nmcli", WIFI_SAVED), parseSavedConnections) };
    }
    case "bluetooth": {
      const rf = radios(), ctl = parse(out(d, "bluetoothctl", ["show"]), parseBtShow);
      const paired = parse(out(d, "bluetoothctl", ["devices", "Paired"]), parseBtDevices), connected = parse(out(d, "bluetoothctl", ["devices", "Connected"]), parseBtDevices);
      const on = new Set((connected ?? []).map((x) => x.mac));
      return { page, radio: rf?.radios.find((r) => r.radio === "bluetooth") ?? null, controller: ctl, devices: paired === null ? null : paired.map((x) => ({ ...x, connected: on.has(x.mac), battery: on.has(x.mac) ? parse(out(d, "bluetoothctl", ["info", x.mac]), parseBtBattery) : null })) };
    }
    case "display": {
      const nl = parseGVariant(gs(d, "org.gnome.settings-daemon.plugins.color", "night-light-enabled")), temp = parseGVariant(gs(d, "org.gnome.settings-daemon.plugins.color", "night-light-temperature")), text = parseGVariant(gs(d, "org.gnome.desktop.interface", "text-scaling-factor"));
      return { page, state: parse(out(d, "busctl", DISPLAY_STATE), parseDisplayState), nightLight: typeof nl === "boolean" ? nl : null, nightTemperature: typeof temp === "number" ? temp : null, textScale: typeof text === "number" ? text : null, dayNight: parse(out(d, "purser", ["daynight", "status"]), parseDayNight) };
    }
    case "sound":
      return { page, output: parse(out(d, "wpctl", ["get-volume", "@DEFAULT_AUDIO_SINK@"]), parseWpctlVolume), input: parse(out(d, "wpctl", ["get-volume", "@DEFAULT_AUDIO_SOURCE@"]), parseWpctlVolume), outputs: parse(out(d, "pactl", ["--format=json", "list", "sinks"]), parseSinks), defaultOutput: (out(d, "pactl", ["get-default-sink"]) ?? "").trim().match(/^[\w.:@+-]{1,160}$/)?.[0] ?? null };
    case "power":
      return { page, profiles: parse(out(d, "powerprofilesctl", ["list"]), parsePowerProfiles), battery: parse(out(d, "upower", UPOWER_DISPLAY), parseUpower) };
    case "keyboard": {
      const clock = parseGVariant(gs(d, "org.gnome.desktop.interface", "clock-format"));
      return { page, locale: parse(out(d, "localectl", ["status"]), parseLocalectl), sources: parseInputSources(gs(d, "org.gnome.desktop.input-sources", "sources")), clock: clock === "24h" || clock === "12h" ? clock : null };
    }
    case "users":
      return { page, user: d.user, fingerprints: /^[a-z_][\w.-]{0,31}$/.test(d.user) ? parse(out(d, "fprintd-list", [d.user]), parseFprintdList) : null };
    case "signin": {
      // Sign-in (signin.ts): fingers by name, keys by short id, the gate's key and PIN as enrolled or not. With no way to
      // tell a missing file from an unreadable one (no `exists`), the keys and the operator are "not known".
      const ex = d.exists, u2f = ex && !ex(SIGNIN_PATHS.u2fKeys) ? "" : d.readText(SIGNIN_PATHS.u2fKeys);
      return {
        page, user: d.user,
        fingerprints: /^[a-z_][\w.-]{0,31}$/.test(d.user) ? parse(out(d, "fprintd-list", [d.user]), parseFprintdList) : null,
        keys: signinKeys(u2f, d.user),
        operator: ex ? signinOperator(d.readText(SIGNIN_PATHS.operatorKey), ex(SIGNIN_PATHS.operatorKey), ex(SIGNIN_PATHS.operatorPin)) : null,
      };
    }
    case "yourkey": return { page }; // ui/your-key.js reads it by itself (yourkey.read, src/key/desk.ts)
    case "privacy":
      return { page, lock: lockView((s, k) => gs(d, s, k)?.trim() ?? null, (s, k) => { const r = out(d, "gsettings", ["writable", s, k]); return r === null ? null : r.trim() === "true"; }) };
    case "updates":
      return { page, bootc: parse(out(d, "bootc", ["status", "--json"]), parseBootcStatus), auto: d.run("systemctl", ["is-active", "purser-update-stage.timer"]).status === 0 };
    case "apps": {
      const remotes = parse(out(d, "flatpak", ["remotes", "--columns=name,url,subset"]), parseFlatpakRemotes);
      return { page, remotes, verifiedOnly: remotes === null ? null : remotes.filter((r) => r.name === "flathub").every((r) => r.subset === "verified"), apps: parse(out(d, "flatpak", ["list", "--app", "--columns=application,name,version,origin"]), parseFlatpakApps) };
    }
    case "about":
      return { page, os: parseOsRelease(d.readText("/usr/lib/os-release")), bootc: parse(out(d, "bootc", ["status", "--json"]), parseBootcStatus), hardware: parseHardware(d.readText), host: (d.readText("/etc/hostname") ?? "").trim().match(/^[A-Za-z0-9.-]{1,64}$/)?.[0] ?? null };
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Changes. Every request is one of these, or refused before anything runs.
export const SystemSet = z.discriminatedUnion("control", [
  z.strictObject({ control: z.literal("wifi.connect"), uuid: z.string().regex(UUID) }),
  z.strictObject({ control: z.literal("wifi.disconnect"), uuid: z.string().regex(UUID) }),
  z.strictObject({ control: z.literal("wifi.forget"), uuid: z.string().regex(UUID) }),
  z.strictObject({ control: z.literal("bluetooth.connect"), mac: z.string().regex(MAC) }),
  z.strictObject({ control: z.literal("bluetooth.disconnect"), mac: z.string().regex(MAC) }),
  z.strictObject({ control: z.literal("bluetooth.remove"), mac: z.string().regex(MAC) }),
  z.strictObject({ control: z.literal("display.apply"), connector: z.string().regex(/^[A-Za-z]{2,8}-\d{1,2}(-\d{1,2})?$/), mode: z.string().regex(/^[\w.@x+-]{1,64}$/), scale: z.number().min(0.5).max(4) }),
  z.strictObject({ control: z.literal("display.night_light"), on: z.boolean() }),
  z.strictObject({ control: z.literal("display.day_night"), mode: z.enum(["sun", "clock", "off"]), day: HHMM, night: HHMM }),
  z.strictObject({ control: z.literal("display.look"), look: z.enum(["day", "night"]) }),
  z.strictObject({ control: z.literal("sound.volume"), level: z.number().int().min(0).max(100) }),
  z.strictObject({ control: z.literal("sound.mute"), muted: z.boolean() }),
  z.strictObject({ control: z.literal("sound.output"), name: z.string().regex(/^[\w.:@+-]{1,160}$/) }),
  z.strictObject({ control: z.literal("mic.mute"), muted: z.boolean() }),
  z.strictObject({ control: z.literal("power.profile"), profile: z.enum(["performance", "balanced", "power-saver"]) }),
  z.strictObject({ control: z.literal("keyboard.clock"), format: z.enum(["24h", "12h"]) }),
  z.strictObject({ control: z.literal("users.fingerprints_delete") }),
  // Asked for, and always refused here: each goes through the gate (radios.on, PIN and key) or is Meet's.
  z.strictObject({ control: z.literal("radio.on"), radio: z.enum(["wlan", "bluetooth", "wwan", "all"]) }),
  z.strictObject({ control: z.literal("bluetooth.discoverable"), on: z.boolean() }),
]);
export type SystemSet = z.infer<typeof SystemSet>;
export type SetPlan = { ok: true; page: Page; cmd: string; args: string[]; says: string } | { ok: false; code: string; message: string };

/** Which page's state a request is checked against (read just before planSet). */
export function pageOf(control: SystemSet["control"]): Page {
  const p = control.split(".")[0]!;
  if (p === "mic") return "sound";
  if (p === "radio") return "wifi";
  const k = PageId.safeParse(p);
  return k.success ? k.data : "sound";
}

/**
 * The argv for one change, from the request (zod) and the page's state read now; or a refusal. Never a shell, never a
 * value the state does not list, and never anything that loosens: those are refused with code "gate".
 */
export function planSet(raw: unknown, state: Record<string, unknown>, user: string): SetPlan {
  const p = SystemSet.safeParse(raw);
  if (!p.success) return { ok: false, code: "bad_setting", message: "not a setting Purser Settings changes" };
  const r = p.data, no = (code: string, message: string): SetPlan => ({ ok: false, code, message });
  const go = (page: Page, cmd: string, args: string[], says: string): SetPlan => ({ ok: true, page, cmd, args, says });
  const radioOn = (state["radio"] as { on?: boolean } | null | undefined)?.on === true;
  switch (r.control) {
    case "radio.on": return no("gate", "a radio comes back on only with your PIN and key on the secure screen (Radios, Turn on)");
    case "bluetooth.discoverable": return r.on ? no("gate", "this machine is never made discoverable from here; pairing happens in the Bluetooth panel while you watch") : go("bluetooth", "bluetoothctl", ["discoverable", "off"], "Not discoverable");
    case "mic.mute": return r.muted ? go("sound", "wpctl", ["set-mute", "@DEFAULT_AUDIO_SOURCE@", "1"], "Microphone muted") : no("gate", "the microphone is turned on by Meet when a meeting starts, never from Settings");
    case "wifi.connect": case "wifi.disconnect": case "wifi.forget": {
      const saved = state["saved"] as SavedNetwork[] | null | undefined;
      if (!Array.isArray(saved)) return no("not_known", "the saved networks could not be read");
      const n = saved.find((s) => s.uuid === r.uuid);
      if (!n) return no("not_saved", "that network is not one of this machine's saved networks; join a new one in the Wi-Fi panel");
      if (r.control === "wifi.connect") return radioOn ? go("wifi", "nmcli", ["connection", "up", "uuid", n.uuid], `Connecting to ${n.name}`) : no("radio_off", "Wi-Fi is off: turn it on first (PIN and key)");
      return r.control === "wifi.disconnect" ? go("wifi", "nmcli", ["connection", "down", "uuid", n.uuid], `Disconnected from ${n.name}`) : go("wifi", "nmcli", ["connection", "delete", "uuid", n.uuid], `Forgot ${n.name}`);
    }
    case "bluetooth.connect": case "bluetooth.disconnect": case "bluetooth.remove": {
      const devs = state["devices"] as BtDevice[] | null | undefined;
      if (!Array.isArray(devs)) return no("not_known", "the paired devices could not be read");
      const dvc = devs.find((x) => x.mac === r.mac);
      if (!dvc) return no("not_paired", "that device is not paired with this machine; pair it in the Bluetooth panel");
      if (r.control === "bluetooth.connect") return radioOn ? go("bluetooth", "bluetoothctl", ["connect", dvc.mac], `Connecting ${dvc.name}`) : no("radio_off", "Bluetooth is off: turn it on first (PIN and key)");
      return r.control === "bluetooth.disconnect" ? go("bluetooth", "bluetoothctl", ["disconnect", dvc.mac], `Disconnected ${dvc.name}`) : go("bluetooth", "bluetoothctl", ["remove", dvc.mac], `Removed ${dvc.name}`);
    }
    case "display.apply": {
      const st = state["state"] as DisplayState | null | undefined;
      if (!st) return no("not_known", "Mutter's display state could not be read");
      if (st.logical.length !== 1 || st.logical[0]!.connectors.length !== 1 || st.monitors.length !== 1) return no("arrangement", "more than one screen is attached: arrange them in the Displays panel");
      const mon = st.monitors[0]!, lm = st.logical[0]!;
      if (mon.connector !== r.connector || lm.connectors[0] !== r.connector || !mon.builtin) return no("not_panel", "only the laptop's own panel is changed from here");
      const mode = mon.modes.find((m) => m.id === r.mode);
      if (!mode) return no("not_listed", "Mutter does not list that mode for this panel");
      if (!mode.scales.some((s) => Math.abs(s - r.scale) < 0.001) || (st.layoutPhysical && !Number.isInteger(r.scale))) return no("not_listed", "Mutter does not list that scale for this mode");
      const scale = mode.scales.find((s) => Math.abs(s - r.scale) < 0.001)!;
      // ApplyMonitorsConfig(serial, method 2 = persistent, [(x, y, scale, transform, primary, [(connector, mode, {})])], {})
      return go("display", "busctl", ["--user", "call", "org.gnome.Mutter.DisplayConfig", "/org/gnome/Mutter/DisplayConfig", "org.gnome.Mutter.DisplayConfig", "ApplyMonitorsConfig", "uua(iiduba(ssa{sv}))a{sv}", String(st.serial), "2", "1", String(lm.x), String(lm.y), String(scale), String(lm.transform), "true", "1", mon.connector, mode.id, "0", "0"], `${mode.width}×${mode.height} at ${mode.refresh} Hz, scale ${Math.round(scale * 100)}%`);
    }
    case "display.night_light": return go("display", "gsettings", ["set", "org.gnome.settings-daemon.plugins.color", "night-light-enabled", String(r.on)], r.on ? "Night Light on" : "Night Light off");
    case "display.day_night": return r.day === r.night ? no("same_time", "day and night cannot start at the same time") : go("display", "purser", ["daynight", "set", r.mode, r.day, r.night], r.mode === "off" ? "The look stays as you set it" : `Day and night by the ${r.mode}`);
    case "display.look": return go("display", "gsettings", ["set", "org.gnome.desktop.interface", "color-scheme", SCHEME[r.look]], r.look === "day" ? "Day look, until the next change" : "Night look, until the next change");
    case "sound.volume": return go("sound", "wpctl", ["set-volume", "@DEFAULT_AUDIO_SINK@", (r.level / 100).toFixed(2)], `Volume ${r.level}%`);
    case "sound.mute": return go("sound", "wpctl", ["set-mute", "@DEFAULT_AUDIO_SINK@", r.muted ? "1" : "0"], r.muted ? "Sound muted" : "Sound on");
    case "sound.output": {
      const outs = state["outputs"] as { name: string; description: string }[] | null | undefined;
      if (!Array.isArray(outs)) return no("not_known", "the outputs could not be read");
      const o = outs.find((x) => x.name === r.name);
      return o ? go("sound", "pactl", ["set-default-sink", o.name], `Sound plays on ${o.description}`) : no("not_listed", "PipeWire does not list that output");
    }
    case "power.profile": {
      const pr = state["profiles"] as Profiles | null | undefined;
      if (!pr) return no("not_known", "the power profiles could not be read");
      return pr.profiles.includes(r.profile) ? go("power", "powerprofilesctl", ["set", r.profile], `Power profile: ${r.profile}`) : no("not_listed", "this machine does not offer that profile");
    }
    case "keyboard.clock": return go("keyboard", "gsettings", ["set", "org.gnome.desktop.interface", "clock-format", `'${r.format}'`], `Clock: ${r.format}`);
    case "users.fingerprints_delete": return /^[a-z_][\w.-]{0,31}$/.test(user) ? go("users", "fprintd-delete", [user], "Your fingerprints are removed") : no("no_user", "the user could not be read");
  }
}

// ---------------------------------------------------------------------------------------------------------------
// GNOME's own panels ("Advanced system settings"): the exact one for what Purser's page does not do itself.
export const PANELS = { wifi: "wifi", bluetooth: "bluetooth", display: "display", sound: "sound", power: "power", keyboard: "keyboard", region: "region", datetime: "datetime", users: "users", privacy: "privacy", apps: "applications", about: "system", mouse: "mouse", accessibility: "universal-access", all: "" } as const;
export const PanelId = z.enum(Object.keys(PANELS) as [keyof typeof PANELS, ...(keyof typeof PANELS)[]]);
/** The argv that opens a panel (or GNOME Software, for the store). */
export function panelArgv(raw: unknown): { cmd: string; args: string[] } | null {
  const p = z.object({ panel: z.union([PanelId, z.literal("software")]).default("all") }).safeParse(raw ?? {});
  if (!p.success) return null;
  if (p.data.panel === "software") return { cmd: "gnome-software", args: [] };
  const name = PANELS[p.data.panel];
  return { cmd: "gnome-control-center", args: name ? [name] : [] };
}

// ---------------------------------------------------------------------------------------------------------------
// Every control the pages show (ui/system.js names each with ctl("<id>", "<action>")): what it runs, and whether it
// loosens the machine. A loosening control's action is a gated one (PIN and key); the test holds the page to this table.
export interface Control { id: string; page: Page | "all"; action: string; loosens: boolean; does: string }
export const CONTROLS: readonly Control[] = [
  { id: "wifi.on", page: "wifi", action: "call.radios.on", loosens: true, does: "Wi-Fi on: the machine is reachable over the air again" },
  { id: "wifi.off", page: "wifi", action: "call.radios.off", loosens: false, does: "Wi-Fi off" },
  { id: "wifi.connect", page: "wifi", action: "call.system.set", loosens: false, does: "Join a saved network" },
  { id: "wifi.disconnect", page: "wifi", action: "call.system.set", loosens: false, does: "Leave the network" },
  { id: "wifi.forget", page: "wifi", action: "call.system.set", loosens: false, does: "Forget a saved network" },
  { id: "wifi.panel", page: "wifi", action: "call.system.panel", loosens: false, does: "A new or hidden network, in GNOME's Wi-Fi panel (NetworkManager's polkit)" },
  { id: "bluetooth.on", page: "bluetooth", action: "call.radios.on", loosens: true, does: "Bluetooth on" },
  { id: "bluetooth.off", page: "bluetooth", action: "call.radios.off", loosens: false, does: "Bluetooth off" },
  { id: "bluetooth.connect", page: "bluetooth", action: "call.system.set", loosens: false, does: "Connect a paired device" },
  { id: "bluetooth.disconnect", page: "bluetooth", action: "call.system.set", loosens: false, does: "Disconnect a device" },
  { id: "bluetooth.remove", page: "bluetooth", action: "call.system.set", loosens: false, does: "Remove a paired device" },
  { id: "bluetooth.hide", page: "bluetooth", action: "call.system.set", loosens: false, does: "Stop being discoverable" },
  { id: "bluetooth.panel", page: "bluetooth", action: "call.system.panel", loosens: false, does: "Pair a new device, in GNOME's Bluetooth panel" },
  { id: "display.apply", page: "display", action: "call.system.set", loosens: false, does: "Refresh rate and scale of the laptop's panel" },
  { id: "display.night_light", page: "display", action: "call.system.set", loosens: false, does: "Night Light on or off" },
  { id: "display.day_night", page: "display", action: "call.system.set", loosens: false, does: "Day and night by the sun, by the clock, or not at all" },
  { id: "display.look", page: "display", action: "call.system.set", loosens: false, does: "The day or the night look now" },
  { id: "display.panel", page: "display", action: "call.system.panel", loosens: false, does: "Arrange screens, Night Light's schedule" },
  { id: "sound.volume", page: "sound", action: "call.system.set", loosens: false, does: "Output volume" },
  { id: "sound.mute", page: "sound", action: "call.system.set", loosens: false, does: "Output mute" },
  { id: "sound.output", page: "sound", action: "call.system.set", loosens: false, does: "Where sound plays" },
  { id: "mic.mute", page: "sound", action: "call.system.set", loosens: false, does: "Mute the microphone (Meet turns it on for a meeting)" },
  { id: "sound.panel", page: "sound", action: "call.system.panel", loosens: false, does: "Balance, inputs and per-app volume" },
  { id: "power.profile", page: "power", action: "call.system.set", loosens: false, does: "Power profile" },
  { id: "power.panel", page: "power", action: "call.system.panel", loosens: false, does: "Lid, idle and screen blank times" },
  { id: "keyboard.clock", page: "keyboard", action: "call.system.set", loosens: false, does: "24-hour or 12-hour clock" },
  { id: "keyboard.panel", page: "keyboard", action: "call.system.panel", loosens: false, does: "Layouts, shortcuts and repeat" },
  { id: "region.panel", page: "keyboard", action: "call.system.panel", loosens: false, does: "Language and formats" },
  { id: "datetime.panel", page: "keyboard", action: "call.system.panel", loosens: false, does: "Date, time and time zone" },
  { id: "users.fingerprints_delete", page: "users", action: "call.system.set", loosens: false, does: "Remove your fingerprints" },
  { id: "users.panel", page: "users", action: "call.system.panel", loosens: false, does: "Enrol a fingerprint or change the password (polkit asks)" },
  { id: "users.key", page: "users", action: "call.key.enrol", loosens: false, does: "Enrol the Purser Key for sign-in (run0 asks)" },
  { id: "signin.enrol_finger", page: "signin", action: "call.terminal.open", loosens: false, does: "Enrol a finger: fprintd-enroll in a terminal, where fprintd asks (it unlocks the screen only)" },
  { id: "signin.fingerprints_remove", page: "signin", action: "call.signin.remove", loosens: false, does: "Remove your fingerprints, through the gate (only removes)" },
  { id: "signin.key_remove", page: "signin", action: "call.signin.remove", loosens: false, does: "Remove one login key, through the gate; never the last one" },
  { id: "privacy.lockdown_on", page: "privacy", action: "call.lockdown.on", loosens: false, does: "Lockdown Mode on" },
  { id: "privacy.lockdown_off", page: "privacy", action: "call.lockdown.off", loosens: true, does: "Lockdown Mode off" },
  { id: "privacy.turnstone_stop", page: "privacy", action: "call.turnstone.stop", loosens: false, does: "Stop Turnstone's sandbox now (no key)" },
  { id: "privacy.turnstone_resume", page: "privacy", action: "call.turnstone.resume", loosens: true, does: "Let Turnstone start again after Lockdown Mode (or root) stopped it (PIN and key)" },
  { id: "privacy.dns_filter_on", page: "privacy", action: "call.dns.filter", loosens: false, does: "Filtered DNS on: every lookup over TLS to your Cloudflare Gateway location (PIN and key)" },
  { id: "privacy.dns_filter_off", page: "privacy", action: "call.dns.filter", loosens: false, does: "Filtered DNS off: back to the image's default resolver (PIN and key)" },
  { id: "privacy.panel", page: "privacy", action: "call.system.panel", loosens: false, does: "Location, recent files, trash and temporary files" },
  { id: "updates.check", page: "updates", action: "call.update.check", loosens: false, does: "Check for a newer signed image" },
  { id: "updates.stage", page: "updates", action: "call.update.stage", loosens: false, does: "Stage the signed image" },
  { id: "updates.rollback", page: "updates", action: "call.update.rollback", loosens: false, does: "Roll back to the previous image" },
  { id: "apps.software", page: "apps", action: "call.system.panel", loosens: false, does: "Install from Flathub's verified apps" },
  { id: "apps.panel", page: "apps", action: "call.system.panel", loosens: false, does: "Each app's permissions" },
  { id: "about.panel", page: "about", action: "call.system.panel", loosens: false, does: "GNOME's system details" },
  { id: "system.advanced", page: "all", action: "call.system.panel", loosens: false, does: "GNOME Settings, as Advanced system settings" },
];

const parseDayNight = (s: string): DayNightStatus | null => { try { const p = DayNightStatus.safeParse(JSON.parse(s)); return p.success ? p.data : null; } catch { return null; } };
/** The live handlers for system.read, system.set and system.panel, over the given commands. */
export function systemCalls(d: SystemDeps, open: (cmd: string, args: string[]) => boolean) {
  type R = { ok: true; data?: unknown; message?: string } | { ok: false; code: string; message: string };
  return {
    "system.read": async (b: unknown): Promise<R> => { const p = z.object({ page: PageId.default("about") }).safeParse(b ?? {}); return p.success ? { ok: true, data: await readPage(p.data.page, d) } : { ok: false, code: "bad_page", message: "not a settings page" }; },
    "system.set": async (b: unknown): Promise<R> => {
      const c = SystemSet.safeParse(b);
      if (!c.success) return { ok: false, code: "bad_setting", message: "not a setting Purser Settings changes" };
      const page = pageOf(c.data.control), plan = planSet(c.data, await readPage(page, d), d.user);
      if (!plan.ok) return { ok: false, code: plan.code, message: plan.message };
      const r = d.run(plan.cmd, plan.args);
      if (r.status !== 0) return { ok: false, code: "failed", message: `${plan.cmd} refused: ${r.stderr.trim().slice(0, 140) || "no reason given"}` };
      return { ok: true, data: await readPage(plan.page, d), message: plan.says };
    },
    "system.panel": async (b: unknown): Promise<R> => { const a = panelArgv(b); if (!a) return { ok: false, code: "bad_panel", message: "not a GNOME panel" }; return open(a.cmd, a.args) ? { ok: true, message: a.cmd === "gnome-software" ? "Software opened" : "GNOME's panel opened" } : { ok: false, code: "failed", message: `${a.cmd} did not start` }; },
  };
}
