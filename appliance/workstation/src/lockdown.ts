// Purser Lockdown Mode (ROADMAP 436, 445): one switch, as on Apple devices. ON is instant and needs nothing: it only
// takes away. OFF gives back, so it goes through the gate: the owner's PIN and a touch of the key on the secure screen
// (purser-gated "lockdown.off"), like every other outward action.
//
// While it is on:
//   - every new USB device is rejected (USBGuard's InsertedDevicePolicy=reject; known devices that are plugged in stay);
//   - every radio is off but the Wi-Fi in use (rfkill, per type); with no Wi-Fi in use, that one too;
//   - the gate confirms no new outward action but turning Lockdown Mode off (gated.ts asks lockdownRefusal);
//   - nothing leaves the machine but the vault's link: N2 to N1 through the broker's relay (nftables table
//     inet purser_lockdown, a drop in its own table, so it can only tighten whatever else is loaded);
//   - it stays on across restarts (purser-lockdown.service reads the state at boot) until turned off with PIN and key.
//
// The state lives in the gate's directory (/var/lib/purser-gate/lockdown.json, the gate's user owns it): the desktop
// user can read it, never write it. A state file that is there but cannot be read counts as ON: a broken file never
// loosens anything. The guard (shell/src/guard.ts "lockdown-breach") watches it hold while it is on.
import { z } from "zod";
import { LOCKDOWN_STATE } from "../../shell/src/guard.js";

export const LOCKDOWN_FILE = LOCKDOWN_STATE;
export const LOCKDOWN_RULES = "/run/purser/lockdown.nft";
export const LOCKDOWN_TABLE = "purser_lockdown";
/** rfkill's radio types (linux/rfkill.h). In lockdown every one is blocked but the Wi-Fi in use. */
export const RFKILL_TYPES = ["bluetooth", "wwan", "uwb", "wimax", "gps", "fm", "nfc", "wlan"] as const;

const Iface = z.string().regex(/^[A-Za-z0-9_.:-]{1,32}$/);
const Event = z.strictObject({ at: z.number().int().nonnegative(), on: z.boolean(), by: z.enum(["owner", "gate", "unreadable"]), detail: z.string().max(160) });
export const LockdownState = z.strictObject({
  schema: z.literal("purser.lockdown/v1"),
  on: z.boolean(),
  since: z.number().int().nonnegative().nullable(),
  /** The Wi-Fi interface kept when it was turned on; null: none was in use, so every radio is off. */
  wifi: Iface.nullable(),
  history: z.array(Event).max(50),
});
export type LockdownState = z.infer<typeof LockdownState>;
export type LockdownEvent = z.infer<typeof Event>;

export const offState = (): LockdownState => ({ schema: "purser.lockdown/v1", on: false, since: null, wifi: null, history: [] });

/** Read the state file's text: none is off; one that does not parse is ON (fail closed), keeping no Wi-Fi. */
export function readLockdown(text: string | null): LockdownState {
  if (text === null) return offState();
  let raw: unknown = null;
  try { raw = JSON.parse(text); } catch { /* below */ }
  const p = LockdownState.safeParse(raw);
  if (p.success) return p.data;
  return { schema: "purser.lockdown/v1", on: true, since: null, wifi: null, history: [{ at: 0, on: true, by: "unreadable", detail: "the state file could not be read: Lockdown Mode counts as on" }] };
}

const push = (h: LockdownEvent[], e: LockdownEvent) => [...h, e].slice(-50);

/** ON: at once, no PIN. Already on stays as it was (its start and the Wi-Fi it kept do not move). */
export function lockdownOn(prev: LockdownState, now: number, wifi: string | null): LockdownState {
  if (prev.on) return prev;
  const w = wifi !== null && Iface.safeParse(wifi).success ? wifi : null;
  return { schema: "purser.lockdown/v1", on: true, since: now, wifi: w, history: push(prev.history, { at: now, on: true, by: "owner", detail: w ? `on; Wi-Fi ${w} kept for the vault's link` : "on; every radio off" }) };
}

/** OFF: only after the gate's grant for exactly { kind: "lockdown.off" } (purser-gated calls this in execute). */
export function lockdownOff(prev: LockdownState, now: number): LockdownState {
  return { schema: "purser.lockdown/v1", on: false, since: null, wifi: null, history: push(prev.history, { at: now, on: false, by: "gate", detail: "off with the owner's PIN and key; radios stay off until turned on" }) };
}

/** While Lockdown Mode is on, the gate confirms nothing but turning it off. null: may go on to the PIN and key. */
export function lockdownRefusal(st: LockdownState, kind: unknown): { code: "lockdown"; reason: string } | null {
  if (!st.on || kind === "lockdown.off") return null;
  return { code: "lockdown", reason: "Lockdown Mode is on: no new outward action until it is turned off with your PIN and key" };
}

/** The Wi-Fi in use, from `nmcli -t -f DEVICE,TYPE,STATE device`: the first wifi device that is connected. */
export function wifiInUse(nmcli: string): string | null {
  for (const l of nmcli.split("\n")) {
    const [dev, type, state] = l.trim().split(":");
    if (type === "wifi" && state === "connected" && dev && Iface.safeParse(dev).success) return dev;
  }
  return null;
}

/** The nftables table: nothing new leaves but the vault's relay to N1 (and DHCP and neighbour discovery for the Wi-Fi). */
export function lockdownRules(n1: { host: string | null; port: number }): string {
  const ip = n1.host && /^((25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(25[0-5]|2[0-4]\d|1?\d?\d)$/.test(n1.host) ? n1.host : null;
  const port = Number.isInteger(n1.port) && n1.port >= 1 && n1.port <= 65535 ? n1.port : 7443;
  const vault = ip ? `    meta skuid "purser-vault" ip daddr ${ip} tcp dport ${port} accept comment "the vault's link: N2 to N1, the only way out"\n` : "    # no N1 address is set: nothing leaves at all\n";
  return `# Purser Lockdown Mode (src/lockdown.ts): nothing new leaves this machine but the vault's link. Its own table, so it
# only tightens whatever else is loaded; removed only when Lockdown Mode is turned off with the PIN and key.
table inet ${LOCKDOWN_TABLE} {
  chain output {
    type filter hook output priority -10; policy accept;
    oifname "lo" accept
    udp sport 68 udp dport 67 accept comment "DHCP for the Wi-Fi in use"
    meta l4proto ipv6-icmp icmpv6 type { nd-router-solicit, nd-neighbor-solicit, nd-neighbor-advert } accept comment "neighbour discovery"
${vault}    counter drop comment "Lockdown Mode: nothing else leaves"
  }
}
`;
}

/** What the root unit runs for ON, in order. Each command only takes away. */
export function lockdownCommands(st: LockdownState): string[][] {
  if (!st.on) return [];
  const radios = RFKILL_TYPES.filter((t) => !(t === "wlan" && st.wifi !== null));
  return [
    ["usbguard", "set-parameter", "InsertedDevicePolicy", "reject"],
    ...radios.map((t) => ["rfkill", "block", t]),
    ["nft", "-f", LOCKDOWN_RULES],
  ];
}

/** What the root unit runs for OFF: the image's USB policy back and the table gone. Radios are not turned on: each comes
 *  back only through the gate (radio.on), as always. */
export function unlockCommands(): string[][] {
  return [["usbguard", "set-parameter", "InsertedDevicePolicy", "apply-policy"], ["nft", "delete", "table", "inet", LOCKDOWN_TABLE]];
}

/** The Security Center's tile and the indicator's part of the state file. */
export function lockdownTile(st: LockdownState): { name: string; value: string; detail: string; level: "ok" | "warn" | "off" } {
  if (!st.on) return { name: "Lockdown", value: "Off", detail: "one switch: no new USB, radios off, only the vault's link", level: "off" };
  return { name: "Lockdown", value: "On", detail: `${st.since ? `since ${new Date(st.since).toISOString().slice(0, 16).replace("T", " ")} · ` : ""}${st.wifi ? `Wi-Fi ${st.wifi} kept` : "every radio off"} · off with PIN and key`, level: "warn" };
}
export const lockdownIndicator = (st: LockdownState) => ({ on: st.on, since: st.since === null ? null : new Date(st.since).toISOString() });
