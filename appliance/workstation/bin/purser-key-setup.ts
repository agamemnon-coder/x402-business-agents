// purser-key-setup <step> (purser-key-setup@<step>.service, root): one step of "Your key" on the key screen
// (../src/key/setup.ts). The step comes from a fixed list; the owner is the desktop owner the machine knows, never an
// argument. The owner's password is asked by the desktop before this starts (polkit's own rule for starting a unit),
// but for "lost", which starts from the login screen with Ctrl+Alt+F5 and does nothing without the paper key.
import { FlowId } from "../src/key/facts.js";
import { desktopOpen, ownerHere, withScreen } from "../src/key/host.js";

const flow = FlowId.safeParse(process.argv[2]), user = ownerHere();
if (!flow.success || process.argv.length !== 3) { console.error("purser-key-setup: not a step"); process.exit(2); }
if (process.getuid?.() !== 0 || !user) { console.error("purser-key-setup: runs as root, on a laptop with an owner"); process.exit(2); }
// Only the lost-key step is for someone who is not signed in; every other one wants the open desktop it was started from.
if (flow.data !== "lost" && !(await desktopOpen(user))) { console.error("purser-key-setup: the desktop is locked or not there"); process.exit(1); }
const r = await withScreen(user, (s) => s.flow(flow.data), { known: flow.data !== "lost" }).catch(() => undefined);
// Only how it ended: no name, no key, no reason that could carry what was typed.
console.log(`purser-key-setup ${flow.data}: ${r === undefined ? "the screen did not start" : r === null ? "the key screen is in use" : r.ok ? "done" : r.why}`);
// 75: the turn is taken. purser-lost-key says so in words on its console.
process.exit(r === null ? 75 : r?.ok || (r && r.why === "cancelled") ? 0 : 1);
