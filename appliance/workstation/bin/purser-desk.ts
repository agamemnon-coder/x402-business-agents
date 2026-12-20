// purser-desk (systemd --user, socket-activated on 127.0.0.1:8470): the Workstation apps' service, and the state file
// the top-bar indicator and the companion read ($XDG_RUNTIME_DIR/purser/state.json, rewritten every 15 seconds).
import { join } from "node:path";
import { PORT, createDesk, listenLocal } from "../src/desk.js";
import { probeBackends } from "../src/health.js";
import { writeAtomic } from "../src/io.js";
import { deskState, liveBackend } from "../src/live.js";

// The port: 8470, as the socket unit says; PURSER_DESK_PORT only for a check that starts the desk beside another
// (test/purser-os-desk-readonly.test.ts). Still loopback only, and never a privileged port.
const portEnv = process.env.PURSER_DESK_PORT;
const port = portEnv === undefined ? PORT : Number(portEnv);
if (!Number.isInteger(port) || port < 1024 || port > 65535) { console.error(`purser-desk: PURSER_DESK_PORT must be a port from 1024 to 65535, not ${JSON.stringify(portEnv)}`); process.exit(2); }

const backend = liveBackend({ warm: true });
// The bundle is checked at start and named on / and in GET /healthz, with which back ends listen (../src/health.ts).
listenLocal(createDesk({ uiDir: process.env.PURSER_DESK_UI ?? "/usr/share/purser/desk", distDir: process.env.PURSER_DESK_DIST ?? "/usr/lib/purser/workstation", backends: () => probeBackends(), backend, port }), port);
const runtime = process.env.XDG_RUNTIME_DIR;
const tick = () => { if (runtime) void deskState(null).then((s) => writeAtomic(join(runtime, "purser", "state.json"), JSON.stringify(s), 0o600)).catch(() => undefined); };
tick();
setInterval(tick, 15_000);
