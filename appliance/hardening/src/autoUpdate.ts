// P07-015: security updates by themselves, asked of the owner once (Settings, Updates: on needs the operator's PIN and
// key; off is one click). purser-update-auto.timer runs one pass every 10 minutes (purser-hardening auto-update):
//
//   install   a release that every check of the Updates centre verified, on the stable channel, whose signed security
//             version is above the running image's: only a security update, never a feature release. On mains power.
//             purser-update-install@ downloads it, purser-update verifies everything again and writes the INACTIVE slot;
//             nothing the owner is doing changes.
//   restart   into it only when nobody is using the machine (every session locked for half an hour), on mains power and
//             inside the owner's hours. Otherwise it takes effect the next time the machine is started.
//   gate      the new version boots on trial: purser-boot-check and purser-health-check must pass before it is kept;
//             after three failed tries systemd-boot returns to the previous version (nothing here decides that).
//   hold      a version that fell back, or that could not be installed three times, is never tried again by itself.
//
// The disk's PIN is asked after a restart, as at any start: until somebody types it, this machine's notary is down. That
// is why the hours are the owner's.
import { z } from "zod";

export const APATHS = { state: "/var/lib/purser/update/auto.json", lock: "/run/purser-hardening/auto-update-lock.json", found: "/var/lib/purser/fetch/updates.json", uki: "/efi/EFI/Linux", diskKey: "/var/lib/purser/next-disk-key.pem", conf: "/etc/purser/update.conf" } as const;
/** Every session locked this long: nobody is at the machine. */
export const LOCKED_HOURS = 0.5;
export const WINDOW_HOURS = 3;
export const MAX_INSTALLS = 3;
/** The Updates centre's answer is used only while it is fresh. */
export const FOUND_MAX_AGE_MS = 48 * 3600_000;

const V = z.string().regex(/^[0-9]+(\.[0-9]+){1,4}$/);
export const AutoState = z.object({ version: V.nullable(), installs: z.number().int().min(0).max(100), failed: z.array(V).max(50), last: z.object({ at: z.string().max(40), what: z.enum(["install", "restart", "hold", "wait"]), why: z.string().max(300) }).strict().nullable() }).strict();
export type AutoState = z.infer<typeof AutoState>;
export const EMPTY: AutoState = { version: null, installs: 0, failed: [], last: null };
/** What purser-fetchd wrote: only these fields, strictly typed; anything else means there is nothing to install. */
export const Found = z.object({ verified: z.boolean(), checked_at: z.string().max(40), release: z.object({ version: V, prerelease: z.boolean(), security_version: z.number().int().min(1).max(64).nullable() }) });
export type Found = z.infer<typeof Found>;

export interface Slot { version: string; triesLeft: number | null }
/** The UKIs on the ESP: purser-appliance_<v>.efi is kept; +<left>-<failed> is on trial. */
export const slotsOf = (names: readonly string[]): Slot[] => names.map((n) => /^purser-appliance_([0-9.]+?)(?:\+(\d+)(?:-\d+)?)?\.efi$/.exec(n)).filter((m): m is RegExpExecArray => !!m).map((m) => ({ version: m[1]!, triesLeft: m[2] === undefined ? null : Number(m[2]) }));
const newer = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true }) > 0;
/** `systemctl is-active` said a unit runs. A oneshot is "activating" all the while (exit status 3), so the words are read. */
export const installRuns = (isActive: string) => /^(active|activating|reloading)$/m.test(isActive);
export const inWindow = (hour: number, start: number) => (hour - start + 24) % 24 < WINDOW_HOURS;

export interface AutoInput {
  on: boolean; restartHour: number; now: Date;
  running: { version: string; securityVersion: number };
  found: Found | null; slots: readonly Slot[]; state: AutoState;
  installing: boolean; onMains: boolean; lockedLongEnough: boolean;
  /** The new version's disk key has no slot on the disk yet (purser-update's note; purser-disk-key add takes it away). */
  diskKeyMissing: boolean;
}
export type AutoVerdict = { do: "install"; version: string; why: string; state: AutoState } | { do: "restart"; why: string; state: AutoState } | { do: "nothing"; what: "off" | "wait" | "hold" | "none"; why: string; state: AutoState };

export function autoUpdate(i: AutoInput): AutoVerdict {
  // Nothing to do, and nothing it installed is still to start: what it last said ("restarting", "waiting") is over.
  const over = (s: AutoState): AutoState => (s.last && !(s.version && newer(s.version, i.running.version)) ? { ...s, last: null } : s);
  const nothing = (what: "off" | "wait" | "hold" | "none", why: string, state = i.state): AutoVerdict => ({ do: "nothing", what, why, state: what === "none" ? over(state) : state });
  if (!i.on) return nothing("off", "automatic security updates are off");
  if (i.installing) return nothing("none", "an update is being installed");
  let state = i.state;

  // The version this installed: running it is success; three failed tries is a fall back, remembered for good.
  if (state.version && state.version !== i.running.version) {
    const mine = i.slots.find((s) => s.version === state.version);
    if (mine?.triesLeft === 0 && !state.failed.includes(state.version)) state = { ...state, failed: [...state.failed, state.version].slice(-50) };
    if (mine && mine.triesLeft !== 0 && newer(mine.version, i.running.version)) {
      if (i.diskKeyMissing) return nothing("wait", `${mine.version} is ready and has a new disk key: the operator runs purser-disk-key add first, or its start asks for the recovery key`, state);
      if (!i.onMains) return nothing("wait", `${mine.version} is ready: it starts the next time this computer is turned on`, state);
      if (!inWindow(i.now.getHours(), i.restartHour)) return nothing("wait", `${mine.version} is ready: it waits for your hours, or for the next start`, state);
      if (!i.lockedLongEnough) return nothing("wait", `${mine.version} is ready: somebody is using this computer`, state);
      return { do: "restart", why: `${mine.version} is ready, nobody is here and it is within your hours`, state };
    }
  }

  const f = i.found;
  if (!f || !f.verified) return nothing("none", "no release that every check verified", state);
  const age = i.now.getTime() - Date.parse(f.checked_at);
  if (!(age >= -3600_000 && age <= FOUND_MAX_AGE_MS)) return nothing("none", "the last release check is too old", state);
  const r = f.release;
  if (r.prerelease) return nothing("none", "a candidate release is never installed by itself", state);
  if (!newer(r.version, i.running.version)) return nothing("none", "this is the newest version", state);
  if (r.security_version === null || r.security_version <= i.running.securityVersion) return nothing("none", `${r.version} is not a security update: the operator installs it`, state);
  if (state.failed.includes(r.version)) return nothing("hold", `${r.version} did not pass its health check here, and the previous version came back: it is not tried again by itself`, state);
  if (i.slots.some((s) => s.version === r.version)) return nothing("wait", `${r.version} is installed: it starts the next time this computer is turned on`, state);
  const installs = state.version === r.version ? state.installs : 0;
  if (installs >= MAX_INSTALLS) return nothing("hold", `${r.version} could not be installed ${MAX_INSTALLS} times: the operator must look`, state);
  if (!i.onMains) return nothing("wait", `security update ${r.version}: it waits for mains power`, state);
  return { do: "install", version: r.version, why: `security update ${r.version} (security version ${i.running.securityVersion} to ${r.security_version})`, state: { ...state, version: r.version, installs: installs + 1 } };
}
