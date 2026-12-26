// purser-auto-restart (src/autoRestart.ts): a staged security update starts by itself at a quiet hour, once the owner
// turned that on.
//   status          what it would do now, and why
//   on <hour>       root (run0): from this hour (0 to 23), for three hours, when nobody is at the laptop
//   off             root (run0)
//   run             purser-auto-restart.service only: one look, every ten minutes
import { spawnSync } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import { autoReboot, parseSessions, type RebootState } from "../../hardening/src/graphene.js";
import { LOCKED_HOURS } from "../../hardening/src/autoUpdate.js";
import { gateScreenUp, microphoneInUse, parseRestartConf, RESTART_CONF, restartNow } from "../src/autoRestart.js";
import { readState, STATE_FILE } from "../src/bootHealth.js";
import { readJson, writeAtomic } from "../src/io.js";
import { cameraUsers } from "../src/meet.js";
import { readPowerSupplies, SNAPSHOT } from "../src/updates.js";

const LOCK = "/run/purser/auto-restart-lock.json";
const text = (f: string): string | null => { try { return readFileSync(f, "utf8"); } catch { return null; } };
const run = (c: string[]) => { const r = spawnSync(c[0]!, c.slice(1), { encoding: "utf8", timeout: 60_000, maxBuffer: 4 << 20 }); return { status: r.status, stdout: r.stdout ?? "" }; };
const say = (s: string) => process.stdout.write(`${s}\n`);
const root = (what: string) => { if (process.getuid?.() !== 0) { process.stderr.write(`purser-auto-restart: this needs your password: run0 purser-auto-restart ${what}\n`); process.exit(1); } };

const [cmd = "status", arg] = process.argv.slice(2);
if (cmd === "on") {
  root("on <hour>");
  const conf = parseRestartConf(JSON.stringify({ on: true, hour: /^\d{1,2}$/.test(arg ?? "") ? Number(arg) : -1 }));
  if (!conf) { process.stderr.write("purser-auto-restart: give the hour it may begin, 0 to 23: on 3\n"); process.exit(1); }
  writeAtomic(RESTART_CONF, `${JSON.stringify(conf)}\n`, 0o644);
  say(`A security update that is ready restarts this laptop between ${conf.hour}:00 and ${(conf.hour + 3) % 24}:00, on mains power, when it was locked for half an hour. After it the disk's PIN is asked. Stop: run0 purser-auto-restart off`);
} else if (cmd === "off") {
  root("off");
  rmSync(RESTART_CONF, { force: true });
  say("Off: an update starts when you restart.");
} else if (cmd === "status" || cmd === "run") {
  const now = Date.now(), lock = readJson(LOCK, { locked_since: null }) as RebootState;
  const sessions = parseSessions(run(["loginctl", "list-sessions", "-o", "json"]).stdout, (id) => run(["loginctl", "show-session", id, "-p", "Class", "-p", "Active", "-p", "LockedHint"]).stdout);
  const staging = !/^(inactive|failed)$/m.test(run(["systemctl", "is-active", "purser-update-stage.service"]).stdout);
  const idle = autoReboot({ hours: LOCKED_HOURS, now, sessions, state: lock, installing: staging, uptimeSeconds: Number((text("/proc/uptime") ?? "0").split(" ")[0]) });
  if (cmd === "run") writeAtomic(LOCK, JSON.stringify(idle.state), 0o644);
  const health = text(STATE_FILE);
  const b = run(["bootc", "status", "--json"]), mic = microphoneInUse();
  const v = restartNow({
    conf: parseRestartConf(text(RESTART_CONF)), now: new Date(now), bootc: b.status === 0 ? b.stdout : text(SNAPSHOT), readText: text, rolledBack: health === null ? [] : readState(health)?.rolled_back ?? null, staging,
    onMains: (readPowerSupplies() ?? []).some((p) => p.type === "Mains" && p.online === true), lockedLongEnough: idle.reboot,
    inUse: mic === null ? null : [...cameraUsers().map((u) => u.name), ...mic], gateScreen: gateScreenUp(),
  });
  if (cmd === "status") { say(v.restart ? `It would restart now: ${v.why}.` : `Not now: ${v.why}.`); process.exit(0); }
  if (v.restart) { say(`PURSER_AUTO_RESTART_EVENT=${JSON.stringify({ event: "restart", why: v.why })}`); process.exit(run(["systemctl", "reboot"]).status === 0 ? 0 : 1); }
} else { process.stderr.write("usage: purser-auto-restart status | on <hour> | off\n"); process.exit(2); }
