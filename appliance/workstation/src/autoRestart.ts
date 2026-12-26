// P07-015 on the workstation: a staged security update starts by itself at a quiet hour. Staging is automatic already
// (purser-update-stage.timer) and changes nothing the owner is doing; but a fix waits for a restart, and a laptop that
// only sleeps never gives it one. Off until the owner turns it on, as root: `run0 purser-auto-restart on <hour>`.
//
// The decision is the appliance's own (../../hardening/src/autoUpdate.ts): only on mains power, only within the owner's
// hours, only when every session has been locked for half an hour, never into a version that fell back here. This adds
// what the workstation knows and the appliance does not:
//   - only a SECURITY update: the staged image's security version is above the running one's. A feature release waits for
//     the owner's own restart, however long;
//   - never while the camera or the microphone is in use, or while the gate's own screen is up (a payment, a rollback or
//     a key is being confirmed). What cannot be read counts as in use.
// The disk's PIN is asked after the restart, as at any start: until somebody types it, nothing on this laptop runs.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { autoUpdate, EMPTY } from "../../hardening/src/autoUpdate.js";
import { deploymentRoot, parseBootc, securityVersion } from "./updates.js";

export const RESTART_CONF = "/etc/purser/auto-restart.json";
/** The gate's own screen (the secure prompt, purser-vault-prompt.service). */
export const GATE_TTY = "tty5";
export const RestartConf = z.strictObject({ on: z.literal(true), hour: z.number().int().min(0).max(23) });
export type RestartConf = z.infer<typeof RestartConf>;
export function parseRestartConf(text: string | null): RestartConf | null {
  try { const p = RestartConf.safeParse(JSON.parse(text ?? "")); return p.success ? p.data : null; } catch { return null; }
}

export interface RestartInput {
  conf: RestartConf | null; now: Date;
  /** `bootc status --json`, and a file on this machine (a deployment's os-release). */
  bootc: string | null; readText: (path: string) => string | null;
  /** The images the boot health check rolled back on this laptop; null when its record cannot be read. */
  rolledBack: readonly { digest: string }[] | null;
  staging: boolean; onMains: boolean; lockedLongEnough: boolean;
  /** Who uses the camera or the microphone, and whether the gate's screen is up; null when it could not be read. */
  inUse: string[] | null; gateScreen: boolean | null;
}
export interface RestartVerdict { restart: boolean; why: string }

export function restartNow(i: RestartInput): RestartVerdict {
  const no = (why: string): RestartVerdict => ({ restart: false, why });
  if (!i.conf) return no("restarting by itself is off: the owner turns it on (run0 purser-auto-restart on <hour>)");
  const h = parseBootc(i.bootc);
  if (!h.ok) return no(h.reason);
  const { booted, staged, rollbackQueued } = h.host.status;
  if (rollbackQueued) return no("this laptop goes back to the previous version at the next restart: that restart is the owner's");
  if (!staged?.image) return no("no update is staged");
  if (!booted.image) return no("bootc names no running image");
  const svn = (e: typeof booted) => { const root = deploymentRoot(e); return root ? securityVersion(i.readText(`${root}/usr/lib/os-release`)) : null; };
  const now = svn(booted) ?? securityVersion(i.readText("/usr/lib/os-release")), next = svn(staged), version = staged.image.version ?? "";
  if (now === null || next === null) return no("the staged or the running image names no security version");
  if (next <= now) return no(`${version || "the staged update"} is not a security update: it starts at the owner's own restart`);
  if (i.rolledBack === null) return no("whether this update fell back here before could not be read");
  if (i.rolledBack.some((r) => r.digest === staged.image!.imageDigest)) return no(`${version} fell back on this laptop: it is not tried again by itself`);
  if (i.gateScreen !== false) return no("something waits for a person on the secure screen");
  if (i.inUse === null || i.inUse.length) return no(i.inUse === null ? "whether a call is on could not be read" : `a call is on (${i.inUse.slice(0, 3).join(", ")})`);
  // From here the appliance's own rules, on the staged version as "installed, waiting for its first start".
  const v = autoUpdate({
    on: true, restartHour: i.conf.hour, now: i.now, running: { version: booted.image.version ?? "", securityVersion: now }, found: null,
    slots: [{ version, triesLeft: null }], state: { ...EMPTY, version }, installing: i.staging, onMains: i.onMains, lockedLongEnough: i.lockedLongEnough, diskKeyMissing: false,
  });
  return v.do === "restart" ? { restart: true, why: `security update ${version} (security version ${now} to ${next}): ${v.why}` } : no(v.why);
}

/** Programs that record sound now: a capture stream of any sound card that runs. Null: the sound cards cannot be read. */
export function microphoneInUse(root = "/"): string[] | null {
  const base = join(root, "proc/asound");
  if (!existsSync(base)) return null;
  try {
    return readdirSync(base).filter((c) => /^card\d+$/.test(c)).flatMap((c) => readdirSync(join(base, c)).filter((p) => /^pcm\d+c$/.test(p)).flatMap((p) =>
      readdirSync(join(base, c, p)).filter((s) => /^sub\d+$/.test(s)).filter((s) => /^state: (RUNNING|DRAINING|PAUSED)$/m.test(readFileSync(join(base, c, p, s, "status"), "utf8"))).map(() => "the microphone")));
  } catch { return null; }
}
/** Whether the gate's screen is in front; null when the kernel does not say which one is. */
export function gateScreenUp(root = "/"): boolean | null {
  try { const t = readFileSync(join(root, "sys/class/tty/tty0/active"), "utf8").trim(); return /^tty\d+$/.test(t) ? t === GATE_TTY : null; } catch { return null; }
}
