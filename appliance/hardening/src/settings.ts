// Purser OS hardening settings (appliance/hardening/; docs/security/purser-os-hardening.md): Lockdown Mode, the
// automatic reboot, the duress PIN and each app's network permission. Kept in their own file
// (/etc/purser/settings/hardening.json) beside Settings' settings.json, with the same rule (docs/security/purser-os.md,
// "Settings"): a change that TIGHTENS is one click; a change that LOOSENS needs the operator's PIN and a touch of the
// operator's security key (purser-settingsd's authorize), and both are logged. The duress PIN is sensitive either way
// (it can destroy keys), so setting or clearing it always needs the PIN and the key.
//
// Fail closed: a missing or unreadable file means the defaults below, which are the strict ones except where a
// control is opt-in by its nature (the duress PIN is off by default: it can destroy the owner's own keys).
import { z } from "zod";
import type { Device } from "../../shell/src/settings.js";
import { apply as applyPerm, Change as PermChange, direction as permDirection, Overrides, overrideFile, type Perms } from "./flatpakPerms.js";

/** GrapheneOS's choices for "auto reboot" (Settings > Security > Auto reboot) plus a few longer; 0 is off. */
export const REBOOT_HOURS = [0, 6, 8, 12, 18, 24, 36, 48, 72] as const;
export const APP_ID = /^[A-Za-z][A-Za-z0-9_-]*(\.[A-Za-z0-9_-]+){2,}$/; // a Flatpak application id (reverse DNS)

export const Hardening = z.object({
  v: z.literal(1),
  lockdown: z.boolean(),
  auto_reboot_hours: z.number().int().refine((n) => (REBOOT_HOURS as readonly number[]).includes(n), { message: `one of ${REBOOT_HOURS.join(", ")}` }),
  duress: z.object({ enabled: z.boolean(), scope: z.enum(["vault", "disk"]) }).strict(),
  apps: z.object({ network: z.record(z.string().regex(APP_ID), z.boolean()), perms: z.record(z.string().regex(APP_ID), Overrides).default({}) }).strict(),
}).strict();
export type Hardening = z.infer<typeof Hardening>;

export const defaults = (): Hardening => ({ v: 1, lockdown: false, auto_reboot_hours: 18, duress: { enabled: false, scope: "vault" }, apps: { network: {}, perms: {} } });

export const HPATHS = {
  settings: "/etc/purser/settings/hardening.json",
  conf: "/etc/purser/hardening.conf",
  lockdownConf: "/etc/purser/lockdown.conf",
  lockdownChromium: "/etc/chromium/policies/managed/zz-purser-lockdown.json",
  lockdownUsb: "/etc/usbguard/rules.d/40-purser-lockdown.conf",
  lockdownNft: "/etc/purser/lockdown.nft",
  appnet: "/etc/purser/appnet.conf",
  flatpakOverrides: "/var/lib/flatpak/overrides",
  duressHash: "/etc/purser/duress/duress.hash",
} as const;

/** What Lockdown Mode stops (and masks for this boot): the optional ways out and the optional parsers. */
export const LOCKDOWN_UNITS = [
  "purser-fetchd.timer", "purser-fetchd.service", "purser-egress-fetch.socket", "purser-egress-fetch.service",
  "purser-web-proxy.socket", "purser-web-proxy.service", "purser-browser.service", "purser-assistant@.service",
  "purser-defense@.service", "purser-sandbox-proxy@.service", "purser-sandbox-vm@.service", "purser-npu-triage.service",
] as const;
/** The service users whose outbound traffic Lockdown Mode drops (appliance/mkosi.extra/usr/lib/sysusers.d/purser.conf). */
export const LOCKDOWN_USERS = ["purser-fetch", "purser-fetchproxy", "purser-web", "purser-webproxy", "purser-sbx-proxy"] as const;

/**
 * Chromium's managed policy in Lockdown Mode (https://chromeenterprise.google/policies/): no JIT (V8 runs jitless, so
 * WebAssembly is off too; the class of bug Apple's Lockdown Mode removes the same way), no PDF viewer (PDFs go to the
 * DisposableVM), no device APIs, no downloads, WebRTC only through the proxy.
 */
export const LOCKDOWN_CHROMIUM = {
  DefaultJavaScriptJitSetting: 2,
  AlwaysOpenPdfExternally: true,
  DownloadRestrictions: 3,
  DefaultWebUsbGuardSetting: 2,
  DefaultSerialGuardSetting: 2,
  DefaultWebHidGuardSetting: 2,
  DefaultWebBluetoothGuardSetting: 2,
  DefaultFileSystemReadGuardSetting: 2,
  DefaultFileSystemWriteGuardSetting: 2,
  DefaultSensorsSetting: 2,
  DefaultLocalFontsSetting: 2,
  WebRtcIPHandling: "disable_non_proxied_udp",
  SpellCheckServiceEnabled: false,
  TranslateEnabled: false,
} as const;

export type Direction = "tighten" | "loosen" | "same" | "sensitive";
export interface Change { key: string; from: unknown; to: unknown; direction: Direction; next: Hardening }

export const KEYS = ["lockdown", "auto_reboot_hours", "duress.scope", "apps.network", "apps.perm"] as const;
const AppNet = z.object({ app: z.string().regex(APP_ID), allow: z.boolean() }).strict();

/** Which way a change goes. Lockdown on, a shorter reboot, an app's network off: tighten. The rest loosens. */
export function propose(cur: Hardening, key: string, value: unknown, base?: Perms): Change {
  switch (key) {
    case "lockdown": {
      const to = z.boolean().parse(value);
      return { key, from: cur.lockdown, to, direction: to === cur.lockdown ? "same" : to ? "tighten" : "loosen", next: { ...cur, lockdown: to } };
    }
    case "auto_reboot_hours": {
      const to = Hardening.shape.auto_reboot_hours.parse(value);
      const rank = (h: number) => (h === 0 ? Infinity : h);
      return { key, from: cur.auto_reboot_hours, to, direction: to === cur.auto_reboot_hours ? "same" : rank(to) < rank(cur.auto_reboot_hours) ? "tighten" : "loosen", next: { ...cur, auto_reboot_hours: to } };
    }
    case "duress.scope": {
      const to = z.enum(["vault", "disk"]).parse(value);
      return { key, from: cur.duress.scope, to, direction: to === cur.duress.scope ? "same" : "sensitive", next: { ...cur, duress: { ...cur.duress, scope: to } } };
    }
    case "apps.network": {
      const v = AppNet.parse(value);
      const from = cur.apps.network[v.app] ?? false;
      return { key, from: { app: v.app, allow: from }, to: v, direction: from === v.allow ? "same" : v.allow ? "loosen" : "tighten", next: { ...cur, apps: { ...cur.apps, network: { ...cur.apps.network, [v.app]: v.allow } } } };
    }
    case "apps.perm": {
      // The app permissions manager (flatpakPerms.ts): any grant loosens, any revocation tightens. The network
      // permission is apps.network's own; here it is refused so there is one place that decides it.
      const c = PermChange.parse(value);
      if (!APP_ID.test(c.app) || (c.kind === "shared" && c.name === "network")) throw new Error("not a permission change");
      if (!base) throw new Error("the app's own permissions are needed");
      const cur0 = cur.apps.perms[c.app] ?? Overrides.parse({});
      const dir = permDirection(base, cur0, c);
      return { key, from: { app: c.app, kind: c.kind, name: c.name }, to: c, direction: dir, next: { ...cur, apps: { ...cur.apps, perms: { ...cur.apps.perms, [c.app]: applyPerm(cur0, c) } } } };
    }
    default: throw new Error(`no hardening setting ${key} (the settings are ${KEYS.join(", ")})`);
  }
}

export interface File { path: string; content: string | null; mode: number }

const usbRule = (d: Device) => `allow id ${d.vendor}:${d.product} serial "${d.serial}" name "${d.name}"`;

/**
 * Every file the hardening settings write, from the settings alone (and Settings' enrolled USB devices, for Lockdown's
 * USB rule). null: the file is removed. purser-hardening --apply renders all of them again at every boot.
 */
export function render(h: Hardening, enrolled: readonly Device[] = []): File[] {
  const deny = Object.entries(h.apps.network).filter(([, allow]) => h.lockdown || !allow).map(([app]) => app).sort();
  const allow = Object.entries(h.apps.network).filter(([, a]) => a && !h.lockdown).map(([app]) => app).sort();
  const files: File[] = [
    { path: HPATHS.conf, mode: 0o644, content: [
      "# Written by purser-hardening from /etc/purser/settings/hardening.json: edits here do not survive a reboot.",
      `LOCKDOWN=${h.lockdown ? 1 : 0}`, `AUTO_REBOOT_HOURS=${h.auto_reboot_hours}`, `DURESS=${h.duress.enabled ? 1 : 0}`, `DURESS_SCOPE=${h.duress.scope}`, ""].join("\n") },
    { path: HPATHS.appnet, mode: 0o644, content: ["# Apps with no network (Flatpak --unshare=network, and the nftables cgroup sets): one id a line.", ...deny, ""].join("\n") },
    ...[...new Set([...Object.keys(h.apps.network), ...Object.keys(h.apps.perms)])].sort().map((app) => ({
      path: `${HPATHS.flatpakOverrides}/${app}`, mode: 0o644,
      // flatpak-override(1): the keyfile `flatpak override --system --unshare=network <app>` (and the other
      // overrides of the permissions manager) writes; the network is off unless allowed, and always in Lockdown.
      content: overrideFile(h.apps.perms[app] ?? Overrides.parse({}), allow.includes(app)),
    })),
  ];
  if (!h.lockdown) {
    files.push({ path: HPATHS.lockdownConf, mode: 0o644, content: null }, { path: HPATHS.lockdownChromium, mode: 0o644, content: null },
      { path: HPATHS.lockdownUsb, mode: 0o600, content: null }, { path: HPATHS.lockdownNft, mode: 0o644, content: null });
    return files;
  }
  const keys = enrolled.filter((d) => d.kind === "security-key");
  files.push(
    { path: HPATHS.lockdownConf, mode: 0o644, content: "# Lockdown Mode is on (Settings, Security Center). Read by the apps and the DispVM path.\nLOCKDOWN=1\nPREVIEWS=dispvm\nKNOWN_ONLY=1\n" },
    { path: HPATHS.lockdownChromium, mode: 0o644, content: `${JSON.stringify(LOCKDOWN_CHROMIUM, null, 2)}\n` },
    { path: HPATHS.lockdownUsb, mode: 0o600, content: [
      "# Lockdown Mode: only the enrolled security keys may be plugged in (so Lockdown can be turned off); every other",
      "# hot-plugged device is rejected, enrolled or not. Built-in (hardwired) devices are untouched (rules.conf).",
      ...keys.map(usbRule), 'reject with-connect-type "hotplug"', 'reject with-connect-type "unknown"', ""].join("\n") },
    { path: HPATHS.lockdownNft, mode: 0o644, content: [
      "#!/usr/sbin/nft -f",
      "# Lockdown Mode: the optional egress users get nothing out, whatever their own allowlists say.",
      "table inet purser_lockdown",
      "delete table inet purser_lockdown",
      "table inet purser_lockdown {",
      "  chain out {",
      "    type filter hook output priority -10; policy accept;",
      `    meta skuid { ${LOCKDOWN_USERS.join(", ")} } counter drop`,
      "  }",
      "}", ""].join("\n") },
  );
  return files;
}

/** What makes a change take effect now, where it can. */
export function commands(key: string, h: Hardening): string[][] {
  if (key === "lockdown") {
    return h.lockdown
      ? [["nft", "-f", HPATHS.lockdownNft], ["systemctl", "mask", "--runtime", "--now", ...LOCKDOWN_UNITS], ["systemctl", "restart", "usbguard.service"], ["/usr/libexec/purser/purser-hardening", "appnet-sync"]]
      : [["nft", "delete", "table", "inet", "purser_lockdown"], ["systemctl", "unmask", "--runtime", ...LOCKDOWN_UNITS], ["systemctl", "restart", "usbguard.service"], ["/usr/libexec/purser/purser-hardening", "appnet-sync"]];
  }
  if (key === "apps.network") return [["/usr/libexec/purser/purser-hardening", "appnet-sync"]];
  if (key === "apps.perm") return [];
  return [];
}
