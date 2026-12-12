// purser-desk-test (systemd --user, started on demand from Settings, Labs): the test environment. The real apps and every
// beta, on a home of their own (HOME=~/.local/state/purser-test-home, set by the unit): its own vault, Office and
// settings, seeded with a few notes on first start. No credential is loaded, no address beyond the loopback is
// reachable, and no Unix socket either (the unit allows only AF_INET), so it cannot reach purser-gated, the vault or
// the owner's files through them. The sample data never ships in the image; this uses none. See src/labs.ts.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { TEST_HOME, TEST_PORT, testHomeOk } from "../src/labs.js";

const home = process.env.HOME ?? "";
if (!testHomeOk(home)) { console.error(`purser-desk-test: HOME must be the test home (…/${TEST_HOME}), not ${JSON.stringify(home)}`); process.exit(2); }
const kb = join(home, "Purser/Knowledge");
if (!existsSync(kb)) {
  mkdirSync(join(kb, "Test"), { recursive: true, mode: 0o700 });
  writeFileSync(join(kb, "Test/Welcome.md"), "---\ntitle: The test environment\nspace: Test\n---\n# The test environment\n\nEvery beta is on here. This home is separate from yours: its own vault, Office and settings. Nothing here reaches your keys, your vault or the network. See [[Test/Try this]].\n", { mode: 0o600 });
  writeFileSync(join(kb, "Test/Try this.md"), "---\ntitle: Try this\nspace: Test\n---\n# Try this\n\n- Brain, Flow: walk an invoice through, then change one cent.\n- Brain, Space: the notes as vectors.\n- Office: a sheet with formulas, a deck to present.\n\nBack to [[Test/Welcome]].\n", { mode: 0o600 });
}
// Imported only now, so the apps read this home and nothing else.
const { createDesk, listenLocal } = await import("../src/desk.js");
const { liveBackend } = await import("../src/live.js");
listenLocal(createDesk({ uiDir: process.env.PURSER_DESK_UI ?? "/usr/share/purser/desk", backend: liveBackend(), port: TEST_PORT }), TEST_PORT);
