// The app permissions manager (docs/security/purser-os-hardening.md, 14), in the manner of Flatseal
// (https://github.com/tchx84/Flatseal): every Flatpak app's permissions as its manifest asks for them, the owner's
// overrides on top, and what results. Overrides are Flatpak's own (flatpak-override(1); the keyfile format of
// flatpak-metadata(5)): written to /var/lib/flatpak/overrides/<app id>, which every launch of the app applies.
// Revoking anything is a tightening (one click); granting anything (a socket, a device, a folder, read-write where it
// was read-only, a bus name) is a loosening and needs the operator's PIN and security key.
import { z } from "zod";

export const SOCKETS = ["x11", "fallback-x11", "wayland", "pulseaudio", "session-bus", "system-bus", "ssh-auth", "pcsc", "cups", "gpg-agent", "inherit-wayland-socket"] as const;
export const DEVICES = ["dri", "input", "usb", "kvm", "shm", "all"] as const;
export const SHARED = ["network", "ipc"] as const;
export type Access = "none" | "ro" | "rw" | "create";
const RANK: Record<Access, number> = { none: 0, ro: 1, rw: 2, create: 3 };

/** A filesystem entry as flatpak-metadata(5) names it: host, host-os, host-etc, home, xdg-*, ~/path, /path. */
export const FS_NAME = /^(host|host-os|host-etc|home|xdg-(desktop|documents|download|music|pictures|public-share|videos|templates|config|cache|data|run)(\/[A-Za-z0-9._ -]{1,80})*|~\/[A-Za-z0-9._/ -]{1,200}|\/[A-Za-z0-9._/ -]{1,200})$/;
export const BUS_NAME = /^[A-Za-z_][A-Za-z0-9_-]*(\.[A-Za-z_][A-Za-z0-9_-]*)+(\.\*)?$/;

export const Overrides = z.object({
  shared: z.partialRecord(z.enum(SHARED), z.boolean()).default({}),
  sockets: z.partialRecord(z.enum(SOCKETS), z.boolean()).default({}),
  devices: z.partialRecord(z.enum(DEVICES), z.boolean()).default({}),
  filesystems: z.record(z.string().regex(FS_NAME), z.enum(["none", "ro", "rw", "create"])).default({}),
  talk: z.record(z.string().regex(BUS_NAME), z.enum(["none", "talk"])).default({}),
}).strict();
export type Overrides = z.infer<typeof Overrides>;

export interface Perms { shared: Set<string>; sockets: Set<string>; devices: Set<string>; filesystems: Map<string, Access>; talk: Map<string, "none" | "talk"> }

const list = (v: string | undefined) => (v ?? "").split(";").map((s) => s.trim()).filter(Boolean);

/** `flatpak info --show-permissions <app>` (a keyfile: [Context] and [Session Bus Policy]); unknown entries are ignored. */
export function parsePermissions(text: string): Perms {
  const p: Perms = { shared: new Set(), sockets: new Set(), devices: new Set(), filesystems: new Map(), talk: new Map() };
  let section = "";
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    const sec = /^\[(.+)\]$/.exec(line);
    if (sec) { section = sec[1]!; continue; }
    const kv = /^([^=]+)=(.*)$/.exec(line);
    if (!kv) continue;
    const [k, v] = [kv[1]!.trim(), kv[2]!];
    if (section === "Context") {
      const add = (set: Set<string>, allowed: readonly string[]) => { for (const x of list(v)) { const neg = x.startsWith("!"); const n = neg ? x.slice(1) : x; if (allowed.includes(n)) { if (neg) set.delete(n); else set.add(n); } } };
      if (k === "shared") add(p.shared, SHARED);
      else if (k === "sockets") add(p.sockets, SOCKETS);
      else if (k === "devices") add(p.devices, DEVICES);
      else if (k === "filesystems") for (const x of list(v)) {
        const neg = x.startsWith("!"); const body = neg ? x.slice(1) : x;
        const m = /^(.*?)(?::(ro|rw|create))?$/.exec(body)!;
        if (FS_NAME.test(m[1]!)) p.filesystems.set(m[1]!, neg ? "none" : ((m[2] as Access | undefined) ?? "rw"));
      }
    } else if (section === "Session Bus Policy" && BUS_NAME.test(k)) p.talk.set(k, v.trim() === "none" ? "none" : "talk");
  }
  return p;
}

/** What the app gets: its own permissions with the owner's overrides applied. */
export function effective(base: Perms, o: Overrides): Perms {
  const e: Perms = { shared: new Set(base.shared), sockets: new Set(base.sockets), devices: new Set(base.devices), filesystems: new Map(base.filesystems), talk: new Map(base.talk) };
  for (const [k, on] of Object.entries(o.shared)) { if (on) e.shared.add(k); else e.shared.delete(k); }
  for (const [k, on] of Object.entries(o.sockets)) { if (on) e.sockets.add(k); else e.sockets.delete(k); }
  for (const [k, on] of Object.entries(o.devices)) { if (on) e.devices.add(k); else e.devices.delete(k); }
  for (const [k, a] of Object.entries(o.filesystems)) e.filesystems.set(k, a);
  for (const [k, a] of Object.entries(o.talk)) e.talk.set(k, a);
  return e;
}

export type Kind = "shared" | "sockets" | "devices" | "filesystems" | "talk";
export const Change = z.discriminatedUnion("kind", [
  z.object({ app: z.string(), kind: z.literal("shared"), name: z.enum(SHARED), value: z.boolean() }).strict(),
  z.object({ app: z.string(), kind: z.literal("sockets"), name: z.enum(SOCKETS), value: z.boolean() }).strict(),
  z.object({ app: z.string(), kind: z.literal("devices"), name: z.enum(DEVICES), value: z.boolean() }).strict(),
  z.object({ app: z.string(), kind: z.literal("filesystems"), name: z.string().regex(FS_NAME), value: z.enum(["none", "ro", "rw", "create"]) }).strict(),
  z.object({ app: z.string(), kind: z.literal("talk"), name: z.string().regex(BUS_NAME), value: z.enum(["none", "talk"]) }).strict(),
]);
export type Change = z.infer<typeof Change>;

/** Which way one change goes, from what the app gets now (base and overrides) to what it would get. */
export function direction(base: Perms, cur: Overrides, c: Change): "tighten" | "loosen" | "same" {
  const now = effective(base, cur);
  if (c.kind === "shared" || c.kind === "sockets" || c.kind === "devices") {
    const had = now[c.kind].has(c.name);
    return had === c.value ? "same" : c.value ? "loosen" : "tighten";
  }
  if (c.kind === "filesystems") {
    const had = RANK[now.filesystems.get(c.name) ?? "none"], to = RANK[c.value];
    return had === to ? "same" : to > had ? "loosen" : "tighten";
  }
  const had = now.talk.get(c.name) ?? "none";
  return had === c.value ? "same" : c.value === "talk" ? "loosen" : "tighten";
}

export function apply(cur: Overrides, c: Change): Overrides {
  const n = Overrides.parse(JSON.parse(JSON.stringify(cur)));
  (n[c.kind] as Record<string, unknown>)[c.name] = c.value;
  return n;
}

/**
 * The override keyfile (flatpak-override(1)): the network permission (the per-app network setting decides it) and
 * every other override. Negations are written as "!name", exactly as `flatpak override --nosocket=x11` would.
 */
export function overrideFile(o: Overrides, networkAllowed: boolean): string {
  const bools = (rec: Record<string, boolean | undefined>) => Object.keys(rec).sort().map((k) => `${rec[k] ? "" : "!"}${k};`).join("");
  const shared = { ...o.shared, network: networkAllowed };
  const fs = Object.keys(o.filesystems).sort().map((k) => (o.filesystems[k] === "none" ? `!${k};` : `${k}${o.filesystems[k] === "rw" ? "" : `:${o.filesystems[k]}`};`)).join("");
  const lines = ["[Context]", `shared=${bools(shared)}`];
  if (Object.keys(o.sockets).length) lines.push(`sockets=${bools(o.sockets)}`);
  if (Object.keys(o.devices).length) lines.push(`devices=${bools(o.devices)}`);
  if (fs) lines.push(`filesystems=${fs}`);
  if (Object.keys(o.talk).length) lines.push("", "[Session Bus Policy]", ...Object.keys(o.talk).sort().map((k) => `${k}=${o.talk[k]}`));
  return `${lines.join("\n")}\n`;
}

/** For the Settings page: every permission row of one app, with its source. */
export function rows(base: Perms, o: Overrides): { kind: Kind; name: string; value: string; overridden: boolean }[] {
  const e = effective(base, o);
  const out: { kind: Kind; name: string; value: string; overridden: boolean }[] = [];
  for (const n of SHARED) out.push({ kind: "shared", name: n, value: e.shared.has(n) ? "on" : "off", overridden: n in o.shared });
  for (const n of SOCKETS) if (base.sockets.has(n) || n in o.sockets) out.push({ kind: "sockets", name: n, value: e.sockets.has(n) ? "on" : "off", overridden: n in o.sockets });
  for (const n of DEVICES) if (base.devices.has(n) || n in o.devices) out.push({ kind: "devices", name: n, value: e.devices.has(n) ? "on" : "off", overridden: n in o.devices });
  for (const [n, a] of e.filesystems) out.push({ kind: "filesystems", name: n, value: a, overridden: n in o.filesystems });
  for (const [n, a] of e.talk) out.push({ kind: "talk", name: n, value: a, overridden: n in o.talk });
  return out;
}
