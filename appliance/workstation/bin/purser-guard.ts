// purser-guard (purser-guard.timer, every minute; and the hub's "Run a guard pass"): the Purser OS guard's detectors,
// unchanged (appliance/shell/src/guard.ts), on the workstation. It still only tightens; two of its commands are the
// workstation's own (TIGHTEN): locking means locking every session, and dropping N1's link means stopping the vault's
// relay. The findings land in /var/lib/purser/guard/state.json, which the indicator and the Security Center read.
import { spawnSync } from "node:child_process";
import { guardPass } from "../../shell/src/guard.js";
import { TIGHTEN } from "../src/guardMap.js";

const run = (cmd: string[]) => { const c = TIGHTEN(cmd); const r = spawnSync(c[0]!, c.slice(1), { encoding: "utf8", timeout: 30_000 }); return { status: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" }; };
guardPass({ root: "", run, now: Date.now, log: (x) => process.stdout.write(`PURSER_GUARD_EVENT=${JSON.stringify(x)}\n`) });
