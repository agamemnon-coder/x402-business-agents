// purser-key-away (purser-key-away.service, started by udev when a security key leaves): every agent pauses, through the
// gate's own switch, which only tightens; the screen is locked by the older rule beside it (90-purser-lock-on-key-
// removal). Lifting the pause needs the PIN and the key as always, so putting the key back starts nothing. While one
// of the owner's own set-up steps is on the key screen (it may ask to swap keys) nothing is paused; when that step ends
// with no key in, purser-key-tidy starts this again.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { AGENT_CONTROL_FILE, loadControl } from "../src/agentControl.js";
import { awayState } from "../src/key/away.js";
import { KEY_PATHS, settingUp } from "../src/key/host.js";
import { askSocket } from "../src/io.js";
import { parseOperatorKey } from "../src/purserKey.js";

mkdirSync(KEY_PATHS.run, { recursive: true, mode: 0o750 });
mkdirSync("/run/purser-key-open", { recursive: true, mode: 0o755 });
// The desk forgets the passwords' key at this mark (../src/key/desk.ts).
writeFileSync("/run/purser-key-open/away", `${new Date().toISOString()}\n`, { mode: 0o644 });
if (settingUp()) { writeFileSync(`${KEY_PATHS.run}/pulled`, "", { mode: 0o600 }); console.log("purser-key-away: a set-up step is open; looked at again when it ends"); process.exit(0); }
// Starting agents again takes the operator's PIN and key. Where none is set up, a pause could never be lifted: the page
// "Your key" says that agents go on then.
const etc = "/etc/purser/workstation", operator = (() => { try { return existsSync(`${etc}/operator-pin`) && parseOperatorKey(readFileSync(`${etc}/operator-key.json`, "utf8")).enrolled; } catch { return false; } })();
if (!operator) { console.log("purser-key-away: no operator key is set up, so nobody could start the agents again: not paused"); process.exit(0); }
const next = awayState(loadControl(AGENT_CONTROL_FILE), new Date());
if (!next) { console.log("purser-key-away: all agents were paused already"); process.exit(0); }
const r = await askSocket("/run/purser-gate/gate.sock", { op: "agents.control", state: next }, 10_000).catch(() => null) as { ok?: boolean } | null;
console.log(r?.ok ? "purser-key-away: all agents paused" : "purser-key-away: the gate did not pause the agents");
process.exit(r?.ok ? 0 : 1);
