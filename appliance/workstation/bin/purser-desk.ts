// purser-desk (systemd --user, socket-activated on 127.0.0.1:8470): the Workstation apps' service, and the state file
// the top-bar indicator and the companion read ($XDG_RUNTIME_DIR/purser/state.json, rewritten every 15 seconds).
import { join } from "node:path";
import { createDesk, listenLocal } from "../src/desk.js";
import { writeAtomic } from "../src/io.js";
import { deskState, liveBackend } from "../src/live.js";

const backend = liveBackend();
listenLocal(createDesk({ uiDir: process.env.PURSER_DESK_UI ?? "/usr/share/purser/desk", backend }));
const runtime = process.env.XDG_RUNTIME_DIR;
const tick = () => { if (runtime) void deskState(null).then((s) => writeAtomic(join(runtime, "purser", "state.json"), JSON.stringify(s), 0o600)).catch(() => undefined); };
tick();
setInterval(tick, 15_000);
