// purser-guard (purser-guard.timer, every minute; and the hub's "Run a guard pass"): the Purser OS guard's detectors,
// unchanged (appliance/shell/src/guard.ts), on the workstation. It still only tightens; two of its commands are the
// workstation's own (TIGHTEN): locking means locking every session, and dropping N1's link means stopping the vault's
// relay. The findings land in /var/lib/purser/guard/state.json, which the indicator and the Security Center read.
// One step is this machine's alone (P20-008): when a protection stopped and stayed off, every agent pauses, through the
// gate's own switch, which only tightens. The owner resumes them with PIN and key once it runs again.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { collect, guardPass, loadState, radioPass } from "../../shell/src/guard.js";
import { AGENT_CONTROL_FILE, loadControl } from "../src/agentControl.js";
import { pauseStep, protectionsOff, SHOWN_UNITS } from "../src/drift.js";
import { appendEvents, EVENTS_DIR, freshEvents } from "../src/guardEvents.js";
import { TIGHTEN } from "../src/guardMap.js";
import { askSocket } from "../src/io.js";

const run = (cmd: string[]) => { const c = TIGHTEN(cmd); const r = spawnSync(c[0]!, c.slice(1), { encoding: "utf8", timeout: 30_000 }); return { status: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" }; };
const log = (x: Record<string, unknown>) => { process.stdout.write(`PURSER_GUARD_EVENT=${JSON.stringify(x)}\n`); };
const env = { root: "", run, now: Date.now, log };
// Every finding and action is also a line of the guard's own log (P06-030): it is kept when the state has moved on. A log
// that cannot be written is said in the journal and never stops the guard.
const keep = (at: string) => { try { appendEvents(EVENTS_DIR, freshEvents(loadState(""), at)); } catch (e) { log({ event: "guard.log_failed", why: String((e as Error).message).slice(0, 160) }); } };
// --radios: only the radios, at once (purser-radio-watch.service, when udev says one came on).
if (process.argv.includes("--radios")) { const f = radioPass(env)[0]; if (f) keep(f.at); }
else {
  const show = run(["systemctl", "show", "--no-pager", "-p", "Id,ActiveState", ...SHOWN_UNITS]);
  const enforce = (() => { try { return readFileSync("/sys/fs/selinux/enforce", "utf8"); } catch { return null; } })();
  const signals = { ...collect(env), off: protectionsOff(show.status === 0 ? show.stdout : "", enforce) };
  const st = guardPass(env, signals);
  keep(signals.at);
  const paused = await pauseStep({
    dir: EVENTS_DIR, told: st.last.off_told ?? [], control: () => loadControl(AGENT_CONTROL_FILE), now: new Date(),
    ask: async (state) => ((await askSocket("/run/purser-gate/gate.sock", { op: "agents.control", state }, 10_000).catch(() => null)) as { ok?: boolean } | null)?.ok === true,
  });
  if (paused !== null) log({ event: "guard.agents_paused", ok: paused });
}
