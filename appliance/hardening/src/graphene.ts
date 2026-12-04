// GrapheneOS-style controls (https://grapheneos.org/features): the automatic reboot after a time locked, the duress
// PIN, and a per-app network permission. secureblue's hardened_malloc preload is in the image itself
// (appliance/hardening/mkosi.build.hardening.chroot); this module is the logic the device runs and the tests check.
import { createHash, randomBytes } from "node:crypto";

// ------------------------------------------------------------------------------------------------------------------
// Auto reboot (GrapheneOS: "Auto reboot", default 18 hours since the device was last unlocked). On Purser OS "locked"
// means nobody is signed in to an unlocked session: the kiosk ends its session on idle, key removal and sleep, so the
// greeter is the locked state. A reboot puts the machine back to "before first unlock": the disk key, N2's unsealed
// key and every session secret leave RAM, and cold-boot or DMA attacks on a powered, locked laptop find nothing.

export interface Session { id: string; cls: string; active: boolean; locked: boolean }
export interface RebootState { locked_since: number | null; seen_unlocked?: boolean }
export type RebootVerdict = { reboot: false; state: RebootState; why: string } | { reboot: true; state: RebootState; why: string };

/** loginctl list-sessions -o json, then show-session for each (Class, Active, LockedHint). */
export function parseSessions(list: string, show: (id: string) => string): Session[] {
  let rows: unknown;
  try { rows = JSON.parse(list); } catch { return []; }
  if (!Array.isArray(rows)) return [];
  return rows.flatMap((r) => {
    const id = typeof (r as { session?: unknown }).session === "string" ? (r as { session: string }).session : "";
    if (!/^[A-Za-z0-9]{1,32}$/.test(id)) return [];
    const p = new Map(show(id).split("\n").map((l) => l.split("=", 2) as [string, string]));
    return [{ id, cls: p.get("Class") ?? "", active: p.get("Active") === "yes", locked: p.get("LockedHint") === "yes" }];
  });
}

/**
 * One pass of the timer (every 5 minutes). Locked = no active, unlocked user session. The clock starts when the
 * machine is first seen locked (state in /run: a reboot clears it, as it should) and resets on every unlock. Never
 * while an update is installing.
 */
export function autoReboot(o: { hours: number; now: number; sessions: readonly Session[]; state: RebootState; installing: boolean; uptimeSeconds: number }): RebootVerdict {
  const unlocked = o.sessions.some((s) => s.cls === "user" && s.active && !s.locked);
  if (o.hours === 0) return { reboot: false, state: { locked_since: null, seen_unlocked: unlocked || o.state.seen_unlocked }, why: "auto reboot is off" };
  if (unlocked) return { reboot: false, state: { locked_since: null, seen_unlocked: true }, why: "a session is unlocked" };
  // A machine never unlocked since it started has been locked since it started (a reboot while away keeps counting
  // from the boot); after an unlock, the clock starts when it is first seen locked again.
  const since = o.state.locked_since ?? (o.state.seen_unlocked ? o.now : o.now - Math.max(0, o.uptimeSeconds) * 1000);
  const due = since + o.hours * 3600_000;
  if (o.now < due) return { reboot: false, state: { ...o.state, locked_since: since }, why: `locked for ${Math.floor((o.now - since) / 60_000)} min of ${o.hours * 60}` };
  if (o.installing) return { reboot: false, state: { ...o.state, locked_since: since }, why: "an update is installing: the reboot waits" };
  return { reboot: true, state: { ...o.state, locked_since: since }, why: `locked for ${o.hours} h: rebooting to clear keys from memory` };
}

// ------------------------------------------------------------------------------------------------------------------
// The duress PIN (GrapheneOS: "Duress PIN/password", https://grapheneos.org/features#duress). Typed at the disk prompt
// or the login, it destroys the sealed keys and then fails like a wrong PIN. The device side is
// /usr/libexec/purser/purser-duress-check (bash); this is the same hash, for settingsd (which writes it) and the
// tests. salt(16) || SHA-256(salt || PIN), and the scope byte: 0 the vault's sealed keys (TPM2_Clear: every key the
// TPM sealed, the disk's TPM slot with them), 1 the whole disk (the LUKS2 key slots erased as well).
// One SHA-256 on purpose: the record only decides whether to wipe; guessing it offline yields the duress PIN, which
// opens nothing (docs/security/purser-os-hardening.md says so).

export const DURESS_NV_INDEX = 0x01800d05;
export const DURESS_NV_BYTES = 49;

export function duressRecord(pin: string, scope: "vault" | "disk", salt: Buffer = randomBytes(16)): Buffer {
  if (salt.length !== 16) throw new Error("salt is 16 bytes");
  const h = createHash("sha256").update(salt).update(pin, "utf8").digest();
  return Buffer.concat([salt, h, Buffer.from([scope === "disk" ? 1 : 0])]);
}
/** The file form (/etc/purser/duress/duress.hash, root 0600): "salt-hex hash-hex scope". */
export const duressFile = (rec: Buffer) => `${rec.subarray(0, 16).toString("hex")} ${rec.subarray(16, 48).toString("hex")} ${rec[48] === 1 ? "disk" : "vault"}\n`;

export type DuressPinCheck = { ok: true } | { ok: false; reason: string };
/** A duress PIN is 8 to 32 digits (the disk and settings PINs' shape, so nothing about it stands out) and differs from the operator's. */
export function checkDuressPin(pin: string, isOperatorPin: (p: string) => boolean): DuressPinCheck {
  if (!/^[0-9]{8,32}$/.test(pin)) return { ok: false, reason: "a duress PIN is 8 to 32 digits" };
  if (isOperatorPin(pin)) return { ok: false, reason: "the duress PIN must differ from the operator's settings PIN" };
  return { ok: true };
}

// ------------------------------------------------------------------------------------------------------------------
// Per-app network (GrapheneOS: the "Network" permission; Flatpak: --unshare=network). Two layers: the app's Flatpak
// override takes its network namespace away at start (the main control), and the kernel drops any socket of the
// app's cgroup (nftables `socket cgroupv2`, in case a misconfiguration or an escape gives it one). systemd names each
// Flatpak app's scope app-flatpak-<id>-<n>.scope; the sync puts every such scope of a denied app in the set for its
// depth in the cgroup tree.

export const APPNET_TABLE = "purser_appnet";
export const APPNET_LEVELS = [3, 4, 5, 6, 7] as const;

/** The nftables table the sync fills (loaded at boot by purser-hardening-apply.service). */
export function appnetRuleset(): string {
  return [
    `table inet ${APPNET_TABLE}`,
    `delete table inet ${APPNET_TABLE}`,
    `table inet ${APPNET_TABLE} {`,
    ...APPNET_LEVELS.map((l) => `  set deny_l${l} { type cgroupsv2; }`),
    "  chain out {",
    "    type filter hook output priority -5; policy accept;",
    ...APPNET_LEVELS.map((l) => `    socket cgroupv2 level ${l} @deny_l${l} counter reject`),
    "  }",
    "}", ""].join("\n");
}

/** Scopes of denied apps, by depth: from a walk of /sys/fs/cgroup (paths relative to it). */
export function appnetPlan(scopes: readonly string[], denied: ReadonlySet<string>): Map<number, string[]> {
  const out = new Map<number, string[]>();
  for (const s of scopes) {
    const m = /(?:^|\/)app-flatpak-([A-Za-z][A-Za-z0-9_.-]*)-\d+\.scope$/.exec(s);
    if (!m || !denied.has(m[1]!)) continue;
    const level = s.split("/").length;
    if (!(APPNET_LEVELS as readonly number[]).includes(level)) continue;
    out.set(level, [...(out.get(level) ?? []), s]);
  }
  return out;
}

/** The nft commands for a plan: flush each set, then add the scopes (nft resolves a path to the cgroup's id). */
export function appnetCommands(plan: Map<number, string[]>): string[][] {
  const cmds: string[][] = APPNET_LEVELS.map((l) => ["nft", "flush", "set", "inet", APPNET_TABLE, `deny_l${l}`]);
  for (const [l, paths] of plan) cmds.push(["nft", "add", "element", "inet", APPNET_TABLE, `deny_l${l}`, `{ ${paths.map((p) => JSON.stringify(p)).join(", ")} }`]);
  return cmds;
}
