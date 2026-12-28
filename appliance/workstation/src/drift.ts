// Drift, every minute (P20-008): is this laptop still set up the way its image made it? AIDE looks at all of /etc once a
// day (integrity.ts); this looks at the few files that carry the protections, and at whether the protections run, at
// each of the guard's passes. ostree keeps the image's own /etc in /usr/etc, so the right content needs no database that
// an intruder could rewrite along with the file. Paths and unit names only, never contents.
//   files   a watched file whose content, mode or owner is not the image's, or that is gone; and an override of a
//           Purser or protection unit in /etc/systemd or /run/systemd (a mask, a drop-in, a copy) the image does not have
//   off     a protection that should run and does not. The agents pause then (bin/purser-guard.ts): what they do with
//           money rests on these. Never a lock-out: the owner is told, and resumes with PIN and key.
// Pure: purser-integrity and purser-guard hand in the readers. "null" is unknown (not an ostree machine), never clean.
import { join } from "node:path";
import type { Finding } from "../../shell/src/guard.js";
import { type ControlState, pause } from "./agentControl.js";
import { z } from "zod";
import { REQUIRED_UNITS } from "./bootHealth.js";
import { guardFresh } from "./guardAge.js";
import { readJson, writeAtomic } from "./io.js";

/** The files Purser ships in /etc that carry a protection and that nothing on the machine, Purser's own steps included,
 *  has a reason to change. What the owner's steps write (enrolled devices and keys, networks, the program list) is not here. */
export const WATCHED = [
  "/etc/audit/rules.d/50-purser-workstation.rules", "/etc/audit/rules.d/99-purser-finalize.rules",
  "/etc/chromium/policies/managed/purser.json", "/etc/chromium/policies/managed/purser-brand.json",
  "/etc/containers/policy.json", "/etc/containers/registries.d/purser.yaml",
  "/etc/crypto-policies/config", "/etc/crypto-policies/policies/modules/PURSER-PQ.pmod",
  "/etc/dconf/db/local.d/locks/purser", "/etc/dconf/profile/user",
  "/etc/fapolicyd/fapolicyd.conf", "/etc/fapolicyd/rules.d/10-purser-system.rules", "/etc/fapolicyd/rules.d/20-purser-owner.rules", "/etc/fapolicyd/rules.d/30-purser-drops.rules", "/etc/fapolicyd/rules.d/90-purser-rest.rules",
  "/etc/firewalld/zones/purser.xml", "/etc/pam.d/gdm-password", "/etc/selinux/config",
  "/etc/ssh/ssh_config.d/05-purser-pq.conf", "/etc/ssh/sshd_config.d/05-purser-pq.conf", "/etc/sudoers.d/50-purser",
  "/etc/usbguard/usbguard-daemon.conf", "/etc/usbguard/rules.d/10-purser-base.conf",
] as const;

export interface FileFacts { sha256: string; mode: number; uid: number }
export interface DriftReader {
  /** The file's facts, "gone" when it is not there, null when it could not be read. */
  file: (path: string) => FileFacts | "gone" | null;
  /** The names in a folder; [] when it is not there. */
  names: (dir: string) => string[];
}

/** An override of a unit that is Purser's or a protection ("purser-guard.service", "auditd.service.d"), or of every
 *  such unit at once ("purser-.service.d", "service.d"). */
const OURS = /^(?:(?:purser-[a-z0-9@-]{0,60}|auditd|usbguard|firewalld|fapolicyd|gdm)\.(?:service|socket|timer)(?:\.d)?|(?:service|socket|timer)\.d)$/;
/** Where systemd reads a unit or an override before the image's own /usr/lib/systemd/system (systemd.unit(5)). */
const OVERRIDES = ["/etc/systemd/system.control", "/run/systemd/system.control", "/run/systemd/transient", "/etc/systemd/system", "/run/systemd/system", "/usr/local/lib/systemd/system"] as const;

export function filesDrift(r: DriftReader): string[] | null {
  const out: string[] = [];
  let known = 0;
  for (const p of WATCHED) {
    const want = r.file(`/usr${p}`);
    if (want === "gone" || want === null) continue; // this image does not ship it
    known++;
    const have = r.file(p);
    if (have === null) return null; // not allowed to look: unknown, never clean
    if (have === "gone" || have.sha256 !== want.sha256 || have.mode !== want.mode || have.uid !== want.uid) out.push(p);
  }
  if (!known) return null;
  for (const dir of OVERRIDES) {
    const image = new Set(dir.startsWith("/etc") ? r.names(`/usr${dir}`) : []);
    for (const n of r.names(dir)) if (OURS.test(n) && !image.has(n)) out.push(`${dir}/${n}`);
  }
  return out.sort();
}

/** The program list's daemon (P06-024): told when it failed, not when the owner switched it off (purser-programs off),
 *  and never a reason to pause: no payment rests on it. */
const TELL_ONLY = "fapolicyd.service";
/** The units purser-guard asks systemctl for. */
export const SHOWN_UNITS = [...REQUIRED_UNITS, TELL_ONLY] as const;

/** The protections that do not run: `systemctl show -p Id,ActiveState` over SHOWN_UNITS, and the kernel's own word on
 *  SELinux. A unit on its way up or down is not "off"; an answer that is missing is unknown (null). */
export function protectionsOff(show: string, enforce: string | null): string[] | null {
  const state = new Map<string, string>();
  for (const block of show.split(/\n\s*\n/)) {
    const id = /^Id=(.+)$/m.exec(block)?.[1]?.trim(), a = /^ActiveState=(.+)$/m.exec(block)?.[1]?.trim();
    if (id && a) state.set(id, a);
  }
  if (!REQUIRED_UNITS.every((u) => state.has(u))) return null;
  const off: string[] = REQUIRED_UNITS.filter((u) => ["inactive", "failed"].includes(state.get(u)!));
  if (enforce === null || enforce.trim() !== "1") off.push("SELinux");
  if (state.get(TELL_ONLY) === "failed") off.push(TELL_ONLY);
  return off;
}

/** Every agent paused when this pass found a protection off; null when none was, or when they are all paused already
 *  (the owner's own pause and its reason stay). */
export function pauseForProtection(found: readonly Pick<Finding, "kind" | "summary">[], s: ControlState, now: Date): ControlState | null {
  const f = found.find((x) => x.kind === "protection-off");
  return !f || s.global ? null : pause(s, "all", "system", `a protection of this laptop stopped (${f.summary})`, now);
}

/** The pause for the protections the guard told of (`told`, State.last.off_told), asked at every pass until the gate took
 *  it: a gate that was down, or stopped itself, must not leave the agents running. What it took is kept in one file, so
 *  the owner's resume stands while the protection is still off. True: paused now; false: still owed; null: nothing owed. */
export async function pauseStep(o: { dir: string; told: readonly string[]; control: () => ControlState; ask: (s: ControlState) => Promise<boolean>; now: Date }): Promise<boolean | null> {
  const file = join(o.dir, "paused-for.json"), told = o.told.filter((x) => x !== TELL_ONLY);
  const taken = z.array(z.string()).catch([]).parse(readJson<unknown>(file, []));
  const keep = (now: string[]) => { if (now.join() !== taken.join()) writeAtomic(file, JSON.stringify(now), 0o640); };
  const owed = told.filter((x) => !taken.includes(x));
  if (!owed.length) { keep(taken.filter((x) => told.includes(x))); return null; }
  const next = pauseForProtection([{ kind: "protection-off", summary: `not running: ${owed.join(", ")}` }], o.control(), o.now);
  const ok = next ? await o.ask(next) : true;
  if (ok) keep(told);
  return next ? ok : null;
}

const GuardDrift = z.object({ at: z.string().max(40), last: z.object({ drift: z.array(z.string().max(200)).max(200).nullable(), drift_known: z.boolean().optional() }) });
/** The drift of the guard's last pass, for the Status app: null when no pass compared it in the last minutes. */
export function driftOf(guardState: unknown, nowMs: number): string[] | null {
  const g = GuardDrift.safeParse(guardState);
  return g.success && g.data.last.drift_known !== false && guardFresh(g.data.at, nowMs) ? g.data.last.drift : null;
}
