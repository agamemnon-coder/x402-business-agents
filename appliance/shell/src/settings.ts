// Purser OS Settings: every setting, the exact system configuration it writes, and which way a change goes.
//
// The rule (docs/security/purser-os.md, "Settings"): a change that TIGHTENS security is one click; a change that
// LOOSENS it needs the operator's PIN and a touch of the operator's security key, and is logged either way
// (settingsd.ts). Nothing here is cosmetic: render() turns the settings into files in the places the system reads them
// (Chromium's managed policy, logind, udev, USBGuard, modprobe, chrony, journald, the egress proxy, the update check),
// and commands() into the commands that make a change take effect now where it can.
//
// Fail closed: the strict defaults live read-only in /usr (verity); what render() writes for the defaults never
// loosens anything, and a lost or unreadable settings file means the defaults. The settings file itself is parsed with
// zod (strict) before use: it is data, never instructions.
import { z } from "zod";

export const HOSTNAME = /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/;
const host = z.string().regex(HOSTNAME);
const hex4 = z.string().regex(/^[0-9a-f]{4}$/);
/** One enrolled USB device: exactly this vendor, product and serial (usbguard-rules.conf(5) attributes). */
export const Device = z.object({
  vendor: hex4,
  product: hex4,
  serial: z.string().regex(/^[A-Za-z0-9._-]{1,64}$/),
  name: z.string().regex(/^[A-Za-z0-9 ._()+-]{1,64}$/),
  kind: z.enum(["security-key", "keyboard"]),
}).strict();
export type Device = z.infer<typeof Device>;

/** A model id as the owner's access names it (Settings, Claude): never hard-coded here. */
export const MODEL_ID = /^[a-z0-9][a-z0-9.:_-]{2,80}$/;
/** The SIEM endpoint: otlp://host:port (OTLP/HTTP, TLS) or syslog-tls://host:port (RFC 5425). */
export const SIEM_ENDPOINT = /^(otlp|syslog-tls):\/\/((?=.{1,253}:)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+):([0-9]{2,5})$/;
export const IDLE_MINUTES = [1, 2, 5, 10, 15, 30] as const;
/** When a ready security update may restart this computer by itself: three hours from this one (the machine's clock: UTC). */
export const RESTART_HOURS = [0, 2, 4, 12, 20, 22] as const;
export const JOURNAL_DAYS = [90, 180, 400, 730] as const;
const oneOf = <T extends readonly number[]>(xs: T) => z.number().int().refine((n) => (xs as readonly number[]).includes(n), { message: `one of ${xs.join(", ")}` });

export const Settings = z.object({
  v: z.literal(1),
  lock: z.object({ idle_minutes: oneOf(IDLE_MINUTES), on_key_removal: z.boolean(), lid: z.enum(["suspend", "poweroff"]) }).strict(),
  usb: z.object({ enrolled: z.array(Device).max(16) }).strict(),
  radios: z.object({ wifi: z.boolean(), microphone: z.boolean() }).strict(),
  network: z.object({ cloud_host: z.union([host, z.literal("")]) }).strict(),
  time: z.object({ min_sources: z.number().int().min(1).max(3) }).strict(),
  updates: z.object({ channel: z.enum(["stable", "candidate"]), auto_check: z.boolean(), release_host: z.union([host, z.literal("")]),
    // P07-015. Defaults here too: a settings file from before them still reads.
    auto_security: z.boolean().default(false), restart_hour: oneOf(RESTART_HOURS).default(2) }).strict(),
  privacy: z.object({ journal_days: oneOf(JOURNAL_DAYS) }).strict(),
  // Purser OS v2: everything new is off by default, and switching it on loosens (the operator's PIN and key).
  features: z.object({ defense: z.boolean(), assistant: z.boolean(), browser: z.boolean() }).strict().default({ defense: false, assistant: false, browser: false }),
  claude: z.object({ model: z.union([z.string().regex(MODEL_ID), z.literal("")]) }).strict().default({ model: "" }),
  integrations: z.object({ github: z.boolean(), cloud_guard: z.boolean(), updates_github: z.boolean() }).strict().default({ github: false, cloud_guard: false, updates_github: false }),
  siem: z.object({ endpoint: z.union([z.string().regex(SIEM_ENDPOINT), z.literal("")]) }).strict().default({ endpoint: "" }),
}).strict();
export type Settings = z.infer<typeof Settings>;

/** The strict defaults. The Purser Cloud host comes from the key host's relying party (first boot) when known. */
export function defaults(cloudHost = ""): Settings {
  return {
    v: 1,
    lock: { idle_minutes: 5, on_key_removal: true, lid: "poweroff" },
    usb: { enrolled: [] },
    radios: { wifi: true, microphone: false },
    network: { cloud_host: HOSTNAME.test(cloudHost) ? cloudHost : "" },
    time: { min_sources: 2 },
    updates: { channel: "stable", auto_check: true, release_host: "", auto_security: false, restart_hour: 2 },
    privacy: { journal_days: 400 },
    features: { defense: false, assistant: false, browser: false },
    claude: { model: "" },
    integrations: { github: false, cloud_guard: false, updates_github: false },
    siem: { endpoint: "" },
  };
}

export type Direction = "tighten" | "loosen" | "same";
export type Effect = "now" | "next boot" | "next login";

/** One setting: its key, its value's shape, which way a change goes, when it takes effect, and the files it writes. */
interface Def<T> {
  key: string;
  schema: z.ZodType<T>;
  get: (s: Settings) => T;
  set: (s: Settings, v: T) => Settings;
  direction: (from: T, to: T) => Direction;
  effect: Effect;
  /** The absolute paths render() writes for this setting (the test holds every setting to exactly these). */
  writes: readonly string[];
}
const def = <T>(d: Def<T>): Def<unknown> => d as unknown as Def<unknown>;
const cmp = (from: number, to: number, stricterIsSmaller: boolean): Direction =>
  from === to ? "same" : (to < from) === stricterIsSmaller ? "tighten" : "loosen";
const bool = (from: boolean, to: boolean, strictWhen: boolean): Direction => from === to ? "same" : to === strictWhen ? "tighten" : "loosen";
const sameDevice = (a: Device, b: Device) => a.vendor === b.vendor && a.product === b.product && a.serial === b.serial;

export const PATHS = {
  chromium: "/etc/chromium/policies/managed/zz-purser-settings.json",
  logind: "/etc/systemd/logind.conf.d/60-purser-settings.conf",
  keyRemoval: "/run/udev/rules.d/90-purser-key-removal.rules",
  usbguard: "/etc/usbguard/rules.d/50-purser-enrolled.conf",
  microphone: "/etc/modprobe.d/purser-microphone.conf",
  wifi: "/etc/purser/settings/rfkill-wlan",
  egress: "/etc/purser/egress.conf",
  chrony: "/etc/chrony.d/50-purser-settings.conf",
  update: "/etc/purser/update.conf",
  journald: "/etc/systemd/journald.conf.d/60-purser-settings.conf",
  claude: "/etc/purser/claude.conf",
  browser: "/etc/purser/browser.conf",
  fetch: "/etc/purser/fetch.conf",
  egressFetch: "/etc/purser/egress-fetch.conf",
} as const;
const offOn = (key: string, get: (s: Settings) => boolean, set: (s: Settings, v: boolean) => Settings, writes: readonly string[]) =>
  def<boolean>({ key, schema: z.boolean(), get, set, direction: (a, b) => bool(a, b, false), effect: "now", writes });
const emptyIsStrict = (a: string, b: string): Direction => (a === b ? "same" : b === "" ? "tighten" : "loosen");

export const DEFS: readonly Def<unknown>[] = [
  def<number>({ key: "lock.idle_minutes", schema: oneOf(IDLE_MINUTES), get: (s) => s.lock.idle_minutes, set: (s, v) => ({ ...s, lock: { ...s.lock, idle_minutes: v } }),
    direction: (a, b) => cmp(a, b, true), effect: "now", writes: [PATHS.chromium, PATHS.logind] }),
  def<boolean>({ key: "lock.on_key_removal", schema: z.boolean(), get: (s) => s.lock.on_key_removal, set: (s, v) => ({ ...s, lock: { ...s.lock, on_key_removal: v } }),
    direction: (a, b) => bool(a, b, true), effect: "now", writes: [PATHS.keyRemoval] }),
  def<string>({ key: "lock.lid", schema: z.enum(["suspend", "poweroff"]), get: (s) => s.lock.lid, set: (s, v) => ({ ...s, lock: { ...s.lock, lid: v as "suspend" | "poweroff" } }),
    direction: (a, b) => a === b ? "same" : b === "poweroff" ? "tighten" : "loosen", effect: "next boot", writes: [PATHS.logind] }),
  def<Device[]>({ key: "usb.enrolled", schema: z.array(Device).max(16), get: (s) => s.usb.enrolled, set: (s, v) => ({ ...s, usb: { enrolled: v } }),
    direction: (a, b) => {
      const added = b.some((d) => !a.some((x) => sameDevice(x, d)));
      const removed = a.some((d) => !b.some((x) => sameDevice(x, d)));
      return added ? "loosen" : removed ? "tighten" : "same";
    }, effect: "now", writes: [PATHS.usbguard] }),
  def<boolean>({ key: "radios.wifi", schema: z.boolean(), get: (s) => s.radios.wifi, set: (s, v) => ({ ...s, radios: { ...s.radios, wifi: v } }),
    direction: (a, b) => bool(a, b, false), effect: "now", writes: [PATHS.wifi] }),
  def<boolean>({ key: "radios.microphone", schema: z.boolean(), get: (s) => s.radios.microphone, set: (s, v) => ({ ...s, radios: { ...s.radios, microphone: v } }),
    direction: (a, b) => bool(a, b, false), effect: "next boot", writes: [PATHS.microphone] }),
  def<string>({ key: "network.cloud_host", schema: z.union([host, z.literal("")]), get: (s) => s.network.cloud_host, set: (s, v) => ({ ...s, network: { cloud_host: v } }),
    direction: (a, b) => a === b ? "same" : b === "" ? "tighten" : "loosen", effect: "now", writes: [PATHS.egress, PATHS.chromium] }),
  def<number>({ key: "time.min_sources", schema: z.number().int().min(1).max(3), get: (s) => s.time.min_sources, set: (s, v) => ({ ...s, time: { min_sources: v } }),
    direction: (a, b) => cmp(a, b, false), effect: "now", writes: [PATHS.chrony] }),
  def<string>({ key: "updates.channel", schema: z.enum(["stable", "candidate"]), get: (s) => s.updates.channel, set: (s, v) => ({ ...s, updates: { ...s.updates, channel: v as "stable" | "candidate" } }),
    direction: (a, b) => a === b ? "same" : b === "stable" ? "tighten" : "loosen", effect: "now", writes: [PATHS.update] }),
  def<boolean>({ key: "updates.auto_check", schema: z.boolean(), get: (s) => s.updates.auto_check, set: (s, v) => ({ ...s, updates: { ...s.updates, auto_check: v } }),
    direction: (a, b) => bool(a, b, true), effect: "now", writes: [PATHS.update] }),
  def<string>({ key: "updates.release_host", schema: z.union([host, z.literal("")]), get: (s) => s.updates.release_host, set: (s, v) => ({ ...s, updates: { ...s.updates, release_host: v } }),
    direction: (a, b) => a === b ? "same" : b === "" ? "tighten" : "loosen", effect: "now", writes: [PATHS.update] }),
  // Asked once: on needs the operator's PIN and key (the hardware key itself, provisional.ts), off is one click.
  offOn("updates.auto_security", (s) => s.updates.auto_security, (s, v) => ({ ...s, updates: { ...s.updates, auto_security: v } }), [PATHS.update]),
  // Other hours are not what the operator allowed: PIN and key again.
  def<number>({ key: "updates.restart_hour", schema: oneOf(RESTART_HOURS), get: (s) => s.updates.restart_hour, set: (s, v) => ({ ...s, updates: { ...s.updates, restart_hour: v } }),
    direction: (a, b) => (a === b ? "same" : "loosen"), effect: "now", writes: [PATHS.update] }),
  def<number>({ key: "privacy.journal_days", schema: oneOf(JOURNAL_DAYS), get: (s) => s.privacy.journal_days, set: (s, v) => ({ ...s, privacy: { journal_days: v } }),
    direction: (a, b) => cmp(a, b, false), effect: "now", writes: [PATHS.journald] }),
  offOn("features.defense", (s) => s.features.defense, (s, v) => ({ ...s, features: { ...s.features, defense: v } }), [PATHS.claude]),
  offOn("features.assistant", (s) => s.features.assistant, (s, v) => ({ ...s, features: { ...s.features, assistant: v } }), [PATHS.claude]),
  offOn("features.browser", (s) => s.features.browser, (s, v) => ({ ...s, features: { ...s.features, browser: v } }), [PATHS.browser]),
  def<string>({ key: "claude.model", schema: z.union([z.string().regex(MODEL_ID), z.literal("")]), get: (s) => s.claude.model, set: (s, v) => ({ ...s, claude: { model: v } }),
    direction: emptyIsStrict, effect: "now", writes: [PATHS.claude] }),
  offOn("integrations.github", (s) => s.integrations.github, (s, v) => ({ ...s, integrations: { ...s.integrations, github: v } }), [PATHS.fetch, PATHS.egressFetch]),
  offOn("integrations.cloud_guard", (s) => s.integrations.cloud_guard, (s, v) => ({ ...s, integrations: { ...s.integrations, cloud_guard: v } }), [PATHS.fetch, PATHS.egressFetch]),
  offOn("integrations.updates_github", (s) => s.integrations.updates_github, (s, v) => ({ ...s, integrations: { ...s.integrations, updates_github: v } }), [PATHS.fetch, PATHS.egressFetch]),
  def<string>({ key: "siem.endpoint", schema: z.union([z.string().regex(SIEM_ENDPOINT), z.literal("")]), get: (s) => s.siem.endpoint, set: (s, v) => ({ ...s, siem: { endpoint: v } }),
    direction: emptyIsStrict, effect: "now", writes: [PATHS.fetch, PATHS.egressFetch] }),
];

/** The fetch proxy's allowlist, exactly: what the switched-on integrations need, and nothing else. */
export function fetchAllow(s: Settings): { host: string; port: number }[] {
  const out: { host: string; port: number }[] = [];
  if (s.integrations.github || s.integrations.updates_github) out.push({ host: "api.github.com", port: 443 });
  if (s.integrations.updates_github) out.push({ host: "release-assets.githubusercontent.com", port: 443 });
  if (s.integrations.cloud_guard && s.network.cloud_host) out.push({ host: s.network.cloud_host, port: 443 });
  const m = SIEM_ENDPOINT.exec(s.siem.endpoint);
  if (m) out.push({ host: m[2]!, port: Number(m[6]) });
  return out;
}
export const defOf = (key: string) => DEFS.find((d) => d.key === key);

/** One file render() writes: content, or null for "must not exist" (the strict default in /usr applies). */
export interface RenderedFile { path: string; mode: number; content: string | null }

const usbguardRule = (d: Device) =>
  `allow id ${d.vendor}:${d.product} serial "${d.serial}" name "${d.name}" with-connect-type "hotplug"`;

/** Every file the settings decide, for these settings. The same input always gives the same bytes. */
export function render(s: Settings): RenderedFile[] {
  const allow = ["http://127.0.0.1:8450"];
  if (s.network.cloud_host) allow.push(`https://${s.network.cloud_host}`);
  const chromium = {
    _comment: "Written by Purser OS Settings (purser-settingsd) from /etc/purser/settings/settings.json; the base policy is /usr/lib/purser/chromium/policies/managed/purser.json. Test money only.",
    URLAllowlist: allow,
    IdleTimeout: s.lock.idle_minutes,
    IdleTimeoutActions: ["close_browsers", "clear_browsing_history", "clear_cookies_and_other_site_data", "clear_cached_images_and_files"],
  };
  return [
    { path: PATHS.chromium, mode: 0o644, content: `${JSON.stringify(chromium, null, 2)}\n` },
    { path: PATHS.logind, mode: 0o644, content: `# Purser OS Settings: Screen lock. Text sessions idle this long are ended; closing the lid ${s.lock.lid === "poweroff" ? "powers off (the disk key leaves RAM)" : "suspends (the session ends first: purser-lock-sleep.service)"}.\n[Login]\nStopIdleSessionSec=${s.lock.idle_minutes * 60}\nHandleLidSwitch=${s.lock.lid}\nHandleLidSwitchExternalPower=${s.lock.lid}\nHandleLidSwitchDocked=${s.lock.lid}\n` },
    // On: the rule in /usr applies (no file here). Off: an empty file of the same name masks it (udev(7)).
    { path: PATHS.keyRemoval, mode: 0o644, content: s.lock.on_key_removal ? null : "# Purser OS Settings: lock on key removal is OFF (the operator's PIN and key allowed it).\n" },
    { path: PATHS.usbguard, mode: 0o600, content: `# Purser OS Settings: USB, the enrolled devices (exact id and serial). usbguard-daemon requires 0600.\n${s.usb.enrolled.map(usbguardRule).join("\n")}${s.usb.enrolled.length ? "\n" : ""}` },
    // Off: the /usr file's "install snd_soc_dmic /bin/false" applies. On: this same-named file replaces it (modprobe.d(5)).
    { path: PATHS.microphone, mode: 0o644, content: s.radios.microphone ? "# Purser OS Settings: the microphone is ON (the operator's PIN and key allowed it). Replaces /usr/lib/modprobe.d/purser-microphone.conf.\n" : null },
    { path: PATHS.wifi, mode: 0o644, content: s.radios.wifi ? "unblock\n" : "block\n" },
    { path: PATHS.egress, mode: 0o644, content: `# Purser OS Settings: Network. The kiosk's one allowed HTTPS host (purser-egress), port 443 only.\nCLOUD_HOST=${s.network.cloud_host}\n` },
    { path: PATHS.chrony, mode: 0o644, content: `# Purser OS Settings: Time. How many authenticated (NTS) sources must agree.\nminsources ${s.time.min_sources}\n` },
    { path: PATHS.update, mode: 0o644, content: `# Purser OS Settings: Updates. Installing needs the operator, but for security updates when AUTO_SECURITY=yes (allowed once with PIN and key).\nCHANNEL=${s.updates.channel}\nAUTO_CHECK=${s.updates.auto_check ? "yes" : "no"}\nRELEASE_HOST=${s.updates.release_host}\nAUTO_SECURITY=${s.updates.auto_security ? "yes" : "no"}\nRESTART_HOUR=${s.updates.restart_hour}\n` },
    { path: PATHS.journald, mode: 0o644, content: `# Purser OS Settings: Privacy. How long the journal (and its audit records) is kept.\n[Journal]\nMaxRetentionSec=${s.privacy.journal_days}day\n` },
    { path: PATHS.claude, mode: 0o644, content: `# Purser OS Settings: Claude. The owner's own systems only; off by default. The API key is sealed to the TPM, never here.\nDEFENSE=${s.features.defense ? "yes" : "no"}\nASSISTANT=${s.features.assistant ? "yes" : "no"}\nMODEL=${s.claude.model}\n` },
    { path: PATHS.browser, mode: 0o644, content: `# Purser OS Settings: the secure browser (separate user, own sandbox, blocklist, no keys). Off by default.\nENABLED=${s.features.browser ? "yes" : "no"}\n` },
    { path: PATHS.fetch, mode: 0o644, content: `# Purser OS Settings: Integrations (purser-fetchd), read-only. Tokens are sealed to the TPM, never here.\nGITHUB=${s.integrations.github ? "yes" : "no"}\nCLOUD_GUARD=${s.integrations.cloud_guard ? "yes" : "no"}\nUPDATES_GITHUB=${s.integrations.updates_github ? "yes" : "no"}\nSIEM=${SIEM_ENDPOINT.exec(s.siem.endpoint)?.[1] ?? ""}\nSIEM_ENDPOINT=${s.siem.endpoint.replace(/^[a-z-]+:\/\//, "")}\n` },
    { path: PATHS.egressFetch, mode: 0o644, content: `# Purser OS Settings: the fetch proxy's allowlist (purser-egress --fetch, 127.0.0.1:8452), exactly.\n${fetchAllow(s).map((a) => `ALLOW=${a.host}:${a.port}\n`).join("")}` },
  ];
}

/** The commands that make a setting take effect now (run by settingsd, as root, after the files are written). */
export function commands(key: string, s: Settings): string[][] {
  switch (key) {
    case "lock.idle_minutes": return [];
    case "lock.on_key_removal": return [["udevadm", "control", "--reload"]];
    case "lock.lid": return [];
    case "usb.enrolled": return [["systemctl", "restart", "usbguard.service"]];
    case "radios.wifi": return [["rfkill", s.radios.wifi ? "unblock" : "block", "wlan"]];
    case "radios.microphone": return [];
    case "network.cloud_host": return [["systemctl", "restart", "purser-egress.service", "purser-egress-sets.service"]];
    case "time.min_sources": return [["systemctl", "restart", "chronyd.service"]];
    case "updates.channel": return [];
    case "updates.auto_check": return [["systemctl", s.updates.auto_check ? "enable" : "disable", "--now", "purser-update-check.timer"]];
    case "updates.auto_security": return [["systemctl", s.updates.auto_security ? "enable" : "disable", "--now", "purser-update-auto.timer"]];
    case "updates.release_host": return [["systemctl", "restart", "purser-egress-sets.service"]];
    case "privacy.journal_days": return [["systemctl", "restart", "systemd-journald.service"]];
    case "features.browser": return s.features.browser ? [] : [["systemctl", "stop", "purser-browser.service"]];
    case "integrations.github": case "integrations.cloud_guard": case "integrations.updates_github": case "siem.endpoint": {
      const any = s.integrations.github || s.integrations.cloud_guard || s.integrations.updates_github || s.siem.endpoint !== "";
      return [["systemctl", "restart", "purser-egress-fetch.service", "purser-egress-sets.service"], ["systemctl", any ? "enable" : "disable", "--now", "purser-fetchd.timer"]];
    }
    default: return [];
  }
}

/** A proposed change: its setting, the value before and after, and which way it goes. */
export interface Change { key: string; from: unknown; to: unknown; direction: Direction; next: Settings }
export function propose(current: Settings, key: string, value: unknown): Change {
  const d = defOf(key);
  if (!d) throw new Error(`unknown setting ${key}`);
  const to = d.schema.parse(value);
  const from = d.get(current);
  const next = Settings.parse(d.set(current, to));
  return { key, from, to, direction: d.direction(from, to), next };
}

/** RFC 8785-style canonical JSON for the values here (objects with sorted keys, no numbers beyond integers). */
export function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(v);
}
